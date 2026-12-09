import { utf8ByteLength } from '@nexo/contracts'

/** Destino de la salida de una terminal (en la práctica, una instancia de xterm). */
export interface TerminalSink {
  /** Escribe y avisa con `done` cuando xterm terminó de procesarlo (control de flujo). */
  write(data: string, done: () => void): void
  /** Vacía la pantalla antes de reescribir (la salida anterior ya no existe en el daemon). */
  reset(): void
}

export type ReadResult = { data: string; offset: number; truncated?: boolean | undefined }

export type HubDeps = {
  /** Sin `fromOffset` devuelve la cola (lo más reciente). */
  read: (terminalId: string, fromOffset: number | undefined) => Promise<ReadResult>
  /** `requestAnimationFrame` (inyectable en pruebas). */
  frame: (cb: () => void) => void
  /** Tope de caracteres pendientes por terminal; al pasarlo se descarta lo más antiguo. */
  maxPendingChars?: number
  /**
   * Caracteres que se entregan a xterm por fotograma en una terminal visible / oculta. Con `hiddenBudget` 0 una
   * terminal oculta no recibe nada: lo pendiente (acotado por `maxPendingChars`) se entrega al mostrarla.
   */
  visibleBudget?: number
  hiddenBudget?: number
  /**
   * Pasado este tope de caracteres pendientes, una terminal oculta se vacía y, al mostrarse, relee la cola con
   * `terminal.read` y repinta desde cero (1 Mi por omisión). Descartar solo lo más antiguo dejaría en xterm un salto
   * en medio de la salida y, a menudo, una secuencia ANSI partida.
   */
  hiddenPendingChars?: number
  /** Espera antes de reintentar cerrar un hueco cuando se agotaron los reintentos seguidos (500 ms). */
  gapRecoveryMs?: number
}

type Entry = {
  id: string
  /** Final (en bytes) de lo ya aceptado, escrito o pendiente. */
  offset: number
  pending: string[]
  pendingChars: number
  sink: TerminalSink | undefined
  writing: boolean
  visible: boolean
  catchingUp: boolean
  /** Hay lo que releer pero no se pide hasta que el panel se muestre (terminal oculta con xterm). */
  stale: boolean
  /** Continuación programada de una relectura larga (cedida para no acaparar el hilo). */
  continuation: ReturnType<typeof setTimeout> | undefined
  /** Continuaciones seguidas (acotadas: un daemon que nunca termina no puede mantenernos leyendo siempre). */
  continuations: number
  held: { end: number; data: string }[]
  needsReset: boolean
  /** Lo pendiente se tiró por exceso estando oculta: la próxima relectura pide la cola, no desde `offset`. */
  reload: boolean
  /** Relecturas seguidas que no cerraron el hueco (evita bucles si el daemon no avanza). */
  gapRetries: number
  /** Relectura diferida pendiente tras agotar los reintentos. */
  recovery: ReturnType<typeof setTimeout> | undefined
  /** Avisos que esperan a que toda la salida conocida haya pasado al destino (`whenIdle`). */
  idle: (() => void)[]
}

const MAX_HELD = 256
const MAX_READ_ROUNDS = 64
const MAX_GAP_RETRIES = 3
const MAX_CONTINUATIONS = 8

/** Lo que se mira al principio de una cola releída para empezar en un punto seguro. */
const SAFE_START_WINDOW = 4096

/**
 * Inicio seguro de una salida que empieza en un punto arbitrario (la cola de `terminal.read` o lo más antiguo que
 * quedaba): tras el primer salto de línea o, si no hay, en el primer ESC, para no pintar el final de una secuencia ANSI
 * partida. Solo se mira el principio: una salida sin saltos ni ESC se deja como está.
 */
export function safeStart(data: string): string {
  const window = data.slice(0, SAFE_START_WINDOW)
  const newline = window.indexOf('\n')
  if (newline !== -1) return data.slice(newline + 1)
  const esc = window.indexOf('\u001b')
  return esc === -1 ? data : data.slice(esc)
}

/** Corta el inicio de `data` hasta `skipBytes` bytes UTF-8 (por puntos de código, sin partir pares). */
export function sliceFromByte(data: string, skipBytes: number): string {
  if (skipBytes <= 0) return data
  let bytes = 0
  let i = 0
  while (i < data.length && bytes < skipBytes) {
    const cp = data.codePointAt(i) as number
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
    i += cp > 0xffff ? 2 : 1
  }
  return data.slice(i)
}

/**
 * Reparte la salida de las terminales a sus xterm. Mantiene el offset de cada una (sin perder ni duplicar
 * al reconectar), agrupa las escrituras por fotograma y acota la memoria de lo pendiente.
 */
export class TerminalHub {
  readonly #deps: HubDeps
  readonly #entries = new Map<string, Entry>()
  readonly #dirty = new Set<Entry>()
  #scheduled = false
  readonly #maxPending: number
  readonly #visibleBudget: number
  readonly #hiddenBudget: number
  readonly #hiddenPending: number
  #disposed = false

  constructor(deps: HubDeps) {
    this.#deps = deps
    this.#maxPending = deps.maxPendingChars ?? 4 * 1024 * 1024
    this.#visibleBudget = deps.visibleBudget ?? 256 * 1024
    this.#hiddenBudget = deps.hiddenBudget ?? 64 * 1024
    this.#hiddenPending = deps.hiddenPendingChars ?? 1024 * 1024
  }

  /** Terminales conocidas: las nuevas piden su historial; las que ya no existen se olvidan. */
  sync(ids: Iterable<string>): void {
    const live = new Set(ids)
    for (const id of [...this.#entries.keys()]) {
      if (!live.has(id)) {
        const e = this.#entries.get(id) as Entry
        clearTimeout(e.recovery)
        clearTimeout(e.continuation)
        this.#dirty.delete(e)
        this.#entries.delete(id)
      }
    }
    for (const id of live) this.#track(id)
  }

  has(id: string): boolean {
    return this.#entries.has(id)
  }

  offsetOf(id: string): number | undefined {
    return this.#entries.get(id)?.offset
  }

  pendingCharsOf(id: string): number {
    return this.#entries.get(id)?.pendingChars ?? 0
  }

  attach(id: string, sink: TerminalSink): () => void {
    // El panel puede enterarse de su terminal antes que `sync`: se registra ya.
    const entry = this.#track(id)
    entry.sink = sink
    this.#markDirty(entry)
    return () => {
      if (entry.sink === sink) entry.sink = undefined
    }
  }

  setVisible(id: string, visible: boolean): void {
    const entry = this.#entries.get(id)
    if (entry === undefined) return
    entry.visible = visible
    if (visible && entry.stale) {
      entry.stale = false
      void this.#catchUp(entry)
    }
    if (entry.pendingChars > 0) this.#markDirty(entry)
  }

  /**
   * Llama a `cb` cuando toda la salida conocida de la terminal ya se entregó a su destino (nada pendiente, sin
   * relecturas en curso): así un aviso escrito después queda detrás de la última salida. Devuelve la cancelación.
   */
  whenIdle(id: string, cb: () => void): () => void {
    const entry = this.#entries.get(id)
    if (entry === undefined || this.#disposed || this.#isIdle(entry)) {
      cb()
      return () => {}
    }
    entry.idle.push(cb)
    return () => {
      const i = entry.idle.indexOf(cb)
      if (i >= 0) entry.idle.splice(i, 1)
    }
  }

  // Un hueco que no se cierra (`recovery`) no cuenta: esa salida no va a llegar y el aviso no debe esperarla.
  #isIdle(entry: Entry): boolean {
    return (
      entry.pendingChars === 0 &&
      !entry.catchingUp &&
      !entry.stale &&
      entry.held.length === 0 &&
      entry.continuation === undefined
    )
  }

  #settle(entry: Entry): void {
    if (entry.idle.length === 0 || !this.#isIdle(entry)) return
    const waiting = entry.idle
    entry.idle = []
    for (const cb of waiting) {
      try {
        cb()
      } catch {
        // un aviso roto no debe impedir los demás ni dejar la entrega a medias
      }
    }
  }

  /** Evento `terminal.output`; ignora terminales desconocidas. */
  onOutput(id: string, end: number, data: string): void {
    const entry = this.#entries.get(id)
    if (entry === undefined || this.#disposed) return
    // Oculta y atrasada: lo perdido se relee al mostrarla; acumular eventos sueltos no sirve.
    if (entry.stale) return
    if (entry.catchingUp) {
      if (entry.held.length < MAX_HELD) entry.held.push({ end, data })
      return
    }
    this.#accept(entry, end, data)
  }

  /** Tras reconectar o perder eventos: relee de cada terminal lo que falta desde su último offset. */
  async resync(): Promise<void> {
    await Promise.all([...this.#entries.values()].map((e) => this.#requestCatchUp(e)))
  }

  dispose(): void {
    this.#disposed = true
    for (const e of this.#entries.values()) {
      clearTimeout(e.recovery)
      clearTimeout(e.continuation)
      e.idle = []
    }
    this.#entries.clear()
    this.#dirty.clear()
  }

  #track(id: string): Entry {
    const known = this.#entries.get(id)
    if (known !== undefined) return known
    const entry = this.#newEntry(id)
    this.#entries.set(id, entry)
    void this.#catchUp(entry)
    return entry
  }

  #newEntry(id: string): Entry {
    return {
      id,
      offset: 0,
      pending: [],
      pendingChars: 0,
      sink: undefined,
      writing: false,
      visible: false,
      catchingUp: false,
      stale: false,
      continuation: undefined,
      continuations: 0,
      held: [],
      needsReset: false,
      reload: false,
      gapRetries: 0,
      recovery: undefined,
      idle: [],
    }
  }

  #accept(entry: Entry, end: number, data: string): void {
    const bytes = utf8ByteLength(data)
    const start = end - bytes
    if (end <= entry.offset) return
    if (start > entry.offset) {
      if (this.#deferred(entry)) {
        entry.stale = true
        return
      }
      if (entry.gapRetries >= MAX_GAP_RETRIES) {
        // No se descarta para siempre: tras una ráfaga (el daemon descarta lo viejo más rápido de lo que se
        // relee) el hueco solo se cierra cuando la salida se calma, así que se reintenta más tarde.
        this.#scheduleRecovery(entry)
        return
      }
      entry.gapRetries++
      entry.held.push({ end, data })
      void this.#catchUp(entry)
      return
    }
    entry.gapRetries = 0
    this.#push(entry, start < entry.offset ? sliceFromByte(data, entry.offset - start) : data)
    entry.offset = end
  }

  #scheduleRecovery(entry: Entry): void {
    if (entry.recovery !== undefined) return
    entry.recovery = setTimeout(() => {
      entry.recovery = undefined
      if (this.#disposed || this.#entries.get(entry.id) !== entry) return
      entry.gapRetries = 0
      void this.#requestCatchUp(entry)
    }, this.#deps.gapRecoveryMs ?? 500)
  }

  /** Terminal con xterm pero oculta: no se relee hasta que se muestre. */
  #deferred(entry: Entry): boolean {
    return entry.sink !== undefined && !entry.visible
  }

  #requestCatchUp(entry: Entry): Promise<void> {
    if (this.#deferred(entry)) {
      entry.stale = true
      return Promise.resolve()
    }
    return this.#catchUp(entry)
  }

  #push(entry: Entry, data: string): void {
    if (data.length === 0) return
    entry.pending.push(data)
    entry.pendingChars += data.length
    if (!entry.visible && entry.pendingChars > this.#hiddenPending) {
      // Oculta y muy atrasada: se olvida todo y al mostrarla se relee la cola (ver `hiddenPendingChars`).
      entry.pending = []
      entry.pendingChars = 0
      entry.stale = true
      entry.reload = true
      entry.held = []
      return
    }
    while (entry.pendingChars > this.#maxPending && entry.pending.length > 1) {
      const dropped = entry.pending.shift() as string
      entry.pendingChars -= dropped.length
    }
    if (entry.pendingChars > this.#maxPending) {
      // Un único fragmento enorme: se conserva su final.
      const only = entry.pending[0] as string
      entry.pending[0] = only.slice(only.length - this.#maxPending)
      entry.pendingChars = this.#maxPending
    }
    this.#markDirty(entry)
  }

  async #catchUp(entry: Entry): Promise<void> {
    if (entry.catchingUp) return
    entry.catchingUp = true
    let more = false
    try {
      if (entry.reload && !(await this.#reloadTail(entry))) return
      for (let round = 0; round < MAX_READ_ROUNDS; round++) {
        more = round === MAX_READ_ROUNDS - 1
        let result: ReadResult
        try {
          result = await this.#deps.read(entry.id, entry.offset)
        } catch {
          return // sin conexión: el próximo resync lo reintenta
        }
        if (this.#entries.get(entry.id) !== entry) return
        if (result.truncated === true) {
          entry.pending = []
          entry.pendingChars = 0
          entry.needsReset = true
        }
        if (result.data.length === 0 || result.offset <= entry.offset) {
          if (result.truncated === true) entry.offset = Math.max(entry.offset, result.offset)
          more = false
          break
        }
        // Lo más antiguo que quedaba empieza en un punto cualquiera: se pinta desde uno seguro.
        this.#push(entry, result.truncated === true ? safeStart(result.data) : result.data)
        entry.offset = result.offset
        if (entry.reload) {
          more = false
          break
        }
      }
    } finally {
      entry.catchingUp = false
      const held = entry.reload ? [] : entry.held
      entry.held = []
      if (this.#entries.get(entry.id) === entry) {
        for (const h of held) this.#accept(entry, h.end, h.data)
        // Tras el tope de rondas aún había más: se sigue en otra tarea (antes se quedaba a medias).
        if (!more) entry.continuations = 0
        if (more && entry.continuation === undefined && entry.continuations++ < MAX_CONTINUATIONS) {
          entry.continuation = setTimeout(() => {
            entry.continuation = undefined
            if (!this.#disposed && this.#entries.get(entry.id) === entry) {
              void this.#requestCatchUp(entry)
            }
          }, 0)
        }
        this.#settle(entry)
      }
    }
  }

  /** Relee la cola tras vaciar una terminal oculta: repinta desde cero. `false` si no se pudo. */
  async #reloadTail(entry: Entry): Promise<boolean> {
    let result: ReadResult
    try {
      result = await this.#deps.read(entry.id, undefined)
    } catch {
      return false // sin conexión: el próximo resync (o mostrarla) lo reintenta
    }
    if (this.#entries.get(entry.id) !== entry) return false
    entry.reload = false
    entry.stale = false
    entry.gapRetries = 0
    entry.pending = []
    entry.pendingChars = 0
    entry.needsReset = true
    // Lo retenido mientras tanto es anterior a la cola o se vuelve a leer a continuación.
    entry.held = []
    entry.offset = Math.max(entry.offset, result.offset)
    this.#push(entry, result.offset >= entry.offset ? safeStart(result.data) : '')
    this.#markDirty(entry)
    return true
  }

  #markDirty(entry: Entry): void {
    this.#dirty.add(entry)
    if (this.#scheduled) return
    this.#scheduled = true
    this.#deps.frame(() => this.#flush())
  }

  #flush(): void {
    this.#scheduled = false
    for (const entry of [...this.#dirty]) {
      this.#dirty.delete(entry)
      this.#writeSome(entry)
    }
  }

  #writeSome(entry: Entry): void {
    const sink = entry.sink
    if (sink === undefined || entry.writing) {
      return
    }
    if (entry.needsReset) {
      entry.needsReset = false
      sink.reset()
    }
    if (entry.pendingChars === 0) return
    const budget = entry.visible ? this.#visibleBudget : this.#hiddenBudget
    if (budget <= 0) return
    let chunk = ''
    while (entry.pending.length > 0 && chunk.length < budget) {
      const next = entry.pending[0] as string
      const room = budget - chunk.length
      if (next.length <= room) {
        chunk += next
        entry.pending.shift()
      } else {
        let cut = room
        const code = next.charCodeAt(cut - 1)
        if (code >= 0xd800 && code <= 0xdbff) cut--
        if (cut === 0) {
          if (chunk !== '') break
          cut = Math.min(next.length, room + 1)
        }
        chunk += next.slice(0, cut)
        entry.pending[0] = next.slice(cut)
      }
    }
    entry.pendingChars -= chunk.length
    entry.writing = true
    sink.write(chunk, () => {
      entry.writing = false
      if (entry.pendingChars > 0) this.#markDirty(entry)
    })
    // Lo encolado en el destino se procesa en orden: un aviso escrito ahora sale detrás de este trozo.
    this.#settle(entry)
  }
}
