import { describe, expect, it, vi } from 'vitest'
import { manualFrames } from '../test-helpers.ts'
import { TerminalHub, type TerminalSink } from './hub.ts'

class CountingSink implements TerminalSink {
  total = 0
  maxChunk = 0
  writes = 0
  write(data: string, done: () => void): void {
    this.total += data.length
    this.maxChunk = Math.max(this.maxChunk, data.length)
    this.writes++
    done()
  }
  reset(): void {}
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('hub: ráfagas y datos hostiles', () => {
  it('hiddenBudget 0: 10 MB a una terminal oculta no escriben nada y lo pendiente sigue acotado', async () => {
    const frames = manualFrames()
    const hub = new TerminalHub({
      frame: frames.frame,
      read: async () => ({ data: '', offset: 0 }),
      maxPendingChars: 1024 * 1024,
      hiddenBudget: 0,
    })
    const sink = new CountingSink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', false)
    const chunk = 'x'.repeat(1024 * 1024)
    for (let i = 1; i <= 10; i++) hub.onOutput('x1', i * chunk.length, chunk)
    frames.flush(1000)
    expect(sink.total).toBe(0)
    expect(hub.pendingCharsOf('x1')).toBeLessThanOrEqual(1024 * 1024)
    hub.setVisible('x1', true)
    frames.flush(100_000)
    expect(hub.pendingCharsOf('x1')).toBe(0)
    expect(sink.total).toBeLessThanOrEqual(1024 * 1024)
  })

  it('10 MB a una terminal oculta: memoria acotada y entregas por fotograma pequeñas', async () => {
    const frames = manualFrames()
    const hub = new TerminalHub({
      frame: frames.frame,
      read: async () => ({ data: '', offset: 0 }),
      maxPendingChars: 1024 * 1024,
      hiddenBudget: 32 * 1024,
    })
    const sink = new CountingSink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', false)
    const chunk = 'x'.repeat(1024 * 1024)
    let offset = 0
    for (let i = 0; i < 10; i++) {
      offset += chunk.length
      hub.onOutput('x1', offset, chunk)
      expect(hub.pendingCharsOf('x1')).toBeLessThanOrEqual(1024 * 1024)
    }
    frames.flush(1)
    expect(sink.maxChunk).toBeLessThanOrEqual(32 * 1024)
    // En un solo fotograma jamás se entrega más que el presupuesto.
    expect(sink.total).toBeLessThanOrEqual(32 * 1024)
    // Vaciando fotograma a fotograma se termina: no hay bucle infinito.
    frames.flush(100_000)
    expect(hub.pendingCharsOf('x1')).toBe(0)
    expect(sink.total).toBeLessThanOrEqual(1024 * 1024)
  })

  it('un único fragmento mayor que el tope conserva solo su final', async () => {
    const frames = manualFrames()
    const hub = new TerminalHub({
      frame: frames.frame,
      read: async () => ({ data: '', offset: 0 }),
      maxPendingChars: 1000,
    })
    hub.sync(['x1'])
    await tick()
    hub.onOutput('x1', 5000, 'y'.repeat(5000))
    expect(hub.pendingCharsOf('x1')).toBe(1000)
  })

  it('no parte un par sustituto al trocear', async () => {
    const frames = manualFrames()
    const hub = new TerminalHub({
      frame: frames.frame,
      read: async () => ({ data: '', offset: 0 }),
      visibleBudget: 5,
    })
    const pieces: string[] = []
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', {
      write: (d, done) => {
        pieces.push(d)
        done()
      },
      reset: () => {},
    })
    hub.setVisible('x1', true)
    hub.onOutput('x1', 40, '😀'.repeat(10))
    frames.flush(100)
    for (const p of pieces) expect(p).not.toMatch(/[\ud800-\udbff]$/)
    expect(pieces.join('')).toBe('😀'.repeat(10))
  })

  it('tras una ráfaga que agota los reintentos de hueco, la salida se recupera cuando se calma', async () => {
    const frames = manualFrames()
    const total = 'ABCDEFGHIJ'
    let calmed = false
    const hub = new TerminalHub({
      frame: frames.frame,
      gapRecoveryMs: 5,
      // Mientras dura la ráfaga el daemon no ofrece nada nuevo; luego devuelve todo lo que falta.
      read: async (_id, from) =>
        calmed
          ? { data: total.slice(from ?? 0), offset: total.length }
          : { data: '', offset: from ?? 0 },
    })
    const sink = {
      out: '',
      write(d: string, done: () => void) {
        this.out += d
        done()
      },
      reset() {},
    }
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    // Eventos con hueco (empiezan en 5): agotan los reintentos y se descartarían para siempre.
    for (let i = 0; i < 10; i++) {
      hub.onOutput('x1', 10, 'FGHIJ')
      await tick()
    }
    frames.flush(10)
    expect(sink.out).toBe('')
    calmed = true
    await new Promise((r) => setTimeout(r, 30))
    hub.onOutput('x1', 10, 'FGHIJ') // la salida final dispara la recuperación pendiente
    await new Promise((r) => setTimeout(r, 60))
    frames.flush(10)
    expect(sink.out).toBe(total)
    expect(hub.offsetOf('x1')).toBe(total.length)
    hub.dispose()
  })

  it('offsets absurdos (muy grandes, retrocesos) no rompen ni bloquean', async () => {
    const frames = manualFrames()
    let reads = 0
    const hub = new TerminalHub({
      frame: frames.frame,
      read: async () => {
        reads++
        return { data: 'z', offset: reads } // avanza 1 byte por lectura, nunca termina
      },
    })
    hub.sync(['x1'])
    await tick()
    hub.onOutput('x1', Number.MAX_SAFE_INTEGER, 'a')
    await tick()
    await new Promise((r) => setTimeout(r, 20))
    // Tope de rondas por relectura × (1 + continuaciones) × reintentos de hueco.
    expect(reads).toBeLessThanOrEqual(64 * 9 * 4)
    hub.onOutput('x1', -5, 'a')
    hub.onOutput('x1', 0, '')
  })

  it('miles de eventos para terminales inexistentes no acumulan estado', () => {
    const frames = manualFrames()
    const hub = new TerminalHub({
      frame: frames.frame,
      read: async () => ({ data: '', offset: 0 }),
    })
    for (let i = 0; i < 5000; i++) hub.onOutput(`fantasma-${i}`, 10, '0123456789')
    expect(frames.pending).toBe(0)
  })

  it('una terminal eliminada durante la relectura no revive', async () => {
    const frames = manualFrames()
    let release!: (v: { data: string; offset: number }) => void
    const hub = new TerminalHub({
      frame: frames.frame,
      read: () =>
        new Promise((r) => {
          release = r
        }),
    })
    hub.sync(['x1'])
    hub.sync([])
    release({ data: 'tarde', offset: 5 })
    await tick()
    expect(hub.has('x1')).toBe(false)
    expect(frames.pending).toBe(0)
  })
})

describe('hub: avisos en espera (whenIdle)', () => {
  it('miles de avisos y cancelaciones cruzadas: salen una vez, en orden, y dispose los suelta', async () => {
    const frames = manualFrames()
    const hub = new TerminalHub({
      frame: frames.frame,
      read: async () => ({ data: '', offset: 0 }),
    })
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', new CountingSink())
    hub.setVisible('x1', true)
    hub.onOutput('x1', 1, 'a')
    const fired: number[] = []
    const cancels = Array.from({ length: 5000 }, (_, i) => hub.whenIdle('x1', () => fired.push(i)))
    for (let i = 0; i < 5000; i += 2) cancels[i]?.()
    // Cancelar dos veces no rompe nada.
    cancels[0]?.()
    frames.flush()
    expect(fired).toHaveLength(2500)
    expect(fired.every((n, i) => n === 2 * i + 1)).toBe(true)
    hub.onOutput('x1', 2, 'b')
    const late: number[] = []
    hub.whenIdle('x1', () => late.push(1))
    hub.dispose()
    frames.flush()
    expect(late).toEqual([])
    // Tras dispose avisa enseguida (no queda nada que esperar).
    hub.whenIdle('x1', () => late.push(2))
    expect(late).toEqual([2])
  })

  it('un aviso que lanza no impide los siguientes... ni deja el hub roto', async () => {
    const frames = manualFrames()
    const hub = new TerminalHub({
      frame: frames.frame,
      read: async () => ({ data: '', offset: 0 }),
    })
    hub.sync(['x1'])
    await tick()
    const sink = new CountingSink()
    hub.attach('x1', sink)
    hub.setVisible('x1', true)
    hub.onOutput('x1', 1, 'a')
    const after = vi.fn()
    hub.whenIdle('x1', () => {
      throw new Error('aviso roto')
    })
    hub.whenIdle('x1', after)
    expect(() => frames.flush()).not.toThrow()
    expect(after).toHaveBeenCalledTimes(1)
    hub.onOutput('x1', 2, 'b')
    frames.flush()
    expect(sink.total).toBe(2)
  })
})

describe('hub: terminal oculta desbordada (adversarial)', () => {
  it('una inundación oculta sin xterm no pasa del tope y un resync relee solo la cola', async () => {
    const frames = manualFrames()
    let total = 0
    const reads: (number | undefined)[] = []
    const hub = new TerminalHub({
      frame: frames.frame,
      hiddenPendingChars: 1000,
      read: async (_id, from) => {
        reads.push(from)
        if (from !== undefined) return { data: '', offset: Math.max(from, 0) }
        return { data: `\u001b]0;títu\nlo\n${'z'.repeat(200)}`, offset: total }
      },
    })
    hub.sync(['x1'])
    await tick()
    let peak = 0
    for (let i = 0; i < 2000; i++) {
      total += 100
      hub.onOutput('x1', total, 'y'.repeat(100))
      peak = Math.max(peak, hub.pendingCharsOf('x1'))
    }
    expect(peak).toBeLessThanOrEqual(1000)
    reads.length = 0
    await hub.resync()
    expect(reads[0]).toBeUndefined()
    expect(hub.offsetOf('x1')).toBe(total)
    expect(hub.pendingCharsOf('x1')).toBe(3 + 200)
  })

  it('si la relectura de la cola falla, se reintenta al volver a mostrarla y no se pierde la marca', async () => {
    const frames = manualFrames()
    let down = true
    const hub = new TerminalHub({
      frame: frames.frame,
      hiddenBudget: 0,
      hiddenPendingChars: 10,
      read: async (_id, from) => {
        if (from === undefined && down) throw new Error('sin conexión')
        return from === undefined ? { data: 'cola', offset: 500 } : { data: '', offset: from }
      },
    })
    const writes: string[] = []
    let resets = 0
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', {
      write: (d, done) => {
        writes.push(d)
        done()
      },
      reset: () => resets++,
    })
    hub.onOutput('x1', 50, 'q'.repeat(50))
    hub.setVisible('x1', true)
    await tick()
    frames.flush()
    expect(writes).toEqual([])
    hub.setVisible('x1', false)
    down = false
    // un evento con hueco estando oculta vuelve a marcarla; al mostrarla se relee la cola
    hub.onOutput('x1', 600, 'w')
    hub.setVisible('x1', true)
    await tick()
    frames.flush()
    expect(resets).toBe(1)
    expect(writes.join('')).toBe('cola')
  })

  it('la terminal desaparece mientras se relee la cola: no escribe nada ni revive', async () => {
    const frames = manualFrames()
    let release!: (r: { data: string; offset: number }) => void
    const hub = new TerminalHub({
      frame: frames.frame,
      hiddenBudget: 0,
      hiddenPendingChars: 10,
      read: (_id, from) =>
        from === undefined
          ? new Promise((r) => {
              release = r
            })
          : Promise.resolve({ data: '', offset: from }),
    })
    const sink = new CountingSink()
    hub.sync(['x1'])
    await tick()
    hub.attach('x1', sink)
    hub.onOutput('x1', 50, 'q'.repeat(50))
    hub.setVisible('x1', true)
    await tick()
    hub.sync([])
    release({ data: 'tarde', offset: 99 })
    await tick()
    frames.flush()
    expect(hub.has('x1')).toBe(false)
    expect(sink.total).toBe(0)
  })
})
