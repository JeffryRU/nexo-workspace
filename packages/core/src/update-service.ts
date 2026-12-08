import {
  type InstallKind,
  LIMITS,
  type MethodParams,
  type MethodResult,
  type UpdateApplyMode,
  type UpdateProgress,
  type UpdateReadyAction,
  UpdateStatus,
} from '@nexo/contracts'
import { DomainError } from './errors.ts'
import type { AbortSignalLike } from './ports/memory.ts'
import type { ClockPort, EventBusPort, LoggerPort } from './ports/misc.ts'
import type { Unsubscribe } from './ports/pty.ts'
import {
  UpdateError,
  type UpdateErrorCode,
  type UpdateInstallProgress,
  type UpdatePort,
} from './ports/update.ts'
import {
  applyModeFor,
  interpretRelease,
  isNewerVersion,
  isReleaseDownloadUrl,
  parseSha256Sums,
  type ReleaseView,
} from './update-rules.ts'

export type UpdateServiceConfig = {
  /** Primera comprobación tras arrancar (no compite con el arranque). */
  initialDelayMs?: number
  /** Entre comprobaciones automáticas. */
  intervalMs?: number
  /** Cuánto vale una consulta para `update.check` sin `refresh`. */
  cacheMs?: number
  /** Plazo de la consulta a GitHub (y de `SHA256SUMS`). */
  checkTimeoutMs?: number
  /** Plazo de la descarga e instalación completas. */
  installTimeoutMs?: number
  /** Como mucho un `update.progress` en este intervalo (salvo cambios de fase). */
  progressIntervalMs?: number
}

export const DEFAULT_UPDATE_CONFIG = {
  initialDelayMs: 60_000,
  intervalMs: 6 * 60 * 60 * 1000,
  cacheMs: 10 * 60 * 1000,
  checkTimeoutMs: 20_000,
  installTimeoutMs: 15 * 60 * 1000,
  progressIntervalMs: 250,
} as const satisfies Required<UpdateServiceConfig>

export type UpdateServiceDeps = {
  port: UpdatePort
  bus: EventBusPort
  clock: ClockPort
  logger?: LoggerPort
  /** `false`: no se consulta nada (`NEXO_UPDATE_CHECK=0` o desarrollo). */
  enabled: boolean
  /** `owner/nombre`, ya validado. */
  repo: string
  currentVersion: string
  install: InstallKind
  config?: UpdateServiceConfig
}

export type UpdateHandlers = {
  'update.check': (p: MethodParams<'update.check'>) => Promise<MethodResult<'update.check'>>
  'update.apply': (p: MethodParams<'update.apply'>) => Promise<MethodResult<'update.apply'>>
}

/** Señal de cancelación propia (core no usa `AbortController`). */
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

const REASONS: Record<UpdateErrorCode, string> = {
  UNAVAILABLE: 'no se pudo consultar GitHub',
  TOO_LARGE: 'la descarga es más grande de lo permitido',
  INTEGRITY: 'la suma SHA-256 no coincide: no se instaló nada',
  FORBIDDEN_URL: 'la release apunta fuera de GitHub: no se descargó',
  INSTALL: 'no se pudo colocar la versión nueva',
  ABORTED: 'se agotó el tiempo o se canceló',
}

const ERROR_CODES: Record<UpdateErrorCode, DomainError['code']> = {
  UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  INTEGRITY: 'FORBIDDEN',
  FORBIDDEN_URL: 'FORBIDDEN',
  INSTALL: 'INTERNAL',
  ABORTED: 'PROVIDER_UNAVAILABLE',
}

/** Texto de una línea, sin controles y acotado (sale en `reason`). */
function oneLine(text: string, max = 400): string {
  let out = ''
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0
    out += c < 0x20 || c === 0x7f || (c >= 0x80 && c < 0xa0) ? ' ' : ch
  }
  out = out.replace(/\s+/g, ' ').trim()
  return out.length > max ? `${out.slice(0, max - 1)}…` : out === '' ? 'error' : out
}

/** Motivo para el usuario: el del puerto si es un `UpdateError` (ya legible), si no uno genérico. */
function reasonOf(error: unknown): string {
  if (error instanceof UpdateError) {
    const base = REASONS[error.code]
    return oneLine(error.message === '' ? base : `${base}: ${error.message}`)
  }
  return 'error inesperado al actualizar'
}

/**
 * Actualizaciones automáticas. Consulta la última release publicada (al arrancar con retraso y cada pocas horas),
 * avisa una vez por versión con `update.available` y, a petición (`update.apply`), descarga el instalador de esta
 * instalación, lo comprueba contra `SHA256SUMS` y lo deja colocado. Nunca baja de versión ni instala sin suma.
 */
export class UpdateService {
  readonly handlers: UpdateHandlers
  readonly #d: UpdateServiceDeps
  readonly #cfg: Required<UpdateServiceConfig>
  readonly #apply: UpdateApplyMode
  #status: UpdateStatus
  #release: ReleaseView | undefined
  #checkFlight: Promise<void> | undefined
  #applying = false
  #announced = new Set<string>()
  #timer: Unsubscribe | undefined
  #closed = false
  readonly #stoppers = new Set<Stopper>()
  #lastProgressAt = -Infinity
  #lastProgressPhase: UpdateProgress['phase'] | undefined

  constructor(deps: UpdateServiceDeps) {
    this.#d = deps
    this.#cfg = { ...DEFAULT_UPDATE_CONFIG, ...deps.config }
    this.#apply = applyModeFor(deps.install)
    this.#status = {
      enabled: deps.enabled,
      current: deps.currentVersion,
      available: false,
      install: deps.install,
      apply: this.#apply,
      phase: 'idle',
    }
    this.handlers = {
      'update.check': (p) => this.check(p.refresh === true),
      'update.apply': () => this.apply(),
    }
  }

  /** Programa las comprobaciones automáticas (solo si están activadas). */
  start(): void {
    if (!this.#d.enabled || this.#closed) return
    this.#schedule(this.#cfg.initialDelayMs)
  }

  close(): void {
    this.#closed = true
    this.#timer?.()
    this.#timer = undefined
    for (const s of [...this.#stoppers]) s.abort()
  }

  status(): UpdateStatus {
    return UpdateStatus.parse(this.#status)
  }

  async check(refresh = false): Promise<UpdateStatus> {
    if (!this.#d.enabled || this.#closed || this.#applying) return this.status()
    if (refresh || !this.#fresh()) await this.#refresh()
    return this.status()
  }

  async apply(): Promise<MethodResult<'update.apply'>> {
    if (!this.#d.enabled)
      throw new DomainError('CONFLICT', 'las actualizaciones están desactivadas')
    if (this.#status.phase === 'ready' && this.#status.ready !== undefined && this.#release) {
      return { ready: this.#status.ready, version: this.#release.version }
    }
    if (this.#applying) throw new DomainError('CONFLICT', 'ya se está aplicando una actualización')
    if (this.#apply === 'manual') {
      throw new DomainError(
        'CONFLICT',
        'esta instalación no se actualiza sola: descarga la versión nueva desde la página de la release',
      )
    }
    this.#applying = true
    try {
      if (this.#release === undefined || !this.#fresh()) await this.#refresh()
      const release = this.#release
      if (!this.#status.available || release === undefined) {
        throw new DomainError('CONFLICT', 'no hay ninguna versión nueva que instalar')
      }
      const { asset, sums } = release
      if (asset === undefined) {
        throw new DomainError('CONFLICT', 'la release no trae el instalador de esta instalación')
      }
      if (sums === undefined) {
        throw new DomainError('FORBIDDEN', 'la release no trae SHA256SUMS: no se instala sin suma')
      }
      if (asset.size > LIMITS.maxUpdateAssetBytes) {
        throw new DomainError('PAYLOAD_TOO_LARGE', 'el instalador es más grande de lo permitido')
      }
      const ready: UpdateReadyAction = this.#apply === 'replace' ? 'relaunch' : 'run-installer'
      await this.#install(release, asset, sums)
      if (this.#closed) throw new UpdateError('ABORTED', 'cancelado')
      this.#set({ phase: 'ready', ready, progress: undefined, reason: undefined })
      this.#progress({ phase: 'ready', receivedBytes: asset.size }, true)
      this.#d.bus.publish({ event: 'update.available', data: this.status() })
      this.#d.logger?.info('actualización lista', { version: release.version, ready })
      return { ready, version: release.version }
    } catch (error) {
      const domain = error instanceof DomainError
      const reason = domain ? oneLine(error.message) : reasonOf(error)
      this.#set({ phase: 'error', reason, progress: undefined, ready: undefined })
      this.#progress({ phase: 'error', receivedBytes: 0 }, true)
      if (domain) throw error
      this.#d.logger?.warn('no se pudo aplicar la actualización', { reason })
      const code = error instanceof UpdateError ? ERROR_CODES[error.code] : 'INTERNAL'
      throw new DomainError(code, reason)
    } finally {
      this.#applying = false
    }
  }

  #fresh(): boolean {
    const at = this.#status.checkedAt
    return at !== undefined && this.#d.clock.now() - at < this.#cfg.cacheMs
  }

  /** Una sola consulta a la vez; las llamadas concurrentes esperan a la misma. */
  #refresh(): Promise<void> {
    this.#checkFlight ??= this.#runCheck().finally(() => {
      this.#checkFlight = undefined
    })
    return this.#checkFlight
  }

  async #install(
    release: ReleaseView,
    asset: NonNullable<ReleaseView['asset']>,
    sums: NonNullable<ReleaseView['sums']>,
  ): Promise<void> {
    this.#set({ phase: 'downloading', reason: undefined, ready: undefined })
    this.#progress(
      { phase: 'downloading', receivedBytes: 0, totalBytes: asset.size || undefined },
      true,
    )
    const text = await this.#withDeadline(this.#cfg.checkTimeoutMs, (signal) =>
      this.#d.port.fetchText({ url: sums.url, maxBytes: LIMITS.maxUpdateSumsBytes, signal }),
    )
    let expected: string | undefined
    try {
      expected = parseSha256Sums(text).get(asset.name)
    } catch (error) {
      throw new UpdateError(
        'INTEGRITY',
        error instanceof Error ? error.message : 'sumas no válidas',
      )
    }
    if (expected === undefined)
      throw new UpdateError('INTEGRITY', `SHA256SUMS no incluye ${asset.name}`)
    // Defensa en profundidad: el puerto también lo comprueba.
    if (!isReleaseDownloadUrl(asset.url, this.#d.repo, asset.name)) {
      throw new UpdateError('FORBIDDEN_URL', asset.url.slice(0, 200))
    }
    const mode = this.#apply === 'replace' ? 'replace' : 'installer'
    await this.#withDeadline(this.#cfg.installTimeoutMs, (signal) =>
      this.#d.port.install({
        url: asset.url,
        fileName: asset.name,
        sha256: expected,
        ...(asset.size > 0 ? { expectedBytes: asset.size } : {}),
        maxBytes: LIMITS.maxUpdateAssetBytes,
        mode,
        signal,
        onProgress: (p) => this.#onInstallProgress(p),
      }),
    )
    this.#d.logger?.debug('actualización descargada', {
      version: release.version,
      file: asset.name,
    })
  }

  #onInstallProgress(p: UpdateInstallProgress): void {
    if (this.#closed) return
    const received = Math.max(
      0,
      Math.min(Math.floor(Number(p.receivedBytes) || 0), LIMITS.maxUpdateAssetBytes),
    )
    const prev = this.#status.progress?.receivedBytes ?? 0
    const phaseChanged = p.phase !== this.#status.phase
    const progress: UpdateProgress = {
      phase: p.phase,
      // Nunca retrocede dentro de una fase.
      receivedBytes: phaseChanged ? received : Math.max(prev, received),
      ...(typeof p.totalBytes === 'number' &&
      Number.isInteger(p.totalBytes) &&
      p.totalBytes > 0 &&
      p.totalBytes <= LIMITS.maxUpdateAssetBytes
        ? { totalBytes: p.totalBytes }
        : {}),
    }
    this.#set({ phase: p.phase, progress })
    this.#progress(progress, phaseChanged)
  }

  #progress(progress: UpdateProgress, force: boolean): void {
    const now = this.#d.clock.now()
    if (
      !force &&
      progress.phase === this.#lastProgressPhase &&
      now - this.#lastProgressAt < this.#cfg.progressIntervalMs
    ) {
      return
    }
    this.#lastProgressAt = now
    this.#lastProgressPhase = progress.phase
    this.#d.bus.publish({ event: 'update.progress', data: progress })
  }

  async #runCheck(): Promise<void> {
    const ready = this.#status.phase === 'ready'
    if (!ready) this.#set({ phase: 'checking' })
    // Tras la consulta: `ready` se conserva (ya hay otra versión colocada); lo demás vuelve a reposo.
    const settle = ready ? 'ready' : 'idle'
    try {
      const raw = await this.#withDeadline(this.#cfg.checkTimeoutMs, (signal) =>
        this.#d.port.latestRelease({ repo: this.#d.repo, signal }),
      )
      const checkedAt = this.#d.clock.now()
      if (raw === null) {
        if (!ready) this.#release = undefined
        this.#set({
          phase: settle,
          checkedAt,
          available: false,
          latest: undefined,
          releaseUrl: undefined,
          publishedAt: undefined,
          notes: undefined,
          reason: undefined,
        })
        return
      }
      const result = interpretRelease(raw, { repo: this.#d.repo, install: this.#d.install })
      if (!result.ok) {
        this.#set({ phase: settle, checkedAt, reason: result.reason })
        return
      }
      const r = result.release
      if (ready) {
        this.#set({ phase: settle, checkedAt, reason: undefined })
        return
      }
      const available = isNewerVersion(r.version, this.#d.currentVersion)
      this.#release = r
      this.#set({
        phase: settle,
        checkedAt,
        available,
        latest: r.version,
        releaseUrl: r.releaseUrl,
        publishedAt: r.publishedAt,
        notes: r.notes,
        reason: undefined,
      })
      if (available && !this.#announced.has(r.version)) {
        this.#announced.add(r.version)
        this.#d.logger?.info('hay una versión nueva', { version: r.version })
        this.#d.bus.publish({ event: 'update.available', data: this.status() })
      }
    } catch (error) {
      const reason = reasonOf(error)
      this.#d.logger?.warn('no se pudo comprobar si hay actualizaciones', { reason })
      this.#set({ phase: settle, checkedAt: this.#d.clock.now(), reason })
    }
  }

  #schedule(ms: number): void {
    this.#timer?.()
    this.#timer = this.#d.clock.setTimeout(() => {
      this.#timer = undefined
      if (this.#closed) return
      void this.check(true).finally(() => {
        if (!this.#closed) this.#schedule(this.#cfg.intervalMs)
      })
    }, ms)
  }

  /** Corre `run` con una señal que se aborta al vencer `ms` o al cerrar el servicio. */
  async #withDeadline<T>(ms: number, run: (signal: AbortSignalLike) => Promise<T>): Promise<T> {
    const stopper = new Stopper()
    this.#stoppers.add(stopper)
    let expired = false
    const cancel = this.#d.clock.setTimeout(() => {
      expired = true
      stopper.abort()
    }, ms)
    try {
      return await new Promise<T>((resolve, reject) => {
        stopper.addEventListener('abort', () =>
          reject(new UpdateError('ABORTED', expired ? 'tiempo agotado' : 'cancelado')),
        )
        run(stopper).then(resolve, (error: unknown) =>
          reject(
            error instanceof UpdateError
              ? error
              : new UpdateError('UNAVAILABLE', '', { cause: error }),
          ),
        )
      })
    } finally {
      cancel()
      this.#stoppers.delete(stopper)
    }
  }

  /** Aplica un cambio parcial; `undefined` borra el campo. Siempre deja un estado válido según el contrato. */
  #set(patch: { [K in keyof UpdateStatus]?: UpdateStatus[K] | undefined }): void {
    const next: Record<string, unknown> = { ...this.#status }
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k]
      else next[k] = v
    }
    const parsed = UpdateStatus.safeParse(next)
    if (parsed.success) this.#status = parsed.data
    else
      this.#d.logger?.warn('estado de actualización descartado', {
        issue: parsed.error.issues[0]?.path,
      })
  }
}
