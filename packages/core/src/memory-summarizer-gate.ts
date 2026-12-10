import {
  type AbortSignalLike,
  type ObserveRequest,
  type ReflectRequest,
  type SummarizeResponse,
  SummarizerError,
  type SummarizerPort,
} from './ports/memory.ts'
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

export type SummarizerCall =
  | { kind: 'ok'; response: SummarizeResponse }
  | { kind: 'paused' }
  | { kind: 'stopped' }
  | { kind: 'invalid'; error: SummarizerError }

export type SummarizerGateDeps = {
  summarizer?: SummarizerPort | undefined
  /** Texto con el que se nombra el resumidor en los motivos de pausa; por omisión, `summarizer.id`. */
  summarizerLabel?: string | undefined
  /** Motivo fijo de la pausa cuando no hay resumidor. */
  pausedReason?: string | undefined
  clock: ClockPort
  logger?: LoggerPort | undefined
  /** Esperas entre reintentos de un error `retryable` (ms); su longitud + 1 son los intentos. */
  retryDelaysMs: readonly number[]
  /** Cuánto queda en pausa tras agotar los reintentos o si el resumidor no responde (ms). */
  pauseMs: number
  /** Cuánto se fía de una comprobación de disponibilidad positiva (ms). */
  availabilityTtlMs: number
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : 'error').slice(0, 200)
}

/**
 * Acceso de `MemoryService` al resumidor: comprueba su disponibilidad (y se fía de ella un rato), reintenta los
 * errores `retryable` con espera creciente, entra en pausa cuando se agotan o el resumidor no está, y cancela la
 * llamada en curso y las esperas con `stop()`. Nunca lanza: devuelve qué pasó.
 */
export class SummarizerGate {
  readonly #d: SummarizerGateDeps
  readonly #stopper = new Stopper()
  #pausedUntil = 0
  #pausedReason: string | undefined
  #okUntil = 0

  constructor(deps: SummarizerGateDeps) {
    this.#d = deps
  }

  /** `stop()` ya se llamó: no se hacen más llamadas. */
  get stopped(): boolean {
    return this.#stopper.aborted
  }

  /** Aborta la llamada en curso y las esperas de reintento. Idempotente. */
  stop(): void {
    this.#stopper.abort()
  }

  /** Motivo de la pausa vigente (o de que no haya resumidor), `undefined` si no está en pausa. */
  activePause(): string | undefined {
    if (this.#d.summarizer === undefined)
      return this.#d.pausedReason ?? 'no hay resumidor configurado'
    return this.#pausedUntil > this.#d.clock.now() ? this.#pausedReason : undefined
  }

  #pause(reason: string): void {
    this.#pausedUntil = this.#d.clock.now() + this.#d.pauseMs
    this.#pausedReason = reason.slice(0, 256)
    this.#okUntil = 0
    this.#d.logger?.warn('memoria en pausa', { reason: this.#pausedReason })
  }

  /** El resumidor está disponible y no hay pausa; si no lo está, entra en pausa. */
  async ready(): Promise<boolean> {
    const summarizer = this.#d.summarizer
    if (summarizer === undefined) return false
    const now = this.#d.clock.now()
    if (this.#pausedUntil > now) return false
    if (this.#okUntil > now) return true
    let ok = false
    try {
      ok = await summarizer.isAvailable()
    } catch {
      ok = false
    }
    if (this.#stopper.aborted) return false
    if (!ok) {
      this.#pause(`el resumidor ${this.#d.summarizerLabel ?? summarizer.id} no está disponible`)
      return false
    }
    this.#okUntil = this.#d.clock.now() + this.#d.availabilityTtlMs
    this.#pausedReason = undefined
    return true
  }

  #sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        off()
        this.#stopper.removeEventListener('abort', done)
        resolve()
      }
      const off = this.#d.clock.setTimeout(done, ms)
      this.#stopper.addEventListener('abort', done)
    })
  }

  /** Llama al resumidor con reintentos acotados; no lanza. */
  async call(request: ObserveRequest | ReflectRequest): Promise<SummarizerCall> {
    const summarizer = this.#d.summarizer
    if (summarizer === undefined) return { kind: 'paused' }
    const delays = this.#d.retryDelaysMs
    const attempts = delays.length + 1
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (this.#stopper.aborted) return { kind: 'stopped' }
      try {
        const response = await summarizer.summarize(request, { signal: this.#stopper })
        if (response.kind !== request.kind) {
          return {
            kind: 'invalid',
            error: new SummarizerError('INVALID_OUTPUT', 'respuesta de otro tipo'),
          }
        }
        return { kind: 'ok', response }
      } catch (e) {
        if (this.#stopper.aborted) return { kind: 'stopped' }
        const error =
          e instanceof SummarizerError
            ? e
            : new SummarizerError('INVALID_OUTPUT', `fallo inesperado: ${errorText(e)}`, {
                cause: e,
                retryable: false,
              })
        if (error.code === 'ABORTED') return { kind: 'stopped' }
        if (error.code === 'UNAVAILABLE' || error.code === 'TIMEOUT') {
          const delay = delays[attempt]
          if (error.retryable && delay !== undefined) {
            await this.#sleep(delay)
            continue
          }
          this.#pause(`el resumidor falló: ${errorText(error)}`)
          return { kind: 'paused' }
        }
        return { kind: 'invalid', error }
      }
    }
    return { kind: 'paused' }
  }
}
