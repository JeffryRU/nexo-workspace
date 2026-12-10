import type { Block, ProviderEvent } from '@nexo/contracts'
import { AgentMirror, bootAgentHarness, type FakeStep } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { contentBytes } from './agent-budget.ts'
import type { AgentServiceConfig } from './agent-service.ts'

const emit = (event: ProviderEvent, delayMs = 1): FakeStep => ({ type: 'emit', event, delayMs })

const KEEP = 2 * 1024
const RECENT = 8
const BUDGET = 1024 * 1024
const CONFIG: AgentServiceConfig = {
  maxSessionBytes: BUDGET,
  compactKeepBytes: KEEP,
  keepRecentBlocks: RECENT,
}

/** Salida determinista de `bytes` bytes UTF-8 con caracteres de 1, 2, 3 y 4 bytes y secuencias ANSI. */
function output(seed: string, units: number): string {
  const piece = `${seed} é€😀\u001b[31m\n`
  return piece
    .repeat(Math.ceil(units / piece.length))
    .slice(0, units)
    .replace(/\uD83D$/, '')
}

/** Trocea `text` en deltas de ≤ 4000 unidades sin partir pares sustitutos. */
function chunks(text: string): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; ) {
    let end = Math.min(text.length, i + 4000)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--
    out.push(text.slice(i, end))
    i = end
  }
  return out
}

async function boot(config: AgentServiceConfig = CONFIG) {
  const t = await bootAgentHarness({ config })
  const { session } = await t.create()
  const mirror = new AgentMirror(t.bus, session.id)
  const doc = () => {
    const all: Block[] = []
    for (let from: number | null = 0; from !== null; ) {
      const page = t.service.snapshot({ sessionId: session.id, fromIndex: from })
      all.push(...page.blocks)
      from = page.nextIndex
    }
    return all
  }
  const stats = () => {
    const s = t.service.stats(session.id)
    if (s === undefined) throw new Error('sin sesión')
    return s
  }
  return { ...t, session, mirror, doc, stats }
}

const sum = (blocks: readonly Block[]) => blocks.reduce((n, b) => n + contentBytes(b), 0)

describe('AgentService (adversarial): presupuesto de contenido', () => {
  it('muchas salidas grandes: la cuenta no pasa del presupuesto, lo abierto y lo reciente no se tocan, el orden no cambia', async () => {
    const t = await boot()
    const originals = new Map<string, string>()
    const turns = 6
    const perTurn = 16
    t.provider.script = ({ index }) => {
      const steps: FakeStep[] = []
      // Una acción larga queda abierta todo el turno y recibe salida entre las demás.
      const slow = `t${index}-lento`
      originals.set(slow, '')
      steps.push(
        emit({
          type: 'block-start',
          ref: slow,
          block: { type: 'action', kind: 'exec', status: 'running', tool: 'Bash', title: slow },
        }),
      )
      for (let i = 0; i < perTurn; i++) {
        const ref = `t${index}-a${i}`
        const out = output(ref, 30_000 + ((i * 7919) % 60_000))
        originals.set(ref, out)
        steps.push(
          emit({
            type: 'block-start',
            ref,
            block: { type: 'action', kind: 'exec', status: 'running', tool: 'Bash', title: ref },
          }),
          ...chunks(out).map((text) => emit({ type: 'block-delta', ref, field: 'output', text })),
          emit({ type: 'block-end', ref }),
        )
        const extra = output(`${slow}-${i}`, 2000)
        originals.set(slow, `${originals.get(slow)}${extra}`)
        steps.push(emit({ type: 'block-delta', ref: slow, field: 'output', text: extra }))
      }
      steps.push(emit({ type: 'block-end', ref: slow }))
      return steps
    }

    let maxSeen = 0
    // Veces que se vio la acción larga abierta y, de ellas, con el cursor de la compactación ya por encima.
    let openSeen = 0
    let openPassed = 0
    for (let turn = 0; turn < turns; turn++) {
      // El bloque del usuario y, justo después, la acción larga del turno.
      const slowIndex = (t.service.list().sessions[0]?.blockCount ?? 0) + 1
      await t.service.send({ sessionId: t.session.id, text: `turno ${turn}` })
      for (
        let step = 0;
        step < 10_000 && t.service.list().sessions[0]?.status === 'working';
        step++
      ) {
        t.clock.advance(1)
        maxSeen = Math.max(maxSeen, t.stats().contentBytes)
        if (step % 50 === 0) {
          // A mitad de turno: la acción larga sigue abierta, completa e intacta.
          const page = t.service.snapshot({
            sessionId: t.session.id,
            fromIndex: slowIndex,
            limit: 1,
          })
          const slow = page.blocks[0]
          expect(slow?.type === 'action' && slow.title.endsWith('-lento')).toBe(true)
          if (slow?.type === 'action' && slow.status === 'running') {
            openSeen++
            if ((page.session.compactedBelow ?? 0) > slowIndex) openPassed++
            expect(slow.truncated).toBeUndefined()
            expect(originals.get(slow.title)?.startsWith(slow.output ?? '')).toBe(true)
          }
        }
      }
      t.settle(10_000)
      expect(t.stats().contentBytes).toBeLessThanOrEqual(BUDGET)
    }
    expect(maxSeen).toBeLessThanOrEqual(BUDGET)
    expect(openSeen).toBeGreaterThan(10)
    expect(openPassed).toBeGreaterThan(0)

    const blocks = t.doc()
    expect(blocks.map((b) => b.index)).toEqual(blocks.map((_, i) => i))
    expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length)
    for (let i = 1; i < blocks.length; i++) {
      expect((blocks[i] as Block).turn).toBeGreaterThanOrEqual((blocks[i - 1] as Block).turn)
    }
    // Cada acción sigue en su sitio: entera, o compactada a un prefijo de lo que fue.
    const actions = blocks.filter((b) => b.type === 'action')
    expect(actions).toHaveLength(turns * (perTurn + 1))
    let compacted = 0
    for (const b of actions) {
      const original = originals.get(b.title) ?? ''
      if (b.truncated === true) {
        compacted++
        expect(contentBytes(b)).toBeLessThanOrEqual(KEEP)
        expect(original.startsWith(b.output ?? '')).toBe(true)
      } else expect(b.output).toBe(original)
    }
    expect(compacted).toBeGreaterThan(turns * perTurn * 0.5)
    expect(t.stats().compactedBlocks).toBe(compacted)
    for (const b of blocks.slice(-RECENT)) {
      expect('truncated' in b && b.truncated === true).toBe(false)
    }
    // La cuenta incremental coincide con recontar el documento, y el cliente que aplica eventos llega a lo mismo.
    expect(t.stats().contentBytes).toBe(sum(blocks))
    expect(t.mirror.blocks()).toEqual(blocks)
    expect(t.mirror.resyncs).toBe(0)
    expect(t.service.list().sessions[0]?.compactedBelow).toBeGreaterThan(0)
  })

  it('un proveedor que deja abiertos muchos bloques grandes: no se tocan hasta cerrarse y luego se compactan', async () => {
    const t = await boot({
      maxSessionBytes: 1024 * 1024,
      compactKeepBytes: KEEP,
      keepRecentBlocks: 2,
    })
    const text = output('abierto', 100_000)
    t.provider.script = () => [
      ...Array.from({ length: 30 }, (_, i) => [
        emit({
          type: 'block-start',
          ref: `r${i}`,
          block: { type: 'text', text: '', complete: false },
        }),
        ...chunks(text).map((piece) =>
          emit({ type: 'block-delta', ref: `r${i}`, field: 'text', text: piece }),
        ),
      ]).flat(),
      { type: 'hang' },
    ]
    await t.service.send({ sessionId: t.session.id, text: 'abre' })
    t.clock.advance(100_000)
    // Todo está abierto: la cuenta pasa del presupuesto, pero nada se recorta.
    const open = t.doc().filter((b) => b.type === 'text')
    expect(open).toHaveLength(30)
    for (const b of open) expect(b).toMatchObject({ text, complete: false })
    expect(t.stats().contentBytes).toBeGreaterThan(1024 * 1024)
    expect(t.stats().compactedBlocks).toBe(0)
    // Al interrumpir, el turno termina, lo abierto se cierra y la compactación lo alcanza.
    await t.service.interrupt({ sessionId: t.session.id })
    t.settle(10_000)
    const blocks = t.doc()
    expect(t.stats().contentBytes).toBeLessThanOrEqual(1024 * 1024)
    expect(t.stats().contentBytes).toBe(sum(blocks))
    expect(blocks.map((b) => b.index)).toEqual(blocks.map((_, i) => i))
    for (const b of blocks.filter((x) => x.type === 'text')) {
      expect(b.complete).toBe(true)
      expect(text.startsWith(b.text)).toBe(true)
    }
    expect(t.mirror.blocks()).toEqual(blocks)
  })

  it('miles de bloques pequeños por encima del presupuesto: no se compactan ni inundan de agent.session', async () => {
    const t = await boot({
      maxSessionBytes: 64 * 1024,
      compactKeepBytes: KEEP,
      keepRecentBlocks: 4,
    })
    const steps: FakeStep[] = Array.from({ length: 3000 }, (_, i) => [
      emit(
        {
          type: 'block-start',
          ref: `b${i}`,
          block: { type: 'text', text: output(`b${i}`, 100), complete: true },
        },
        0,
      ),
      emit({ type: 'block-end', ref: `b${i}` }, 0),
    ]).flat()
    t.provider.script = () => steps
    const before = t.bus.events.filter((e) => e.event === 'agent.session').length
    await t.service.send({ sessionId: t.session.id, text: 'muchos' })
    t.settle(10_000)
    const sessions = t.bus.events.filter((e) => e.event === 'agent.session').length - before
    expect(t.stats().contentBytes).toBeGreaterThan(64 * 1024)
    expect(t.stats().compactedBlocks).toBe(0)
    expect(sessions).toBeLessThan(10)
    expect(t.stats().contentBytes).toBe(sum(t.doc()))
  })

  it('agent.snapshot paginado mientras se compacta: índices estables y cada página válida', async () => {
    const t = await boot({
      maxSessionBytes: 256 * 1024,
      compactKeepBytes: 256,
      keepRecentBlocks: 2,
    })
    t.provider.script = () =>
      Array.from({ length: 40 }, (_, i) => [
        emit({
          type: 'block-start',
          ref: `a${i}`,
          block: {
            type: 'action',
            kind: 'exec',
            status: 'ok',
            tool: 'Bash',
            title: `a${i}`,
            output: output(`a${i}`, 20_000),
          },
        }),
        emit({ type: 'block-end', ref: `a${i}` }),
      ]).flat()
    await t.service.send({ sessionId: t.session.id, text: 'x' })
    const seen = new Map<string, number>()
    for (let step = 0; step < 200 && t.service.list().sessions[0]?.status === 'working'; step++) {
      t.clock.advance(1)
      if (step % 4 !== 0) continue
      for (let from: number | null = 0; from !== null; ) {
        const page = t.service.snapshot({ sessionId: t.session.id, fromIndex: from, limit: 7 })
        for (const b of page.blocks) {
          const known = seen.get(b.id)
          if (known !== undefined) expect(b.index).toBe(known)
          seen.set(b.id, b.index)
        }
        from = page.nextIndex
      }
    }
    t.settle(10_000)
    expect(t.stats().compactedBlocks).toBeGreaterThan(20)
    expect(t.mirror.blocks()).toEqual(t.doc())
  })
})
