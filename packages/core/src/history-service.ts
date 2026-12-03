import {
  BlockDraft,
  type HistoryBlock,
  type HistoryProviderStatus,
  HistorySession,
  LIMITS,
  type MethodParams,
  type MethodResult,
} from '@nexo/contracts'
import { DomainError } from './errors.ts'
import {
  compareKeys,
  decodeHistoryCursor,
  type HistoryOrderKey,
  keyOfSession,
  pageHistory,
  projectKeyOf,
} from './history-paging.ts'
import type { AgentProviderPort } from './ports/agent.ts'
import {
  HistoryError,
  type HistoryPort,
  type HistorySessionInfo,
  type HistoryTranscript,
} from './ports/history.ts'
import type { AbortSignalLike } from './ports/memory.ts'
import type { ClockPort, LoggerPort } from './ports/misc.ts'

/** Señal de cancelación propia (core no usa `AbortController`: no hay DOM ni Node). */
class Stopper implements AbortSignalLike {
  aborted = false
  readonly #listeners = new Set<() => void>()
  abort(): void {
    if (this.aborted) return
    this.aborted = true
    for (const l of [...this.#listeners]) l()
    this.#listeners.clear()
  }
  addEventListener(_type: 'abort', listener: () => void): void {
    if (this.aborted) listener()
    else this.#listeners.add(listener)
  }
  removeEventListener(_type: 'abort', listener: () => void): void {
    this.#listeners.delete(listener)
  }
}

export type HistoryServiceConfig = {
  /** Plazo de la lista de un proveedor (puede arrancar un proceso). */
  listTimeoutMs?: number
  /** Plazo de la lectura de una transcripción. */
  readTimeoutMs?: number
  /** Cuánto se reutiliza una lista correcta. Un fallo se recuerda `failureTtlMs`. */
  listTtlMs?: number
  failureTtlMs?: number
  /** Cuánto se reutiliza una transcripción ya leída (para paginar sin volver a leerla). */
  readTtlMs?: number
  /** Transcripciones que se guardan a la vez. */
  maxCachedTranscripts?: number
}

export type HistoryServiceDeps = {
  providers: readonly AgentProviderPort[]
  clock: ClockPort
  logger?: LoggerPort
  config?: HistoryServiceConfig
}

export const DEFAULT_HISTORY_CONFIG = {
  listTimeoutMs: 10_000,
  readTimeoutMs: 30_000,
  listTtlMs: 15_000,
  failureTtlMs: 3_000,
  readTtlMs: 30_000,
  maxCachedTranscripts: 4,
} as const satisfies Required<HistoryServiceConfig>

const MAX_POOLS = 64
/** Una lista a medio recorrer se conserva mientras se siga paginando; pasado este rato sin uso se descarta. */
const POOL_IDLE_MS = 120_000
const READ_CURSOR = /^o(\d{1,5})$/

type ListFailure = { status: HistoryProviderStatus['status']; reason: string }

/**
 * Sesiones de un proveedor (y carpeta) cargadas hasta ahora, de la más reciente hacia atrás. Se amplía por tramos
 * (`LIMITS.maxHistoryListChunk`) solo cuando una página pide sesiones más antiguas que las cargadas.
 */
type Pool = {
  key: string
  history: HistoryPort
  providerId: string
  cwd: string | undefined
  sessions: Map<string, HistorySession>
  /** La más antigua cargada (la frontera de lo que se sabe completo). */
  oldest: HistoryOrderKey | undefined
  /** Sesiones pedidas al proveedor hasta ahora (el `offset` del siguiente tramo). */
  offset: number
  exhausted: boolean
  capped: boolean
  failed?: ListFailure
  /** Un tramo posterior falló: se sirve lo cargado y se avisa. */
  deepenFailure?: string
  createdAt: number
  usedAt: number
  flight?: Promise<void> | undefined
}

type Cached<T> = { at: number; value: T }

type Transcript = { blocks: HistoryBlock[]; truncated: boolean }

const reasonOf = (e: unknown): string =>
  e instanceof HistoryError
    ? e.message.slice(0, 500)
    : 'el proveedor falló al consultar el historial'

/**
 * Casos de uso `history.list` y `history.read` (F4.3). Reúne el `history` de cada proveedor que lo tiene, valida
 * lo que devuelven (es salida ajena), ordena y pagina con cursor, y evita lanzar procesos caros en cada llamada:
 * la lista de cada proveedor se guarda unos segundos (y las llamadas simultáneas comparten una sola consulta) y
 * una transcripción leída se guarda un rato para paginarla. Cada consulta tiene plazo y se puede cancelar
 * (`close`).
 */
export class HistoryService {
  readonly #deps: HistoryServiceDeps
  readonly #cfg: Required<HistoryServiceConfig>
  readonly #ports = new Map<string, { provider: AgentProviderPort; history: HistoryPort }>()
  readonly #providers = new Map<string, AgentProviderPort>()
  readonly #pools = new Map<string, Pool>()
  readonly #transcripts = new Map<string, Cached<Transcript>>()
  readonly #readFlights = new Map<string, Promise<Transcript>>()
  readonly #stoppers = new Set<Stopper>()
  #closed = false

  constructor(deps: HistoryServiceDeps) {
    this.#deps = deps
    this.#cfg = { ...DEFAULT_HISTORY_CONFIG, ...deps.config }
    for (const p of deps.providers) {
      this.#providers.set(p.id, p)
      if (p.history !== undefined) this.#ports.set(p.id, { provider: p, history: p.history })
    }
  }

  readonly handlers = {
    'history.list': (p: MethodParams<'history.list'>) => this.list(p),
    'history.read': (p: MethodParams<'history.read'>) => this.read(p),
  }

  /** Cancela las consultas en curso y rechaza las nuevas. */
  close(): void {
    this.#closed = true
    for (const s of [...this.#stoppers]) s.abort()
    this.#pools.clear()
    this.#transcripts.clear()
  }

  async list(params: MethodParams<'history.list'>): Promise<MethodResult<'history.list'>> {
    if (this.#closed) throw new DomainError('PROVIDER_UNAVAILABLE', 'el historial está cerrado')
    const cursor = params.cursor === undefined ? undefined : decodeHistoryCursor(params.cursor)
    if (params.cursor !== undefined && cursor === undefined) {
      throw new DomainError('INVALID_PARAMS', 'cursor no válido')
    }
    const wanted = params.provider
    if (wanted !== undefined && !this.#providers.has(wanted)) {
      throw new DomainError('PROVIDER_UNAVAILABLE', `proveedor desconocido: ${wanted}`)
    }
    const cwdKey = params.cwd === undefined ? undefined : projectKeyOf(params.cwd)
    const targets = [...this.#providers.values()].filter(
      (p) => wanted === undefined || p.id === wanted,
    )
    const statuses: HistoryProviderStatus[] = []
    const now = this.#deps.clock.now()
    const pools: { pool: Pool; fresh: boolean }[] = []
    for (const provider of targets) {
      const entry = this.#ports.get(provider.id)
      if (entry === undefined) {
        statuses.push({
          provider: provider.id,
          status: 'unsupported',
          reason: `${provider.displayName} no ofrece historial`,
        })
        continue
      }
      pools.push(this.#poolFor(entry.history, provider.id, params.cwd, cursor !== undefined, now))
    }
    // Primer tramo de cada proveedor, en paralelo (compartido con las llamadas simultáneas).
    await Promise.all(pools.map(({ pool }) => this.#advance(pool, true)))
    const fresh = new Set(pools.filter((p) => p.fresh).map((p) => p.pool))
    const limit = params.limit ?? 50
    const usable = pools.map((p) => p.pool).filter((p) => p.failed === undefined)
    for (const { pool } of pools) pool.usedAt = this.#deps.clock.now()

    let page: ReturnType<typeof pageHistory>
    for (;;) {
      const open = usable.filter((p) => !p.exhausted && p.oldest !== undefined)
      let horizon: HistoryOrderKey | undefined
      let binding: Pool | undefined
      for (const p of open) {
        const o = p.oldest as HistoryOrderKey
        if (horizon === undefined || compareKeys(o, horizon) < 0) {
          horizon = o
          binding = p
        }
      }
      const sessions: HistorySession[] = []
      for (const p of usable) {
        for (const s of p.sessions.values()) {
          if (cwdKey !== undefined && projectKeyOf(s.cwd) !== cwdKey) continue
          sessions.push(s)
        }
      }
      page = pageHistory(sessions, {
        ...(cursor === undefined ? {} : { cursor }),
        limit,
        ...(horizon === undefined ? {} : { horizon }),
      })
      if (page.satisfied || binding === undefined) break
      fresh.add(binding)
      await this.#advance(binding, false)
    }

    for (const { pool } of pools) {
      const provider = pool.providerId
      if (pool.failed !== undefined) {
        statuses.push({ provider, status: pool.failed.status, reason: pool.failed.reason })
      } else if (pool.deepenFailure !== undefined) {
        statuses.push({ provider, status: 'error', reason: pool.deepenFailure })
      } else {
        statuses.push({
          provider,
          status: 'ok',
          ...(pool.capped
            ? { reason: `se muestran las ${pool.sessions.size} sesiones más recientes` }
            : {}),
          ...(fresh.has(pool) ? {} : { cached: true }),
        })
      }
    }
    return { projects: page.projects, nextCursor: page.nextCursor, providers: statuses }
  }

  async read(params: MethodParams<'history.read'>): Promise<MethodResult<'history.read'>> {
    if (this.#closed) throw new DomainError('PROVIDER_UNAVAILABLE', 'el historial está cerrado')
    const provider = this.#providers.get(params.provider)
    if (provider === undefined) {
      throw new DomainError('PROVIDER_UNAVAILABLE', `proveedor desconocido: ${params.provider}`)
    }
    const entry = this.#ports.get(provider.id)
    if (entry === undefined || !entry.history.canRead) {
      throw new DomainError(
        'PROVIDER_UNAVAILABLE',
        `${provider.displayName} no permite leer su historial`,
      )
    }
    const backward = params.from === 'end'
    let offset = backward ? -1 : 0
    if (params.cursor !== undefined) {
      const m = READ_CURSOR.exec(params.cursor)
      if (m === null) throw new DomainError('INVALID_PARAMS', 'cursor no válido')
      offset = Number(m[1])
    }
    const transcript = await this.#transcriptFor(entry.history, params)
    if (offset > transcript.blocks.length) {
      throw new DomainError('INVALID_PARAMS', 'cursor fuera de la transcripción')
    }
    const limit = params.limit ?? 50
    if (backward) {
      // Hacia atrás: la página termina en el cursor (o al final) y su cursor lleva a lo anterior; sale en orden.
      const end = offset < 0 ? transcript.blocks.length : offset
      const page: HistoryBlock[] = []
      let size = 0
      let from = end
      while (from > 0 && page.length < limit) {
        const b = transcript.blocks[from - 1] as HistoryBlock
        const n = JSON.stringify(b).length
        if (page.length > 0 && size + n > LIMITS.maxHistoryPageBytes) break
        page.push(b)
        size += n
        from--
      }
      page.reverse()
      return {
        provider: provider.id,
        sessionId: params.sessionId,
        blocks: page,
        nextCursor: from > 0 ? `o${from}` : null,
        total: transcript.blocks.length,
        truncated: transcript.truncated,
      }
    }
    const blocks: HistoryBlock[] = []
    let bytes = 0
    let at = Math.max(0, offset)
    while (at < transcript.blocks.length && blocks.length < limit) {
      const b = transcript.blocks[at] as HistoryBlock
      const size = JSON.stringify(b).length
      if (blocks.length > 0 && bytes + size > LIMITS.maxHistoryPageBytes) break
      blocks.push(b)
      bytes += size
      at++
    }
    return {
      provider: provider.id,
      sessionId: params.sessionId,
      blocks,
      nextCursor: at < transcript.blocks.length ? `o${at}` : null,
      total: transcript.blocks.length,
      truncated: transcript.truncated,
    }
  }

  // ---- lista ----

  /** La lista en curso de un proveedor y carpeta: la reutiliza si es reciente o la crea (sin pedir nada aún). */
  #poolFor(
    history: HistoryPort,
    providerId: string,
    cwd: string | undefined,
    paging: boolean,
    now: number,
  ): { pool: Pool; fresh: boolean } {
    const key = `${providerId}|${cwd === undefined ? '' : (projectKeyOf(cwd) ?? '')}`
    const hit = this.#pools.get(key)
    if (hit !== undefined) {
      const stable = hit.failed === undefined || hit.failed.status === 'unsupported'
      // Una primera página pide datos recientes; seguir paginando reutiliza lo cargado mientras haya uso.
      const ttl = !stable ? this.#cfg.failureTtlMs : paging ? POOL_IDLE_MS : this.#cfg.listTtlMs
      const age = paging && stable ? now - hit.usedAt : now - hit.createdAt
      if (age < ttl || hit.flight !== undefined) {
        this.#pools.delete(key)
        this.#pools.set(key, hit)
        return { pool: hit, fresh: false }
      }
      this.#pools.delete(key)
    }
    const pool: Pool = {
      key,
      history,
      providerId,
      cwd,
      sessions: new Map(),
      oldest: undefined,
      offset: 0,
      exhausted: false,
      capped: false,
      createdAt: now,
      usedAt: now,
    }
    this.#pools.set(key, pool)
    this.#evictPools(pool)
    return { pool, fresh: true }
  }

  #evictPools(keep: Pool): void {
    let total = 0
    for (const p of this.#pools.values()) total += p.sessions.size
    for (const [key, p] of this.#pools) {
      if (this.#pools.size <= MAX_POOLS && total <= LIMITS.maxHistoryPooledSessions) break
      if (p === keep || p.flight !== undefined) continue
      this.#pools.delete(key)
      total -= p.sessions.size
    }
  }

  /** Carga el siguiente tramo del pool (o, con `initial`, solo el primero). Las llamadas simultáneas lo comparten. */
  #advance(pool: Pool, initial: boolean): Promise<void> {
    if (pool.flight !== undefined) return pool.flight
    if (pool.exhausted || pool.failed !== undefined) return Promise.resolve()
    if (initial && pool.offset > 0) return Promise.resolve()
    const flight = this.#fetchChunk(pool).finally(() => {
      pool.flight = undefined
      this.#evictPools(pool)
    })
    pool.flight = flight
    return flight
  }

  async #fetchChunk(pool: Pool): Promise<void> {
    const first = pool.offset === 0
    try {
      const raw = await this.#withDeadline(this.#cfg.listTimeoutMs, (signal) =>
        pool.history.list({
          limit: LIMITS.maxHistoryListChunk,
          offset: pool.offset,
          signal,
          ...(pool.cwd === undefined ? {} : { cwd: pool.cwd }),
        }),
      )
      if (this.#closed) return
      const got = Array.isArray(raw) ? raw.slice(0, LIMITS.maxHistoryListChunk) : []
      for (const item of got) {
        const s = this.#normalizeSession(pool.providerId, pool.history, item as HistorySessionInfo)
        if (s === undefined) continue
        const prev = pool.sessions.get(s.sessionId)
        if (prev === undefined || prev.updatedAt < s.updatedAt) pool.sessions.set(s.sessionId, s)
        const key = keyOfSession(s)
        if (pool.oldest === undefined || compareKeys(key, pool.oldest) > 0) pool.oldest = key
      }
      pool.offset += got.length
      if (got.length < LIMITS.maxHistoryListChunk) pool.exhausted = true
      if (pool.sessions.size >= LIMITS.maxHistorySessionsPerProvider) {
        pool.exhausted = true
        pool.capped = true
      }
    } catch (error) {
      const failure = this.#failure(pool.providerId, error)
      if (first) pool.failed = failure
      else {
        pool.exhausted = true
        pool.deepenFailure = failure.reason
      }
    }
  }

  #normalizeSession(
    providerId: string,
    history: HistoryPort,
    info: HistorySessionInfo,
  ): HistorySession | undefined {
    if (typeof info !== 'object' || info === null) return undefined
    const base = {
      provider: providerId,
      sessionId: info.sessionId,
      updatedAt: info.updatedAt,
      resumable: info.resumable === true,
      readable: history.canRead,
    }
    const full = {
      ...base,
      ...(info.title === undefined ? {} : { title: info.title }),
      ...(info.cwd === undefined ? {} : { cwd: info.cwd }),
      ...(info.createdAt === undefined ? {} : { createdAt: info.createdAt }),
      ...(info.messageCount === undefined ? {} : { messageCount: info.messageCount }),
    }
    const parsed = HistorySession.safeParse(full)
    if (parsed.success) return parsed.data
    // Un título o una carpeta hostiles no deben esconder la sesión: se prueba sin los campos opcionales.
    const bare = HistorySession.safeParse(base)
    return bare.success ? bare.data : undefined
  }

  #failure(providerId: string, error: unknown): ListFailure {
    if (error instanceof DeadlineError) {
      return { status: 'timeout', reason: 'el proveedor no respondió a tiempo' }
    }
    if (error instanceof HistoryError) {
      if (error.code === 'UNSUPPORTED') {
        return { status: 'unsupported', reason: reasonOf(error) }
      }
      if (error.code === 'UNAVAILABLE') {
        return { status: 'unavailable', reason: reasonOf(error) }
      }
    }
    this.#deps.logger?.warn('history.list falló', { provider: providerId, error: String(error) })
    return { status: 'error', reason: reasonOf(error) }
  }

  // ---- transcripción ----

  async #transcriptFor(
    history: HistoryPort,
    params: MethodParams<'history.read'>,
  ): Promise<Transcript> {
    const key = `${params.provider}|${params.sessionId}`
    const now = this.#deps.clock.now()
    const hit = this.#transcripts.get(key)
    if (hit !== undefined) {
      if (now - hit.at < this.#cfg.readTtlMs) return hit.value
      this.#transcripts.delete(key)
    }
    let flight = this.#readFlights.get(key)
    if (flight === undefined) {
      flight = this.#fetchTranscript(history, params)
        .then((value) => {
          if (!this.#closed) {
            this.#transcripts.set(key, { at: this.#deps.clock.now(), value })
            while (this.#transcripts.size > this.#cfg.maxCachedTranscripts) {
              const oldest = this.#transcripts.keys().next().value
              if (oldest === undefined) break
              this.#transcripts.delete(oldest)
            }
          }
          return value
        })
        .finally(() => this.#readFlights.delete(key))
      this.#readFlights.set(key, flight)
    }
    return flight
  }

  async #fetchTranscript(
    history: HistoryPort,
    params: MethodParams<'history.read'>,
  ): Promise<Transcript> {
    let raw: HistoryTranscript
    try {
      raw = await this.#withDeadline(this.#cfg.readTimeoutMs, (signal) =>
        history.read({
          sessionId: params.sessionId,
          maxBlocks: LIMITS.maxHistoryBlocks,
          signal,
          ...(params.cwd === undefined ? {} : { cwd: params.cwd }),
        }),
      )
    } catch (error) {
      throw this.#readError(params, error)
    }
    return this.#normalizeTranscript(raw)
  }

  #normalizeTranscript(raw: HistoryTranscript): Transcript {
    const blocks: HistoryBlock[] = []
    let truncated = raw?.truncated === true
    const items = Array.isArray(raw?.blocks) ? raw.blocks : []
    for (const item of items) {
      if (blocks.length >= LIMITS.maxHistoryBlocks) {
        truncated = true
        break
      }
      const parsed = BlockDraft.safeParse(item?.block)
      if (!parsed.success) {
        truncated = true
        continue
      }
      const turn = Number.isSafeInteger(item.turn) && item.turn >= 0 ? item.turn : 0
      let block: BlockDraft = parsed.data
      if (JSON.stringify(block).length > LIMITS.maxHistoryBlockJsonBytes) {
        truncated = true
        block = {
          type: 'text',
          text: '[bloque omitido: demasiado grande para mostrarlo]',
          complete: true,
          truncated: true,
        }
      }
      blocks.push({ index: blocks.length, turn, block })
    }
    return { blocks, truncated }
  }

  #readError(params: MethodParams<'history.read'>, error: unknown): DomainError {
    if (error instanceof DeadlineError) {
      return new DomainError('PROVIDER_UNAVAILABLE', 'el proveedor no respondió a tiempo')
    }
    if (error instanceof HistoryError) {
      switch (error.code) {
        case 'NOT_FOUND':
          return new DomainError('NOT_FOUND', 'la sesión no existe en el historial del proveedor')
        case 'INVALID':
          return new DomainError('INVALID_PARAMS', 'sesión o carpeta no válidas')
        default:
          return new DomainError('PROVIDER_UNAVAILABLE', reasonOf(error))
      }
    }
    this.#deps.logger?.warn('history.read falló', {
      provider: params.provider,
      error: String(error),
    })
    return new DomainError('PROVIDER_UNAVAILABLE', 'el proveedor falló al leer la sesión')
  }

  // ---- plazos y cancelación ----

  async #withDeadline<T>(ms: number, run: (signal: AbortSignalLike) => Promise<T>): Promise<T> {
    const stopper = new Stopper()
    this.#stoppers.add(stopper)
    let cancelTimer: (() => void) | undefined
    try {
      return await Promise.race([
        run(stopper),
        new Promise<never>((_, reject) => {
          cancelTimer = this.#deps.clock.setTimeout(() => {
            stopper.abort()
            reject(new DeadlineError())
          }, ms)
          stopper.addEventListener('abort', () => reject(new DeadlineError()))
        }),
      ])
    } catch (error) {
      // Si el plazo o `close()` cancelaron la consulta, ese es el motivo, no el `ABORTED` que lanza el puerto.
      if (stopper.aborted) throw new DeadlineError()
      throw error
    } finally {
      cancelTimer?.()
      this.#stoppers.delete(stopper)
    }
  }
}

class DeadlineError extends Error {
  constructor() {
    super('plazo agotado o cancelado')
    this.name = 'DeadlineError'
  }
}

export type HistoryHandlers = HistoryService['handlers']
