import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_HIGH_WATER_CHARS,
  DEFAULT_LOW_WATER_CHARS,
  isProcessAlive,
  OutputFlow,
  type OutputFlowOptions,
} from '../src/output-flow.ts'

class FakePty {
  readonly calls: string[] = []
  onPause: () => void = () => {}
  onResume: () => void = () => {}
  pause(): void {
    this.calls.push('pause')
    this.onPause()
  }
  resume(): void {
    this.calls.push('resume')
    this.onResume()
  }
}

/** Canal falso: guarda el callback de cada envío para soltarlo cuando la prueba quiera. */
function channel(returns: () => boolean = () => true) {
  const pending: (() => void)[] = []
  return {
    pending,
    send: (onSent: () => void) => {
      pending.push(onSent)
      return returns()
    },
    /** El daemon «lee» los `n` mensajes más antiguos. */
    drain(n = pending.length) {
      for (const done of pending.splice(0, n)) done()
    },
  }
}

const options: OutputFlowOptions = { highWaterChars: 100, lowWaterChars: 20, isAlive: () => true }
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

describe('OutputFlow: marcas de agua', () => {
  it('pausa todas las terminales al pasar la marca alta y las reanuda al bajar de la baja', () => {
    const flow = new OutputFlow(options)
    const a = new FakePty()
    const b = new FakePty()
    flow.add(1, a, 10)
    flow.add(2, b, 11)
    const ch = channel()
    flow.send(60, ch.send)
    flow.send(40, ch.send)
    expect(flow.paused).toBe(false)
    expect(flow.queuedChars).toBe(100)
    flow.send(1, ch.send)
    expect(flow.paused).toBe(true)
    expect(a.calls).toEqual(['pause'])
    expect(b.calls).toEqual(['pause'])
    ch.drain(1)
    expect(flow.queuedChars).toBe(41)
    expect(flow.paused).toBe(true)
    ch.drain(1)
    expect(flow.queuedChars).toBe(1)
    expect(flow.paused).toBe(false)
    expect(a.calls).toEqual(['pause', 'resume'])
    expect(b.calls).toEqual(['pause', 'resume'])
  })

  it('send() en false pausa hasta que ese mensaje sale, aunque la cola sea pequeña', () => {
    const flow = new OutputFlow(options)
    const pty = new FakePty()
    flow.add(1, pty, 10)
    let full = false
    const ch = channel(() => !full)
    flow.send(1, ch.send)
    full = true
    flow.send(1, ch.send)
    expect(flow.paused).toBe(true)
    full = false
    ch.drain(1)
    expect(flow.paused).toBe(true)
    ch.drain(1)
    expect(flow.paused).toBe(false)
    expect(pty.calls).toEqual(['pause', 'resume'])
  })

  it('un callback que llega antes de que send() devuelva false no deja el canal bloqueado', () => {
    const flow = new OutputFlow(options)
    flow.add(1, new FakePty(), 10)
    flow.send(5, (onSent) => {
      onSent()
      return false
    })
    expect(flow.paused).toBe(false)
    expect(flow.queuedChars).toBe(0)
  })

  it('un callback repetido solo descuenta una vez', () => {
    const flow = new OutputFlow(options)
    let done = (): void => {}
    flow.send(50, (onSent) => {
      done = onSent
      return false
    })
    done()
    done()
    expect(flow.queuedChars).toBe(0)
    expect(flow.paused).toBe(false)
  })

  it('una terminal que nace con la pausa en curso empieza pausada y se reanuda con las demás', () => {
    const flow = new OutputFlow(options)
    const ch = channel()
    flow.send(500, ch.send)
    const late = new FakePty()
    flow.add(7, late, 10)
    expect(late.calls).toEqual(['pause'])
    ch.drain()
    expect(late.calls).toEqual(['pause', 'resume'])
  })

  it('una terminal que salió deja de pausarse y reanudarse', () => {
    const flow = new OutputFlow(options)
    const pty = new FakePty()
    flow.add(1, pty, 10)
    const ch = channel()
    flow.send(500, ch.send)
    flow.remove(1)
    ch.drain()
    expect(pty.calls).toEqual(['pause'])
  })

  it('release reanuda la terminal pausada y la deja fuera del control de flujo', () => {
    const flow = new OutputFlow(options)
    const a = new FakePty()
    const b = new FakePty()
    flow.add(1, a, 10)
    flow.add(2, b, 11)
    expect(flow.release(1)).toBe(false)
    const ch = channel()
    flow.send(500, ch.send)
    expect(a.calls).toEqual([])
    expect(b.calls).toEqual(['pause'])
    expect(flow.release(2)).toBe(true)
    expect(b.calls).toEqual(['pause', 'resume'])
    expect(flow.release(99)).toBe(false)
    ch.drain()
    expect(b.calls).toEqual(['pause', 'resume'])
  })

  it('valores por omisión y marcas incoherentes se corrigen', () => {
    expect(DEFAULT_LOW_WATER_CHARS).toBeLessThan(DEFAULT_HIGH_WATER_CHARS)
    const flow = new OutputFlow({ highWaterChars: 10, lowWaterChars: 50, isAlive: () => true })
    const pty = new FakePty()
    flow.add(1, pty, 10)
    const ch = channel()
    flow.send(11, ch.send)
    expect(flow.paused).toBe(true)
    // La marca baja no puede pasar de la alta: con 10 o menos en cola se reanuda.
    flow.send(0, ch.send)
    ch.drain(1)
    expect(flow.paused).toBe(false)
    expect(new OutputFlow().paused).toBe(false)
  })

  it('un pause o resume que lanza no rompe el control de flujo', () => {
    const flow = new OutputFlow(options)
    const pty = new FakePty()
    pty.onPause = () => {
      throw new Error('socket cerrado')
    }
    pty.onResume = () => {
      throw new Error('socket cerrado')
    }
    flow.add(1, pty, 10)
    const ch = channel()
    expect(() => flow.send(500, ch.send)).not.toThrow()
    expect(() => ch.drain()).not.toThrow()
    expect(flow.paused).toBe(false)
  })
})

describe('OutputFlow: procesos que terminan en pausa', () => {
  it('libera la terminal pausada cuyo proceso ya no existe, aunque el canal siga lleno', async () => {
    const dead = new Set<number>()
    const flow = new OutputFlow({ ...options, exitCheckMs: 5, isAlive: (pid) => !dead.has(pid) })
    const a = new FakePty()
    const b = new FakePty()
    flow.add(1, a, 10)
    flow.add(2, b, 11)
    const ch = channel()
    flow.send(500, ch.send)
    dead.add(10)
    await tick(40)
    expect(a.calls).toEqual(['pause', 'resume'])
    expect(b.calls).toEqual(['pause'])
    expect(flow.paused).toBe(true)
    ch.drain()
    expect(b.calls).toEqual(['pause', 'resume'])
    // Liberada: aunque el canal se vuelva a llenar, no se pausa otra vez.
    flow.send(500, ch.send)
    expect(a.calls).toEqual(['pause', 'resume'])
    ch.drain()
  })

  it('sin pausa no se comprueba nada', async () => {
    let checks = 0
    const flow = new OutputFlow({
      ...options,
      exitCheckMs: 2,
      isAlive: () => {
        checks++
        return true
      },
    })
    flow.add(1, new FakePty(), 10)
    await tick(20)
    expect(checks).toBe(0)
    const ch = channel()
    flow.send(500, ch.send)
    await tick(20)
    expect(checks).toBeGreaterThan(0)
    ch.drain()
    const after = checks
    await tick(20)
    expect(checks).toBe(after)
  })

  it('isProcessAlive distingue un proceso vivo de uno que ya terminó', async () => {
    expect(isProcessAlive(process.pid)).toBe(true)
    const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
    const pid = child.pid as number
    await new Promise((r) => child.once('exit', r))
    expect(isProcessAlive(pid)).toBe(false)
  })
})
