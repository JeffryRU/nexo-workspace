import process from 'node:process'

/** Lo que el control de flujo necesita de un PTY de node-pty. */
export type Pausable = {
  /** Deja de leer la salida: al llenarse el búfer del PTY, el proceso se bloquea al escribir. */
  pause(): void
  resume(): void
}

export type OutputFlowOptions = {
  /** Caracteres en la cola de IPC por encima de los cuales se pausan las terminales. */
  highWaterChars?: number
  /** Las terminales se reanudan cuando la cola baja de tantos caracteres y el canal ya no pide parar. */
  lowWaterChars?: number
  /** Cada cuánto, mientras hay pausa, se mira si el proceso de una terminal pausada ya terminó. */
  exitCheckMs?: number
  /** Por omisión, `process.kill(pid, 0)`. */
  isAlive?: (pid: number) => boolean
}

export const DEFAULT_HIGH_WATER_CHARS = 256 * 1024
export const DEFAULT_LOW_WATER_CHARS = 64 * 1024
export const DEFAULT_EXIT_CHECK_MS = 50

/** `true` si el proceso existe (EPERM: existe, pero es de otro usuario). */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

type Member = { readonly pty: Pausable; readonly pid: number; paused: boolean; released: boolean }

function safely(action: () => void): void {
  try {
    action()
  } catch {
    // El PTY ya se cerró: su salida (y su `exit`) siguen su curso.
  }
}

/**
 * Control de flujo de la salida del pty host hacia el daemon, por marcas de agua sobre la cola de IPC.
 *
 * Cuenta los caracteres enviados cuyo `process.send` aún no llamó a su callback (siguen en la cola del canal, en la
 * memoria del host). Si pasan de la marca alta, o si `send` devuelve `false` (la cola del canal pasó el umbral de
 * Node), pausa todas las terminales; las reanuda cuando la cola baja de la marca baja y el canal ya no pide parar. Así
 * la memoria del host queda acotada aunque el daemon se atrase, y el proceso de la terminal se bloquea al escribir,
 * como con una terminal de verdad. La salida no se descarta ni se reordena: solo se deja de leer.
 *
 * node-pty (Unix) da por cerrado el PTY 200 ms después de que su proceso termine aunque quede salida sin leer; por eso,
 * mientras hay pausa, se mira cada `exitCheckMs` si el proceso de cada terminal pausada sigue vivo, y la de un proceso
 * que ya terminó se libera (deja de pausarse) para vaciar lo que quede, que es como mucho el búfer del PTY.
 */
export class OutputFlow {
  readonly #high: number
  readonly #low: number
  readonly #exitCheckMs: number
  readonly #isAlive: (pid: number) => boolean
  readonly #members = new Map<number, Member>()
  #queuedChars = 0
  #blocked = 0
  #paused = false
  #exitCheck: ReturnType<typeof setInterval> | undefined

  constructor(options: OutputFlowOptions = {}) {
    this.#high = Math.max(1, options.highWaterChars ?? DEFAULT_HIGH_WATER_CHARS)
    this.#low = Math.min(this.#high, Math.max(0, options.lowWaterChars ?? DEFAULT_LOW_WATER_CHARS))
    this.#exitCheckMs = Math.max(1, options.exitCheckMs ?? DEFAULT_EXIT_CHECK_MS)
    this.#isAlive = options.isAlive ?? isProcessAlive
  }

  /** `true` mientras las terminales están pausadas. */
  get paused(): boolean {
    return this.#paused
  }

  /** Caracteres enviados que siguen en la cola del canal. */
  get queuedChars(): number {
    return this.#queuedChars
  }

  /** Registra una terminal; si ya hay pausa, nace pausada. */
  add(id: number, pty: Pausable, pid: number): void {
    const member: Member = { pty, pid, paused: false, released: false }
    this.#members.set(id, member)
    if (this.#paused) {
      member.paused = true
      safely(() => pty.pause())
      this.#startExitCheck()
    }
  }

  /** La terminal salió: deja de contarse (no se reanuda; su PTY ya está cerrado). */
  remove(id: number): void {
    this.#members.delete(id)
    if (!this.#anyPaused()) this.#stopExitCheck()
  }

  /**
   * La terminal deja de pausarse para siempre (su proceso terminó o se está matando) y, si estaba pausada, se reanuda
   * para vaciar lo que quede. Devuelve si estaba pausada.
   */
  release(id: number): boolean {
    const member = this.#members.get(id)
    if (member === undefined) return false
    member.released = true
    const wasPaused = member.paused
    if (wasPaused) {
      member.paused = false
      safely(() => member.pty.resume())
    }
    if (!this.#anyPaused()) this.#stopExitCheck()
    return wasPaused
  }

  /**
   * Envía un mensaje de `chars` caracteres de salida (0 si no es salida). `send` hace el envío real: recibe el
   * callback de fin de escritura (se puede llamar enseguida, una o más veces) y devuelve lo que devolvió
   * `process.send`.
   */
  send(chars: number, send: (onSent: () => void) => boolean): void {
    this.#queuedChars += chars
    let done = false
    let blocking = false
    const ok = send(() => {
      if (done) return
      done = true
      this.#queuedChars -= chars
      if (blocking) this.#blocked--
      this.#update()
    })
    if (!ok && !done) {
      blocking = true
      this.#blocked++
    }
    this.#update()
  }

  #update(): void {
    if (!this.#paused) {
      if (this.#blocked > 0 || this.#queuedChars > this.#high) this.#pauseAll()
    } else if (this.#blocked === 0 && this.#queuedChars <= this.#low) {
      this.#resumeAll()
    }
  }

  #pauseAll(): void {
    this.#paused = true
    for (const member of [...this.#members.values()]) {
      // Un `pause` que reentra (y reanuda) corta el recorrido: el estado ya es otro.
      if (!this.#paused) return
      if (member.released || member.paused) continue
      member.paused = true
      safely(() => member.pty.pause())
    }
    this.#startExitCheck()
  }

  #resumeAll(): void {
    this.#paused = false
    this.#stopExitCheck()
    for (const member of [...this.#members.values()]) {
      // Un `resume` que entrega salida enseguida puede volver a pausar: entonces no se sigue reanudando.
      if (this.#paused) return
      if (!member.paused) continue
      member.paused = false
      safely(() => member.pty.resume())
    }
  }

  #anyPaused(): boolean {
    for (const member of this.#members.values()) if (member.paused) return true
    return false
  }

  #startExitCheck(): void {
    if (this.#exitCheck !== undefined || !this.#anyPaused()) return
    this.#exitCheck = setInterval(() => this.#checkExits(), this.#exitCheckMs)
    this.#exitCheck.unref?.()
  }

  #stopExitCheck(): void {
    if (this.#exitCheck === undefined) return
    clearInterval(this.#exitCheck)
    this.#exitCheck = undefined
  }

  #checkExits(): void {
    for (const [id, member] of [...this.#members]) {
      if (member.paused && !this.#isAlive(member.pid)) this.release(id)
    }
  }
}
