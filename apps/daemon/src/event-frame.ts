import type { BusEvent } from '@nexo/core'

/**
 * Un evento del bus serializado una sola vez para todas las conexiones: entre una y otra solo cambia `seq`, así que
 * `data` (que puede ser un trozo de 64 KiB de salida de terminal) no se vuelve a convertir a JSON por cliente.
 */
export class EventFrame {
  readonly event: BusEvent
  /** `null` mientras no se ha serializado; `undefined` si `data` no tiene representación JSON. */
  #data: string | undefined | null = null

  constructor(event: BusEvent) {
    this.event = event
  }

  /** El mismo texto que `JSON.stringify({ v: 1, event, seq, data })`. */
  encode(seq: number): string {
    if (this.#data === null) this.#data = JSON.stringify(this.event.data) as string | undefined
    // JSON.stringify omite una clave cuyo valor no se puede serializar (p. ej. `undefined`).
    const data = this.#data === undefined ? '' : `,"data":${this.#data}`
    return `{"v":1,"event":${JSON.stringify(this.event.event)},"seq":${seq}${data}}`
  }
}
