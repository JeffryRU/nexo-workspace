import { utf8ByteLength } from '@nexo/contracts'
import type { ClockPort } from './ports/misc.ts'
import type { Unsubscribe } from './ports/pty.ts'
import { type SizedPiece, splitSized } from './utf8.ts'

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff
const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff

export const DEFAULT_BATCH_MS = 8
export const DEFAULT_BATCH_BYTES = 64 * 1024

export type OutputBatcherOptions = {
  clock: ClockPort
  /** Se llama con cada trozo agrupado (<= `maxBytes` bytes UTF-8) y su tamaño en bytes. */
  emit: (data: string, bytes: number) => void
  flushMs?: number
  maxBytes?: number
}

/**
 * Agrupa la salida y la emite cada `flushMs` o al llegar a `maxBytes`, lo que ocurra antes. Una
 * ráfaga mayor se parte en trozos de `maxBytes` (sin partir caracteres); el resto espera al
 * temporizador.
 */
export class OutputBatcher {
  readonly #clock: ClockPort
  readonly #emit: (data: string, bytes: number) => void
  readonly #flushMs: number
  readonly #maxBytes: number
  #pending: string[] = []
  #pendingBytes = 0
  #timer: Unsubscribe | undefined
  #disposed = false

  constructor(options: OutputBatcherOptions) {
    this.#clock = options.clock
    this.#emit = options.emit
    this.#flushMs = options.flushMs ?? DEFAULT_BATCH_MS
    this.#maxBytes = Math.max(4, options.maxBytes ?? DEFAULT_BATCH_BYTES)
  }

  get pendingBytes(): number {
    return this.#pendingBytes
  }

  /** `bytes` es el tamaño UTF-8 de `data` si quien llama ya lo conoce (así no se vuelve a contar). */
  push(data: string, bytes: number = utf8ByteLength(data)): void {
    if (this.#disposed || data.length === 0) return
    // Un par sustituto partido entre dos empujes se contó como dos sueltos (3 + 3); unido ocupa 4.
    const previous = this.#pending[this.#pending.length - 1]
    const joinsPair =
      previous !== undefined &&
      isHighSurrogate(previous.charCodeAt(previous.length - 1)) &&
      isLowSurrogate(data.charCodeAt(0))
    this.#pending.push(data)
    this.#pendingBytes += joinsPair ? bytes - 2 : bytes
    if (this.#pendingBytes >= this.#maxBytes) {
      this.#cancelTimer()
      const pieces = splitSized(this.#pending.join(''), this.#maxBytes, this.#pendingBytes)
      const last = pieces[pieces.length - 1] as SizedPiece
      const keepLast = last.bytes < this.#maxBytes
      this.#pending = keepLast ? [last.text] : []
      this.#pendingBytes = keepLast ? last.bytes : 0
      for (const piece of keepLast ? pieces.slice(0, -1) : pieces) {
        this.#emit(piece.text, piece.bytes)
      }
    }
    if (this.#pendingBytes > 0 && this.#timer === undefined && !this.#disposed) {
      this.#timer = this.#clock.setTimeout(() => {
        this.#timer = undefined
        this.flush()
      }, this.#flushMs)
    }
  }

  /** Emite ya todo lo pendiente. */
  flush(): void {
    this.#cancelTimer()
    if (this.#pendingBytes === 0) return
    const pieces = splitSized(this.#pending.join(''), this.#maxBytes, this.#pendingBytes)
    this.#pending = []
    this.#pendingBytes = 0
    for (const piece of pieces) this.#emit(piece.text, piece.bytes)
  }

  /** Descarta lo pendiente y no vuelve a emitir. */
  dispose(): void {
    this.#disposed = true
    this.#cancelTimer()
    this.#pending = []
    this.#pendingBytes = 0
  }

  #cancelTimer(): void {
    this.#timer?.()
    this.#timer = undefined
  }
}
