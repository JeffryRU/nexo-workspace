export type LogEntry = { level: 'debug' | 'info' | 'warn' | 'error'; message: string }

export type StderrTailOptions = {
  /** Redactor de secretos: nada de stderr sale sin pasar por él. */
  redact: (text: string) => string
  log: (entry: LogEntry) => void
  /** Caracteres que se guardan del final (4096 por omisión). */
  maxChars?: number
  /** Líneas que se llevan al log como `debug`; las siguientes solo se guardan (100 por omisión). */
  maxLoggedLines?: number
}

const MAX_LOGGED_LINE_CHARS = 500

/**
 * stderr de la CLI de un agente: guarda el final (para el mensaje cuando el proceso muere) y lleva las primeras
 * líneas al log, redactadas y recortadas, para que un proceso ruidoso no inunde el log.
 */
export class StderrTail {
  readonly #redact: (text: string) => string
  readonly #log: (entry: LogEntry) => void
  readonly #maxChars: number
  readonly #maxLines: number
  #tail = ''
  #logged = 0

  constructor(options: StderrTailOptions) {
    this.#redact = options.redact
    this.#log = options.log
    this.#maxChars = Math.max(0, options.maxChars ?? 4096)
    this.#maxLines = Math.max(0, options.maxLoggedLines ?? 100)
  }

  push(text: string): void {
    this.#tail = (this.#tail + text).slice(-this.#maxChars)
    if (this.#logged >= this.#maxLines) return
    for (const l of text.split('\n')) {
      const clean = l.trim()
      if (clean === '' || this.#logged >= this.#maxLines) continue
      this.#logged++
      this.#log({
        level: 'debug',
        message: `stderr: ${this.#redact(clean).slice(0, MAX_LOGGED_LINE_CHARS)}`,
      })
    }
  }

  /** El final de stderr, redactado y sin espacios en los extremos. */
  text(): string {
    return this.#redact(this.#tail).trim()
  }
}
