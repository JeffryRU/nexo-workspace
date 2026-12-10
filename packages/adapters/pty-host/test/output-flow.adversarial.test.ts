import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createHostHandler, type PtyLike } from '../src/host-handler.ts'
import type { OutputFlowOptions } from '../src/output-flow.ts'
import type { HostEvent } from '../src/protocol.ts'

// El daemon que se atrasa, sin Windows ni procesos: el host real (host-handler) habla con un IPC falso y lento que se
// comporta como `process.send` (cola en memoria del host; `false` pasados 128 KiB; callback al salir el mensaje) y con
// PTYs falsos que escupen salida numerada tan rápido como se les deja leer.

const NODE_SEND_LIMIT = 128 * 1024
const tick = () => new Promise<void>((resolve) => setImmediate(resolve))
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

type Queued = { event: HostEvent; bytes: number; onSent: () => void }

/** IPC del host al daemon: lo enviado queda en cola (memoria del host) hasta que el daemon lo lee. */
class SlowChannel {
  readonly #queue: Queued[] = []
  readonly received: HostEvent[] = []
  #queuedBytes = 0
  queuedChars = 0
  maxQueuedChars = 0
  readonly #limit: number

  constructor(limit = NODE_SEND_LIMIT) {
    this.#limit = limit
  }

  send = (event: HostEvent, onSent: () => void): boolean => {
    const bytes = JSON.stringify(event).length
    this.#queue.push({ event, bytes, onSent })
    this.#queuedBytes += bytes
    if (event.t === 'data') this.queuedChars += event.data.length
    this.maxQueuedChars = Math.max(this.maxQueuedChars, this.queuedChars)
    return this.#queuedBytes < this.#limit
  }

  /** El daemon lee hasta `n` mensajes (en orden). */
  read(n: number): void {
    for (const item of this.#queue.splice(0, n)) {
      this.#queuedBytes -= item.bytes
      if (item.event.t === 'data') this.queuedChars -= item.event.data.length
      this.received.push(item.event)
      item.onSent()
    }
  }

  get pending(): number {
    return this.#queue.length
  }

  /** Salida recibida por terminal, en orden de llegada, y si su `exit` llegó después de toda ella. */
  outputOf(id: number): { text: string; exitedLast: boolean } {
    let text = ''
    let exitAt = -1
    let lastDataAt = -1
    this.received.forEach((e, i) => {
      if (!('id' in e) || e.id !== id) return
      if (e.t === 'data') {
        text += e.data
        lastDataAt = i
      } else if (e.t === 'exit') exitAt = i
    })
    return { text, exitedLast: exitAt > lastDataAt }
  }
}

/**
 * PTY falso: entrega `chunks` de `perTick` en `perTick` mientras no esté pausado, como node-pty leyendo un proceso
 * que escribe sin parar. Con `dies`, el proceso termina tras escribir el trozo `dies.after` y, como node-pty en Unix,
 * si 200 ms después la salida sigue sin leerse (pausado), se pierde el resto.
 */
class FloodPty implements PtyLike {
  readonly pid: number
  alive = true
  paused = false
  pauses = 0
  emitted = 0
  #data: (data: string) => void = () => {}
  #exit: (e: { exitCode: number | undefined }) => void = () => {}
  #scheduled = false
  #done = false
  readonly #chunks: readonly string[]
  readonly #perTick: number
  readonly #dies: { after: number; destroyMs: number } | undefined

  constructor(
    pid: number,
    chunks: readonly string[],
    perTick: number,
    dies?: { after: number; destroyMs: number },
  ) {
    this.pid = pid
    this.#chunks = chunks
    this.#perTick = perTick
    this.#dies = dies
  }

  write(): void {}
  resize(): void {}
  kill(): void {}
  pause(): void {
    if (!this.paused) this.pauses++
    this.paused = true
  }
  resume(): void {
    this.paused = false
    this.#schedule()
  }
  onData(listener: (data: string) => void): void {
    this.#data = listener
    this.#schedule()
  }
  onExit(listener: (e: { exitCode: number | undefined }) => void): void {
    this.#exit = listener
  }

  #finish(): void {
    if (this.#done) return
    this.#done = true
    this.#exit({ exitCode: 0 })
  }

  #schedule(): void {
    if (this.#scheduled || this.paused || this.#done) return
    this.#scheduled = true
    setImmediate(() => {
      this.#scheduled = false
      for (let i = 0; i < this.#perTick && !this.paused && !this.#done; i++) {
        if (this.emitted === this.#chunks.length) {
          this.#finish()
          return
        }
        this.#data(this.#chunks[this.emitted++] as string)
        if (this.#dies !== undefined && this.emitted === this.#dies.after && this.alive) {
          this.alive = false
          setTimeout(() => {
            if (this.paused) this.#finish()
          }, this.#dies.destroyMs)
        }
      }
      this.#schedule()
    })
  }
}

const spawnMsg = (id: number) => ({
  t: 'spawn',
  id,
  file: 'x',
  args: [],
  cwd: '/',
  env: {},
  name: 'xterm',
  cols: 80,
  rows: 24,
  conptyDll: false,
})

/** Salida numerada: cualquier pérdida o reordenación cambia el texto. */
function numbered(id: number, count: number, size: (i: number) => number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const head = `[t${id}#${i}]`
    return head + 'x'.repeat(Math.max(0, size(i) - head.length))
  })
}

type Run = { channel: SlowChannel; ptys: FloodPty[] }

/** Varias terminales inundando a la vez; el daemon lee `readPerTick` mensajes por vuelta del bucle. */
async function flood(opts: {
  terminals: string[][]
  perTick: number
  readPerTick: number
  flow?: OutputFlowOptions
  channelLimit?: number
}): Promise<Run> {
  const channel = new SlowChannel(opts.channelLimit)
  const ptys: FloodPty[] = []
  const handle = createHostHandler({
    platform: 'linux',
    send: channel.send,
    log: () => {},
    exit: () => {},
    flow: { isAlive: () => true, ...opts.flow },
    spawnPty: () => {
      const pty = new FloodPty(1000 + ptys.length, opts.terminals[ptys.length] ?? [], opts.perTick)
      ptys.push(pty)
      return pty
    },
  })
  opts.terminals.forEach((_, i) => {
    handle(spawnMsg(i + 1))
  })
  const exited = () => channel.received.filter((e) => e.t === 'exit').length
  for (let guard = 0; exited() < opts.terminals.length; guard++) {
    if (guard > 200_000) throw new Error('el flujo no terminó')
    await tick()
    channel.read(opts.readPerTick)
  }
  return { channel, ptys }
}

describe('pty-host adversarial: control de flujo con un daemon lento', () => {
  const HIGH = 64 * 1024
  const LOW = 16 * 1024
  const CHUNK = 4096

  it('la salida en vuelo queda acotada y llega entera y en orden', async () => {
    const terminals = [1, 2, 3].map((id) => numbered(id, 512, () => CHUNK))
    const { channel, ptys } = await flood({
      terminals,
      perTick: 8,
      readPerTick: 1,
      flow: { highWaterChars: HIGH, lowWaterChars: LOW },
    })
    // Sin control de flujo cabrían 3 × 2 MiB en la cola; con él, la marca alta más un trozo.
    expect(channel.maxQueuedChars).toBeLessThanOrEqual(HIGH + CHUNK)
    for (const [i, chunks] of terminals.entries()) {
      const { text, exitedLast } = channel.outputOf(i + 1)
      expect(text).toBe(chunks.join(''))
      expect(exitedLast).toBe(true)
    }
    for (const pty of ptys) expect(pty.pauses).toBeGreaterThan(0)
    expect(channel.pending).toBe(0)
  })

  it('el umbral del canal (send() en false) basta aunque la marca alta sea enorme', async () => {
    const terminals = [numbered(1, 400, () => CHUNK)]
    const { channel } = await flood({
      terminals,
      perTick: 8,
      readPerTick: 1,
      flow: { highWaterChars: 1e12, lowWaterChars: 1e12 },
    })
    expect(channel.maxQueuedChars).toBeLessThanOrEqual(NODE_SEND_LIMIT + CHUNK)
    expect(channel.outputOf(1).text).toBe(terminals[0]?.join(''))
  })

  it('referencia: sin control de flujo la cola crece con toda la salida', async () => {
    const terminals = [numbered(1, 400, () => CHUNK)]
    const { channel } = await flood({
      terminals,
      perTick: 8,
      readPerTick: 1,
      flow: { highWaterChars: 1e12, lowWaterChars: 1e12 },
      channelLimit: Number.POSITIVE_INFINITY,
    })
    expect(channel.maxQueuedChars).toBeGreaterThan(1024 * 1024)
  })

  it('con trozos, ritmos y marcas arbitrarios nunca se pierde ni se reordena nada y la cola queda acotada', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(fc.integer({ min: 1, max: 6000 }), { minLength: 1, maxLength: 60 }), {
          minLength: 1,
          maxLength: 3,
        }),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 1024, max: 32 * 1024 }),
        fc.integer({ min: 0, max: 100 }),
        async (sizes, perTick, readPerTick, high, lowPercent) => {
          const terminals = sizes.map((s, i) => numbered(i + 1, s.length, (j) => s[j] ?? 1))
          const maxChunk = Math.max(...terminals.flat().map((c) => c.length))
          const { channel } = await flood({
            terminals,
            perTick,
            readPerTick,
            flow: { highWaterChars: high, lowWaterChars: Math.floor((high * lowPercent) / 100) },
          })
          expect(channel.maxQueuedChars).toBeLessThanOrEqual(high + maxChunk)
          for (const [i, chunks] of terminals.entries()) {
            const { text, exitedLast } = channel.outputOf(i + 1)
            expect(text).toBe(chunks.join(''))
            expect(exitedLast).toBe(true)
          }
        },
      ),
      { numRuns: 40 },
    )
  })

  async function diesWhilePaused(exitCheckMs: number): Promise<{ text: string; expected: string }> {
    const channel = new SlowChannel()
    const chunks = numbered(1, 12, () => CHUNK)
    let pty: FloodPty | undefined
    const handle = createHostHandler({
      platform: 'linux',
      send: channel.send,
      log: () => {},
      exit: () => {},
      flow: {
        highWaterChars: 3 * CHUNK,
        lowWaterChars: CHUNK,
        exitCheckMs,
        isAlive: () => pty?.alive ?? false,
      },
      spawnPty: () => {
        // El proceso escribe 12 trozos y termina tras el 4.º: el resto queda en el búfer del PTY.
        pty = new FloodPty(1000, chunks, 1, { after: 4, destroyMs: 200 })
        return pty
      },
    })
    handle(spawnMsg(1))
    // El daemon no lee nada durante 600 ms: la terminal se pausa y su proceso termina estando pausada.
    await sleep(600)
    while (!channel.received.some((e) => e.t === 'exit')) {
      channel.read(100)
      await tick()
    }
    return { text: channel.outputOf(1).text, expected: chunks.join('') }
  }

  it('si el proceso termina con la terminal pausada, se vacía antes de que node-pty la cierre', async () => {
    const { text, expected } = await diesWhilePaused(20)
    expect(text).toBe(expected)
  })

  it('referencia: sin la comprobación de procesos terminados, esa salida se perdería', async () => {
    const { text, expected } = await diesWhilePaused(60_000)
    expect(text.length).toBeLessThan(expected.length)
    expect(expected.startsWith(text)).toBe(true)
  })
})
