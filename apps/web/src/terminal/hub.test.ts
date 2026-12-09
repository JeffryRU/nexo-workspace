import { describe, expect, it, vi } from 'vitest'
import { manualFrames } from '../test-helpers.ts'
import { type ReadResult, safeStart, sliceFromByte, TerminalHub, type TerminalSink } from './hub.ts'

class Sink implements TerminalSink {
  out = ''
  resets = 0
  hold = false
  dones: (() => void)[] = []
  write(data: string, done: () => void): void {
    this.out += data
    if (this.hold) this.dones.push(done)
    else done()
  }
  reset(): void {
    this.resets++
    this.out = ''
  }
}

function setup(
  read: (id: string, from: number | undefined) => Promise<ReadResult> = async () => ({
    data: '',
    offset: 0,
  }),
) {
  const frames = manualFrames()
  const reader = vi.fn(read)
  const hub = new TerminalHub({ read: reader, frame: frames.frame })
  return { hub, frames, reader }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('sliceFromByte', () => {
  it('corta por bytes UTF-8 sin partir caracteres', () => {
    expect(sliceFromByte('abc', 0)).toBe('abc')
    expect(sliceFromByte('abc', 2)).toBe('c')
    expect(sliceFromByte('ñab', 2)).toBe('ab')
    expect(sliceFromByte('a😀b', 5)).toBe('b')
    expect(sliceFromByte('abc', 99)).toBe('')
  })
})

describe('safeStart', () => {
  it('empieza tras el primer salto de línea, o en el primer ESC si no hay', () => {
    expect(safeStart('31mrojo\x1b[0m\nlínea\n')).toBe('línea\n')
    expect(safeStart('5;1Hxx\x1b[2Jlimpio')).toBe('\x1b[2Jlimpio')
    expect(safeStart('sin nada especial')).toBe('sin nada especial')
    expect(safeStart('')).toBe('')
  })
})

describe('TerminalHub: terminal oculta que se atrasa demasiado', () => {
  it('pasado el tope se vacía y al mostrarse relee la cola y repinta desde cero', async () => {
    const frames = manualFrames()
    const reads: (number | undefined)[] = []
    const hub = new TerminalHub({
      read: async (_id, from) => {
        reads.push(from)
        // la cola empieza a media secuencia ANSI: se descarta hasta el primer salto de línea
        return from === undefined
          ? { data: '[1;31mresto\nfinal\n', offset: 5000 }
          : { data: '', offset: from }
      },
      frame: frames.frame,
      hiddenBudget: 0,
      hiddenPendingChars: 100,
    })
    const sink = new Sink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', false)
    sink.out = 'pantalla vieja'
    hub.onOutput('x1', 60, 'a'.repeat(60))
    expect(hub.pendingCharsOf('x1')).toBe(60)
    hub.onOutput('x1', 120, 'b'.repeat(60))
    expect(hub.pendingCharsOf('x1')).toBe(0)
    // lo que llegue mientras sigue oculta se ignora: se releerá
    hub.onOutput('x1', 130, 'c'.repeat(10))
    expect(hub.pendingCharsOf('x1')).toBe(0)
    reads.length = 0
    hub.setVisible('x1', true)
    await tick()
    frames.flush(5)
    expect(reads[0]).toBeUndefined()
    expect(sink.resets).toBe(1)
    expect(sink.out).toBe('final\n')
    expect(hub.offsetOf('x1')).toBe(5000)
    // y sigue con normalidad desde la cola
    hub.onOutput('x1', 5003, 'xyz')
    frames.flush()
    expect(sink.out).toBe('final\nxyz')
  })

  it('por debajo del tope se conserva lo pendiente (no hay relectura)', async () => {
    const frames = manualFrames()
    const read = vi.fn(async (_id: string, from: number | undefined) => ({
      data: '',
      offset: from ?? 0,
    }))
    const hub = new TerminalHub({
      read,
      frame: frames.frame,
      hiddenBudget: 0,
      hiddenPendingChars: 100,
    })
    const sink = new Sink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.onOutput('x1', 90, 'a'.repeat(90))
    read.mockClear()
    hub.setVisible('x1', true)
    await tick()
    frames.flush()
    expect(read).not.toHaveBeenCalled()
    expect(sink.out).toBe('a'.repeat(90))
    expect(sink.resets).toBe(0)
  })
})

describe('TerminalHub', () => {
  it('con hiddenBudget 0 una terminal oculta no recibe nada y al mostrarse recibe lo pendiente', async () => {
    const frames = manualFrames()
    const hub = new TerminalHub({
      read: async () => ({ data: '', offset: 0 }),
      frame: frames.frame,
      hiddenBudget: 0,
    })
    const sink = new Sink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', false)
    hub.onOutput('x1', 3, 'abc')
    frames.flush(5)
    expect(sink.out).toBe('')
    expect(hub.pendingCharsOf('x1')).toBe(3)
    hub.setVisible('x1', true)
    frames.flush()
    expect(sink.out).toBe('abc')
    expect(hub.pendingCharsOf('x1')).toBe(0)
  })

  it('escribe la salida agrupada por fotograma', async () => {
    const { hub, frames } = setup()
    const sink = new Sink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    hub.onOutput('x1', 3, 'abc')
    hub.onOutput('x1', 6, 'def')
    expect(sink.out).toBe('')
    frames.flush()
    expect(sink.out).toBe('abcdef')
    expect(hub.offsetOf('x1')).toBe(6)
  })

  it('descarta duplicados y recorta solapes parciales', async () => {
    const { hub, frames } = setup()
    const sink = new Sink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    hub.onOutput('x1', 3, 'abc')
    hub.onOutput('x1', 3, 'abc')
    hub.onOutput('x1', 5, 'bcde') // solapa un byte con lo anterior
    frames.flush()
    expect(sink.out).toBe('abcde'.slice(0, 3) + 'de'.slice(0))
    expect(hub.offsetOf('x1')).toBe(5)
  })

  it('ignora terminales desconocidas y no crece por ellas', () => {
    const { hub } = setup()
    hub.onOutput('fantasma', 4, 'hola')
    expect(hub.has('fantasma')).toBe(false)
    expect(hub.pendingCharsOf('fantasma')).toBe(0)
  })

  it('al conocer una terminal pide su historial desde 0', async () => {
    const { hub, frames, reader } = setup(async (_id, from) =>
      from === 0 ? { data: 'historial', offset: 9 } : { data: '', offset: 9 },
    )
    const sink = new Sink()
    hub.sync(['x1'])
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    await tick()
    frames.flush()
    expect(sink.out).toBe('historial')
    expect(reader).toHaveBeenCalledWith('x1', 0)
    expect(hub.offsetOf('x1')).toBe(9)
  })

  it('un hueco en los eventos dispara una relectura desde el último offset, sin perder ni duplicar', async () => {
    const full = 'AAAABBBBCCCC'
    let first = true
    const { hub, frames, reader } = setup(async (_id, from) => {
      if (first) {
        first = false
        return { data: '', offset: 0 }
      }
      const data = full.slice(from)
      return { data, offset: full.length }
    })
    const sink = new Sink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    hub.onOutput('x1', 4, 'AAAA')
    // se pierde BBBB: llega CCCC (fin 12)
    hub.onOutput('x1', 12, 'CCCC')
    await tick()
    frames.flush()
    expect(sink.out).toBe('AAAABBBBCCCC')
    expect(reader).toHaveBeenCalledWith('x1', 4)
    expect(hub.offsetOf('x1')).toBe(12)
  })

  it('los eventos que llegan durante la relectura se retienen y luego se aplican', async () => {
    let release!: (r: ReadResult) => void
    const { hub, frames } = setup(
      () =>
        new Promise<ReadResult>((r) => {
          release = r
        }),
    )
    const sink = new Sink()
    hub.sync(['x1'])
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    hub.onOutput('x1', 8, 'HISTORIA') // retenido (se está leyendo)
    hub.onOutput('x1', 11, 'fin')
    release({ data: 'HISTORIA', offset: 8 })
    await tick()
    release({ data: '', offset: 8 })
    await tick()
    frames.flush()
    expect(sink.out).toBe('HISTORIAfin')
  })

  it('si el búfer del daemon ya descartó el offset (truncated) vacía la pantalla', async () => {
    const { hub, frames } = setup(async (_id, from) =>
      from === 0 ? { data: 'nuevo', offset: 105, truncated: true } : { data: '', offset: 105 },
    )
    const sink = new Sink()
    sink.out = 'viejo'
    hub.sync(['x1'])
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    await tick()
    frames.flush()
    expect(sink.resets).toBe(1)
    expect(sink.out).toBe('nuevo')
  })

  it('resync relee de todas las terminales desde su offset', async () => {
    const { hub, reader } = setup()
    hub.sync(['a', 'b'])
    await tick()
    reader.mockClear()
    await hub.resync()
    expect(reader.mock.calls.map((c) => c[0]).sort()).toEqual(['a', 'b'])
  })

  it('si la lectura falla (sin conexión) no rompe y se puede reintentar', async () => {
    let fail = true
    const { hub, frames } = setup(async () => {
      if (fail) throw new Error('desconectado')
      return { data: 'ok', offset: 2 }
    })
    const sink = new Sink()
    hub.sync(['x1'])
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    await tick()
    fail = false
    await hub.resync()
    frames.flush()
    expect(sink.out).toBe('ok')
  })

  it('olvida las terminales que ya no están en la lista', () => {
    const { hub } = setup()
    hub.sync(['a', 'b'])
    hub.sync(['b'])
    expect(hub.has('a')).toBe(false)
    expect(hub.has('b')).toBe(true)
  })

  it('espera a que xterm termine de escribir antes de entregar más (control de flujo)', async () => {
    const { hub, frames } = setup()
    const sink = new Sink()
    sink.hold = true
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    hub.onOutput('x1', 1, 'a')
    frames.flush()
    hub.onOutput('x1', 2, 'b')
    frames.flush()
    expect(sink.out).toBe('a')
    sink.dones.shift()?.()
    frames.flush()
    expect(sink.out).toBe('ab')
  })

  it('sin sink la salida queda pendiente hasta que se conecta uno', async () => {
    const { hub, frames } = setup()
    hub.sync(['x1'])
    await tick()
    hub.onOutput('x1', 3, 'abc')
    frames.flush()
    const sink = new Sink()
    const detach = hub.attach('x1', sink)
    frames.flush()
    expect(sink.out).toBe('abc')
    detach()
    hub.onOutput('x1', 4, 'd')
    frames.flush()
    expect(sink.out).toBe('abc')
  })

  it('attach a una terminal desconocida no hace nada y dispose limpia', () => {
    const { hub } = setup()
    expect(() => hub.attach('nada', new Sink())()).not.toThrow()
    hub.setVisible('nada', true)
    hub.dispose()
    hub.onOutput('x', 1, 'a')
    expect(hub.has('x')).toBe(false)
  })

  describe('puesta al día tras una ráfaga', () => {
    /** Historial simulado: el daemon conserva solo los últimos `keep` bytes. */
    function ring(total: () => number, keep = Number.POSITIVE_INFINITY) {
      return async (_id: string, fromOffset: number | undefined): Promise<ReadResult> => {
        const end = total()
        const oldest = Math.max(0, end - keep)
        // Sin offset: la cola (los últimos 1000 bytes).
        const from = fromOffset ?? Math.max(oldest, end - 1000)
        const start = Math.max(from, oldest)
        const len = Math.min(end - start, 1000)
        return {
          data: 'x'.repeat(len),
          offset: start + len,
          ...(from < oldest ? { truncated: true } : {}),
        }
      }
    }

    it('muchos resync seguidos comparten una sola cadena de lecturas', async () => {
      const { hub, reader } = setup(ring(() => 5000))
      hub.sync(['x1'])
      await tick()
      const base = reader.mock.calls.length
      await Promise.all(Array.from({ length: 30 }, () => hub.resync()))
      // 5 lecturas con datos + 1 vacía como mucho, no 30 cadenas.
      expect(reader.mock.calls.length - base).toBeLessThanOrEqual(1)
      expect(hub.offsetOf('x1')).toBe(5000)
    })

    it('si el daemon ya descartó lo pedido (truncated) salta a lo más antiguo disponible y reinicia', async () => {
      const { hub, frames, reader } = setup(ring(() => 100_000, 3000))
      const sink = new Sink()
      hub.sync(['x1'])
      hub.attach('x1', sink)
      hub.setVisible('x1', true)
      await tick()
      frames.flush(50)
      expect(sink.resets).toBeGreaterThanOrEqual(1)
      expect(hub.offsetOf('x1')).toBe(100_000)
      expect(sink.out.length).toBe(3000)
      // Una sola relectura truncada y tres de cola: no reintenta desde el mismo offset.
      const froms = reader.mock.calls.map((c) => c[1])
      expect(new Set(froms.slice(0, 4)).size).toBe(Math.min(4, froms.length))
    })

    it('más de 64 rondas: sigue en otra tarea hasta alcanzar el offset actual', async () => {
      const { hub, reader } = setup(ring(() => 70_000))
      hub.sync(['x1'])
      await new Promise((r) => setTimeout(r, 50))
      expect(hub.offsetOf('x1')).toBe(70_000)
      expect(reader.mock.calls.length).toBeGreaterThan(64)
    })

    it('una terminal oculta con xterm no relee hasta que se muestra', async () => {
      let end = 10
      const { hub, frames, reader } = setup(ring(() => end))
      const sink = new Sink()
      hub.sync(['x1'])
      await tick()
      hub.attach('x1', sink)
      hub.setVisible('x1', false)
      const base = reader.mock.calls.length
      end = 3000
      await hub.resync()
      hub.onOutput('x1', 4000, 'y'.repeat(10)) // hueco: tampoco relee
      await tick()
      expect(reader.mock.calls.length).toBe(base)
      hub.setVisible('x1', true)
      await tick()
      frames.flush(50)
      expect(reader.mock.calls.length).toBeGreaterThan(base)
      expect(hub.offsetOf('x1')).toBe(3000)
      expect(sink.out.length).toBe(3000)
    })

    it('la conexión se cae a mitad de la puesta al día: el siguiente resync continúa sin duplicar', async () => {
      let fail = false
      const inner = ring(() => 4000)
      const { hub, frames } = setup(async (id, from) => {
        if (fail && (from ?? 0) >= 2000) throw new Error('sin conexión')
        return inner(id, from)
      })
      const sink = new Sink()
      hub.sync(['x1'])
      hub.attach('x1', sink)
      hub.setVisible('x1', true)
      fail = true
      await tick()
      await tick()
      expect(hub.offsetOf('x1')).toBe(2000)
      fail = false
      await hub.resync()
      frames.flush(50)
      expect(hub.offsetOf('x1')).toBe(4000)
      expect(sink.out).toBe('x'.repeat(4000))
    })
  })
})

/** Destino que anota lo escrito en `order`. */
const recording = (order: string[]): TerminalSink => ({
  write(d, done) {
    order.push(d)
    done()
  },
  reset() {},
})

describe('TerminalHub.whenIdle', () => {
  it('una terminal desconocida o ya al día avisa enseguida', async () => {
    const { hub } = setup()
    const cb = vi.fn()
    hub.whenIdle('nadie', cb)
    expect(cb).toHaveBeenCalledTimes(1)
    hub.sync(['x1'])
    await tick()
    hub.whenIdle('x1', cb)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('espera a que lo pendiente pase al destino y avisa detrás de ello', async () => {
    const { hub, frames } = setup()
    const order: string[] = []
    const sink = recording(order)
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    hub.onOutput('x1', 3, 'abc')
    hub.whenIdle('x1', () => order.push('aviso'))
    expect(order).toEqual([])
    frames.flush()
    expect(order).toEqual(['abc', 'aviso'])
  })

  it('espera a la relectura en curso (recarga tras terminar)', async () => {
    let release: (r: ReadResult) => void = () => {}
    const { hub, frames } = setup(
      () =>
        new Promise<ReadResult>((r) => {
          release = r
        }),
    )
    const order: string[] = []
    hub.attach('x1', recording(order))
    hub.setVisible('x1', true)
    hub.whenIdle('x1', () => order.push('aviso'))
    release({ data: 'última línea', offset: 13 })
    await tick()
    expect(order).toEqual([])
    release({ data: '', offset: 13 })
    await tick()
    frames.flush()
    expect(order).toEqual(['última línea', 'aviso'])
  })

  it('la cancelación evita el aviso', async () => {
    const { hub, frames } = setup()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', { write: (_d, done) => done(), reset() {} })
    hub.setVisible('x1', true)
    hub.onOutput('x1', 1, 'a')
    const cb = vi.fn()
    const cancel = hub.whenIdle('x1', cb)
    cancel()
    frames.flush()
    expect(cb).not.toHaveBeenCalled()
  })
})
