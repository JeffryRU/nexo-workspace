import {
  type AgentSession,
  type AgentSessionId,
  type Attention,
  applyBlockDelta,
  type Block,
  type BlockId,
  type EventData,
  type MethodParams,
  type MethodResult,
} from '@nexo/contracts'
import type { CallOptions, NexoClient } from './client.ts'
import { NexoClientError } from './errors.ts'

/** Lo mínimo del cliente que usa el documento (se inyecta uno falso en las pruebas). */
export type AgentDocumentClient = {
  call<M extends 'agent.snapshot'>(
    method: M,
    params: MethodParams<M>,
    options?: CallOptions<MethodResult<M>>,
  ): Promise<MethodResult<M>>
  on: NexoClient['on']
}

export type AgentDocumentOptions = {
  /** Bloques por página de `agent.snapshot` (el servidor puede devolver menos). */
  pageSize?: number
  /** Tope de páginas de una sincronización: un servidor que no avanza no deja el bucle abierto. */
  maxPages?: number
}

/** Qué cambió en el documento; la interfaz decide qué repintar. */
export type AgentDocumentEvent =
  /** Bloque nuevo o reemplazado (`agent.block`, o una página de `agent.snapshot`). */
  | { type: 'block'; block: Block }
  /** Texto añadido a un bloque en streaming; `block` ya lo incluye. */
  | { type: 'delta'; block: Block; field: 'text' | 'output'; text: string }
  | { type: 'session'; session: AgentSession }
  | { type: 'status'; status: Attention; reason?: string }
  /** La sesión se cerró en el daemon: el documento ya no recibe más. */
  | { type: 'removed' }
  /** Terminó una sincronización completa (alta, reconexión, hueco...). */
  | { type: 'synced' }
  /** Falló una sincronización; se reintenta en el siguiente `resync` del cliente. */
  | { type: 'error'; error: Error }

const DEFAULT_PAGE_SIZE = 100

/** Un bloque que todavía puede cambiar aunque su turno haya terminado. */
function isOpen(block: Block): boolean {
  switch (block.type) {
    case 'text':
    case 'reasoning':
      return !block.complete
    case 'action':
      return block.status === 'pending' || block.status === 'running'
    case 'permission':
    case 'question':
      return block.state === 'pending'
    default:
      return false
  }
}
const DEFAULT_MAX_PAGES = 1000

/**
 * Documento vivo de una sesión de agente en el cliente. Aplica `agent.block` como upsert por `block.id` y
 * `agent.delta` con `applyBlockDelta`; ante un hueco o un delta inválido pide `agent.snapshot` desde el
 * `index` del bloque y recorre las páginas con `nextIndex` hasta `null`; tras una reconexión (o cualquier
 * `resync` del cliente) relee desde el primer bloque que aún puede cambiar (ver `#resyncFrom`), no desde el 0.
 *
 * El llamador debe estar suscrito a los eventos `agent.*` (`client.subscribe()`) antes de `open`. Cada página
 * del snapshot se aplica de forma síncrona al llegar su respuesta (`CallOptions.onResult`): los eventos
 * anteriores quedan reemplazados por ella y los posteriores se aplican encima, sin carreras.
 */
export class AgentDocument {
  readonly sessionId: AgentSessionId
  readonly #client: AgentDocumentClient
  readonly #pageSize: number
  readonly #maxPages: number
  readonly #blocks = new Map<BlockId, Block>()
  /** Índices presentes y el primero que falta, mantenidos al guardar cada bloque (sin recorrer el documento). */
  readonly #indices = new Set<number>()
  #firstGap = 0
  /** Bytes del campo del último bloque que recibió un delta, para no recontar su texto en el siguiente. */
  #deltaBytes: { blockId: BlockId; bytes: number } | undefined
  readonly #listeners = new Set<(event: AgentDocumentEvent) => void>()
  readonly #offs: (() => void)[] = []
  #session: AgentSession | undefined
  #removed = false
  #disposed = false
  #syncing = false
  /** Primer `index` de la sincronización en curso. */
  #syncFrom = 0
  /** Índice desde el que hay que volver a sincronizar cuando termine la actual. */
  #again: number | undefined
  #running: Promise<void> | undefined
  /**
   * `compactedBelow` del daemon que este documento ya refleja: por debajo, los bloques cerrados que el daemon
   * compactó ya llegaron compactados (por `agent.block` o en una página).
   */
  #compacted = 0
  /** Mayor `compactedBelow` visto en las páginas de la sincronización en curso. */
  #pageCompacted = 0
  /**
   * Tras un `resync` del cliente se pudieron perder `agent.block` de compactación: hasta terminar de sincronizar,
   * un `agent.session` en vivo no basta para dar por recibidos los bloques compactados.
   */
  #compactStale = false

  private constructor(
    client: AgentDocumentClient,
    sessionId: AgentSessionId,
    options: AgentDocumentOptions,
  ) {
    this.#client = client
    this.sessionId = sessionId
    this.#pageSize = Math.max(1, Math.min(options.pageSize ?? DEFAULT_PAGE_SIZE, 200))
    this.#maxPages = options.maxPages ?? DEFAULT_MAX_PAGES
  }

  /** Registra los manejadores y sincroniza el documento completo; rechaza si la primera sincronización falla. */
  static async open(
    client: AgentDocumentClient,
    sessionId: AgentSessionId,
    options: AgentDocumentOptions = {},
  ): Promise<AgentDocument> {
    const doc = new AgentDocument(client, sessionId, options)
    doc.#attach()
    try {
      await doc.#sync(0)
    } catch (error) {
      doc.dispose()
      throw error
    }
    return doc
  }

  /** Sesión tal como la conoce el cliente (se actualiza con `agent.session` y `agent.status`). */
  get session(): AgentSession | undefined {
    return this.#session
  }

  /** `true` si el daemon cerró la sesión. */
  get removed(): boolean {
    return this.#removed
  }

  /** `true` mientras se recorre `agent.snapshot`. */
  get syncing(): boolean {
    return this.#syncing
  }

  /** Bloques ordenados por `index`. */
  blocks(): Block[] {
    return [...this.#blocks.values()].sort((a, b) => a.index - b.index)
  }

  block(id: BlockId): Block | undefined {
    return this.#blocks.get(id)
  }

  /** Bloques `permission` o `question` que esperan respuesta. */
  pending(): Block[] {
    return this.blocks().filter(
      (b) => (b.type === 'permission' || b.type === 'question') && b.state === 'pending',
    )
  }

  /** Suscribe a los cambios; devuelve la función para dejar de escuchar. */
  subscribe(listener: (event: AgentDocumentEvent) => void): () => void {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  /** Fuerza una sincronización completa y espera a que termine. */
  resync(): Promise<void> {
    return this.#sync(0)
  }

  /** Espera a que no haya sincronización en curso ni pendiente. */
  async settled(): Promise<void> {
    while (this.#running !== undefined) await this.#running.catch(() => {})
  }

  dispose(): void {
    this.#disposed = true
    for (const off of this.#offs.splice(0)) off()
    this.#listeners.clear()
  }

  // ---- internos ----

  #emit(event: AgentDocumentEvent): void {
    if (this.#disposed) return
    for (const listener of [...this.#listeners]) {
      try {
        listener(event)
      } catch {
        // un oyente defectuoso no rompe el documento
      }
    }
  }

  #attach(): void {
    const c = this.#client
    this.#offs.push(
      c.on('agent.block', (data) => this.#onBlock(data)),
      c.on('agent.delta', (data) => this.#onDelta(data)),
      c.on('agent.status', (data) => this.#onStatus(data)),
      c.on('agent.session', (data) => this.#onSession(data)),
      c.on('resync', () => {
        if (this.#removed) return
        this.#compactStale = true
        this.#request(this.#resyncFrom())
      }),
    )
  }

  /**
   * Desde dónde releer tras un `resync` (reconexión, hueco de `seq` o contrapresión). Por contrato, un bloque de un
   * turno anterior al último solo cambia si sigue abierto (texto sin completar, acción en curso, permiso o pregunta
   * pendiente): todo lo anterior al primer bloque abierto, al primero del último turno conocido o al primer hueco ya
   * está consolidado y no se vuelve a pedir. La compactación del daemon (que sí cambia bloques viejos) la cubre
   * `#applyPage`: si la sesión trae un `compactedBelow` mayor que el conocido, se relee desde el conocido.
   */
  #resyncFrom(): number {
    let from = this.#firstMissing()
    let lastTurn = -1
    for (const b of this.#blocks.values()) lastTurn = Math.max(lastTurn, b.turn)
    for (const b of this.#blocks.values()) {
      if (b.index < from && (b.turn >= lastTurn || isOpen(b))) from = b.index
    }
    return from
  }

  /** Primer `index` que falta en el documento (donde empieza lo que no tenemos). */
  #firstMissing(): number {
    return this.#firstGap
  }

  /** Guarda un bloque y mantiene `#indices` y `#firstGap`. */
  #store(block: Block): void {
    const previous = this.#blocks.get(block.id)
    this.#blocks.set(block.id, block)
    if (this.#deltaBytes?.blockId === block.id) this.#deltaBytes = undefined
    if (previous !== undefined && previous.index === block.index) return
    if (previous !== undefined) {
      // El mismo bloque con otro índice (el servidor no debería hacerlo): el viejo deja de contar.
      this.#indices.delete(previous.index)
      if (previous.index < this.#firstGap) this.#firstGap = previous.index
    }
    this.#indices.add(block.index)
    while (this.#indices.has(this.#firstGap)) this.#firstGap++
  }

  #onBlock(data: EventData<'agent.block'>): void {
    if (data.sessionId !== this.sessionId || this.#removed) return
    const block = data.block
    this.#store(block)
    this.#emit({ type: 'block', block })
    // Un hueco en los índices significa que se perdió un `agent.block`.
    if (!this.#syncing && block.index > this.#firstMissing()) {
      this.#request(this.#firstMissing())
    }
  }

  #onDelta(delta: EventData<'agent.delta'>): void {
    if (delta.sessionId !== this.sessionId || this.#removed) return
    const block = this.#blocks.get(delta.blockId)
    if (block === undefined) {
      // Durante una sincronización, las páginas que faltan ya lo incluirán.
      if (!this.#syncing) this.#request(this.#firstMissing())
      return
    }
    const known = this.#deltaBytes?.blockId === block.id ? this.#deltaBytes.bytes : undefined
    const outcome = applyBlockDelta(block, delta, known)
    if (outcome.status === 'duplicate') return
    if (outcome.status === 'applied') {
      this.#store(outcome.block)
      this.#deltaBytes = { blockId: block.id, bytes: outcome.bytes }
      this.#emit({ type: 'delta', block: outcome.block, field: delta.field, text: delta.text })
      return
    }
    // `gap` o `invalid`: se pide el documento desde ese bloque (si ya vamos a pasar por él, no hace falta).
    if (!this.#syncing || block.index < this.#syncFrom) this.#request(block.index)
  }

  #onStatus(data: EventData<'agent.status'>): void {
    if (data.sessionId !== this.sessionId || this.#removed) return
    if (this.#session !== undefined) {
      this.#session = { ...this.#session, status: data.status, updatedAt: data.updatedAt }
    }
    this.#emit({
      type: 'status',
      status: data.status,
      ...(data.reason === undefined ? {} : { reason: data.reason }),
    })
  }

  #onSession(data: EventData<'agent.session'>): void {
    if ('removed' in data) {
      if (data.sessionId !== this.sessionId) return
      this.#removed = true
      this.#emit({ type: 'removed' })
      return
    }
    if (data.session.id !== this.sessionId || this.#removed) return
    this.#session = data.session
    // En vivo y sin eventos perdidos, los `agent.block` de la compactación llegaron antes que esta sesión.
    if (!this.#compactStale) {
      this.#compacted = Math.max(this.#compacted, data.session.compactedBelow ?? 0)
    }
    this.#emit({ type: 'session', session: data.session })
  }

  /** Pide sincronizar desde `fromIndex` sin esperar el resultado. */
  #request(fromIndex: number): void {
    void this.#sync(fromIndex).catch(() => {})
  }

  #sync(fromIndex: number): Promise<void> {
    if (this.#running !== undefined) {
      this.#again = Math.min(this.#again ?? Number.POSITIVE_INFINITY, fromIndex)
      return this.#running
    }
    const run = (async () => {
      let from: number | undefined = fromIndex
      this.#pageCompacted = 0
      while (from !== undefined && !this.#disposed && !this.#removed) {
        this.#again = undefined
        await this.#pages(from)
        from = this.#again
      }
      // Las páginas cubrieron desde el `compactedBelow` conocido (o se volvió a pedir desde él): ya está al día.
      this.#compacted = Math.max(this.#compacted, this.#pageCompacted)
      this.#compactStale = false
    })()
    this.#running = run
    const done = () => {
      if (this.#running === run) this.#running = undefined
      this.#syncing = false
    }
    run.then(done, (error: unknown) => {
      done()
      this.#again = undefined
      if (!(error instanceof NexoClientError && error.code === 'CLOSED')) {
        this.#emit({
          type: 'error',
          error: error instanceof Error ? error : new Error(String(error)),
        })
      }
    })
    return run
  }

  async #pages(fromIndex: number): Promise<void> {
    this.#syncing = true
    this.#syncFrom = fromIndex
    let from = fromIndex
    for (let page = 0; page < this.#maxPages; page++) {
      if (this.#disposed || this.#removed) return
      const wanted = from
      let applied = false
      let next: number | null = null
      let failure: unknown
      const apply = (result: MethodResult<'agent.snapshot'>) => {
        if (applied) return
        applied = true
        try {
          next = this.#applyPage(result, wanted)
        } catch (error) {
          failure = error
        }
      }
      const result = await this.#client.call(
        'agent.snapshot',
        { sessionId: this.sessionId, fromIndex: wanted, limit: this.#pageSize },
        { onResult: apply },
      )
      apply(result)
      if (failure !== undefined) throw failure
      if (next === null) {
        this.#emit({ type: 'synced' })
        return
      }
      from = next
    }
    throw new NexoClientError('INVALID_RESPONSE', 'agent.snapshot no termina de paginar')
  }

  /** Aplica una página; devuelve el `index` de la siguiente o `null` si es la última. */
  #applyPage(result: MethodResult<'agent.snapshot'>, wanted: number): number | null {
    if (result.session.id !== this.sessionId) {
      throw new NexoClientError('INVALID_RESPONSE', 'agent.snapshot de otra sesión')
    }
    this.#session = result.session
    this.#emit({ type: 'session', session: result.session })
    const compacted = result.session.compactedBelow ?? 0
    if (compacted > this.#compacted && this.#syncFrom > this.#compacted) {
      // El daemon compactó bloques que esta sincronización no relee: los que tenemos pueden ser la copia completa.
      this.#again = Math.min(this.#again ?? Number.POSITIVE_INFINITY, this.#compacted)
    }
    this.#pageCompacted = Math.max(this.#pageCompacted, compacted)
    let previous = wanted - 1
    for (const block of result.blocks) {
      // Páginas fuera de orden o repetidas: el servidor no cumple el contrato.
      if (block.index <= previous) {
        throw new NexoClientError('INVALID_RESPONSE', 'agent.snapshot con bloques desordenados')
      }
      previous = block.index
      this.#store(block)
      this.#emit({ type: 'block', block })
    }
    const next = result.nextIndex
    if (next === null) return null
    if (next <= wanted) {
      throw new NexoClientError('INVALID_RESPONSE', 'agent.snapshot no avanza (nextIndex)')
    }
    return next
  }
}
