import type { AgentSessionId, Block, BlockDraft, ProviderEvent } from '@nexo/contracts'
import { AgentMirror, bootAgentHarness, type FakeStep } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { compactBlock, contentBytes, isOpenBlock } from './agent-budget.ts'
import type { AgentServiceConfig } from './agent-service.ts'

const base = { id: 'block-00000001', index: 3, turn: 2, seq: 7, createdAt: 5 } as const

const block = (draft: BlockDraft): Block => ({ ...draft, ...base }) as Block

const action = (over: Record<string, unknown> = {}): Block =>
  block({
    type: 'action',
    kind: 'exec',
    status: 'ok',
    tool: 'Bash',
    title: 'ls',
    ...over,
  } as BlockDraft)

describe('contentBytes', () => {
  it('cuenta los bytes UTF-8 de los campos que pueden crecer', () => {
    expect(contentBytes(block({ type: 'user', text: 'ñu' }))).toBe(3)
    expect(contentBytes(block({ type: 'text', text: '😀', complete: true }))).toBe(4)
    expect(contentBytes(block({ type: 'reasoning', text: 'abc', complete: false }))).toBe(3)
    expect(contentBytes(action())).toBe(0)
    expect(
      contentBytes(
        block({
          type: 'action',
          kind: 'edit',
          status: 'ok',
          tool: 'Edit',
          title: 'e',
          input: 'ab',
          output: 'é',
          diff: { path: '/a', patch: '+x' },
        }),
      ),
    ).toBe(2 + 2 + 2)
    expect(
      contentBytes(
        block({
          type: 'permission',
          tool: 'Bash',
          title: 't',
          detail: 'detalle',
          options: [{ id: 'a', label: 'a', kind: 'allow-once' }],
          state: 'pending',
        }),
      ),
    ).toBe(7)
    expect(contentBytes(block({ type: 'plan', entries: [], markdown: '# x' }))).toBe(3)
    expect(contentBytes(block({ type: 'plan', entries: [] }))).toBe(0)
    expect(
      contentBytes(block({ type: 'error', code: 'E', message: 'mensaje', fatal: false })),
    ).toBe(0)
    expect(contentBytes(block({ type: 'usage', stopReason: 'end-turn', usage: {} }))).toBe(0)
  })
})

describe('isOpenBlock', () => {
  it('abiertos: texto sin completar, acción en curso y solicitudes pendientes', () => {
    expect(isOpenBlock(block({ type: 'text', text: '', complete: false }))).toBe(true)
    expect(isOpenBlock(block({ type: 'text', text: '', complete: true }))).toBe(false)
    expect(isOpenBlock(action({ status: 'running' }))).toBe(true)
    expect(isOpenBlock(action({ status: 'pending' }))).toBe(true)
    expect(isOpenBlock(action({ status: 'error' }))).toBe(false)
    const options = [{ id: 'a', label: 'a', kind: 'allow-once' as const }]
    expect(
      isOpenBlock(block({ type: 'permission', tool: 'x', title: 't', options, state: 'pending' })),
    ).toBe(true)
    expect(
      isOpenBlock(
        block({ type: 'permission', tool: 'x', title: 't', options, state: 'cancelled' }),
      ),
    ).toBe(false)
    const questions = [{ id: 'q', question: '?', options: [], multiSelect: false, allowText: true }]
    expect(isOpenBlock(block({ type: 'question', questions, state: 'pending' }))).toBe(true)
    expect(isOpenBlock(block({ type: 'user', text: 'x' }))).toBe(false)
  })
})

describe('compactBlock', () => {
  it('recorta el texto de un bloque cerrado y lo marca truncated sin cambiar su identidad', () => {
    const original = block({ type: 'text', text: 'abcdefghij', complete: true })
    const out = compactBlock(original, 4)
    expect(out).toEqual({ ...original, text: 'abcd', truncated: true })
    const reasoning = block({ type: 'reasoning', text: 'x'.repeat(100), complete: true })
    expect(compactBlock(reasoning, 10)).toMatchObject({
      ...base,
      text: 'x'.repeat(10),
      truncated: true,
    })
  })

  it('no parte caracteres: un par sustituto o una secuencia de varios bytes queda entera o fuera', () => {
    const out = compactBlock(block({ type: 'text', text: 'a😀b', complete: true }), 3)
    expect(out).toMatchObject({ text: 'a', truncated: true })
    const accents = compactBlock(block({ type: 'text', text: 'ééé', complete: true }), 5)
    expect(accents).toMatchObject({ text: 'éé' })
  })

  it('reparte lo que conserva una acción entre entrada, salida y diff, y la entrada corta queda entera', () => {
    const exec = action({ input: 'ls -la', output: 'o'.repeat(10_000) })
    const out = compactBlock(exec, 1000)
    if (out.type !== 'action') throw new Error('esperaba una acción')
    expect(out.input).toBe('ls -la')
    expect(out.output).toBe('o'.repeat(994))
    expect(out.truncated).toBe(true)
    expect(contentBytes(out)).toBeLessThanOrEqual(1000)

    const edit = action({
      kind: 'edit',
      input: 'i'.repeat(5000),
      output: 'ok',
      diff: { path: '/a.ts', patch: 'p'.repeat(5000) },
    })
    const cut = compactBlock(edit, 1000)
    if (cut.type !== 'action') throw new Error('esperaba una acción')
    expect(cut.output).toBe('ok')
    expect(cut.input).toBe('i'.repeat(499))
    expect(cut.diff).toEqual({ path: '/a.ts', patch: 'p'.repeat(499) })
    expect(contentBytes(cut)).toBeLessThanOrEqual(1000)
  })

  it('deja igual (el mismo objeto) lo abierto, lo pequeño y los tipos sin marca de recorte', () => {
    const open = block({ type: 'text', text: 'x'.repeat(100), complete: false })
    expect(compactBlock(open, 10)).toBe(open)
    const running = action({ status: 'running', output: 'x'.repeat(100) })
    expect(compactBlock(running, 10)).toBe(running)
    const small = action({ output: 'abc' })
    expect(compactBlock(small, 10)).toBe(small)
    const user = block({ type: 'user', text: 'x'.repeat(100) })
    expect(compactBlock(user, 10)).toBe(user)
    const plan = block({ type: 'plan', entries: [], markdown: 'x'.repeat(100) })
    expect(compactBlock(plan, 10)).toBe(plan)
  })

  it('con conservar 0 vacía los campos pero mantiene la acción', () => {
    const out = compactBlock(action({ input: 'abc', output: 'def' }), 0)
    expect(out).toMatchObject({ input: '', output: '', truncated: true, title: 'ls' })
  })
})

// ---- En el servicio ----

const emit = (event: ProviderEvent, delayMs = 0): FakeStep => ({ type: 'emit', event, delayMs })

/** Una acción cerrada con `output` de `size` bytes (ASCII). */
function closedAction(ref: string, size: number, delayMs = 0): FakeStep[] {
  return [
    emit(
      {
        type: 'block-start',
        ref,
        block: {
          type: 'action',
          kind: 'exec',
          status: 'ok',
          tool: 'Bash',
          title: ref,
          input: `cat ${ref}`,
          output: ref.padEnd(size, '.'),
        },
      },
      delayMs,
    ),
    emit({ type: 'block-end', ref }, delayMs),
  ]
}

const CONFIG: AgentServiceConfig = {
  maxSessionBytes: 64 * 1024,
  compactKeepBytes: 512,
  keepRecentBlocks: 3,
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
  const turn = async (steps: FakeStep[]) => {
    t.provider.script = () => steps
    await t.service.send({ sessionId: session.id, text: 'hola' })
    t.settle(10_000)
  }
  const stats = () => t.service.stats(session.id)
  const view = () => t.service.list().sessions[0]
  return { ...t, session, mirror, doc, turn, stats, view }
}

const sum = (blocks: readonly Block[]) => blocks.reduce((n, b) => n + contentBytes(b), 0)

describe('AgentService: presupuesto de contenido por sesión', () => {
  it('lleva la cuenta exacta de altas, deltas y reemplazos sin compactar si no hace falta', async () => {
    const t = await boot({ maxSessionBytes: 10 * 1024 * 1024 })
    await t.turn([
      emit({ type: 'block-start', ref: 't', block: { type: 'text', text: '', complete: false } }),
      emit({ type: 'block-delta', ref: 't', field: 'text', text: 'año 😀 ' }),
      emit({ type: 'block-delta', ref: 't', field: 'text', text: 'más' }),
      emit({
        type: 'block-start',
        ref: 'a',
        block: { type: 'action', kind: 'exec', status: 'running', tool: 'Bash', title: 'ls' },
      }),
      emit({ type: 'block-delta', ref: 'a', field: 'output', text: 'línea\n' }),
      emit({
        type: 'block-update',
        ref: 'a',
        block: {
          type: 'action',
          kind: 'exec',
          status: 'running',
          tool: 'Bash',
          title: 'ls',
          input: '{"cmd":"ls"}',
          output: 'otra',
        },
      }),
      emit({ type: 'block-delta', ref: 'a', field: 'output', text: ' más' }),
      emit({ type: 'block-end', ref: 'a' }),
    ])
    const blocks = t.doc()
    expect(t.stats()?.contentBytes).toBe(sum(blocks))
    expect(t.stats()?.compactedBlocks).toBe(0)
    expect(t.view()?.compactedBelow).toBeUndefined()
  })

  it('al pasar del presupuesto compacta los bloques cerrados más viejos y deja intactos los recientes', async () => {
    const t = await boot()
    const steps = Array.from({ length: 10 }, (_, i) => closedAction(`a${i}`, 10 * 1024)).flat()
    await t.turn(steps)
    const blocks = t.doc()
    // usuario, 10 acciones y el uso del turno.
    expect(blocks.map((b) => b.index)).toEqual(blocks.map((_, i) => i))
    expect(t.stats()?.contentBytes).toBe(sum(blocks))
    expect(t.stats()?.contentBytes).toBeLessThanOrEqual(64 * 1024)
    const actions = blocks.filter((b) => b.type === 'action')
    const compacted = actions.filter((b) => b.truncated === true)
    expect(compacted.length).toBeGreaterThan(0)
    for (const b of compacted) {
      expect(contentBytes(b)).toBeLessThanOrEqual(512)
      expect(`a${b.index - 1}`.padEnd(10 * 1024, '.').startsWith(b.output ?? '')).toBe(true)
      expect(b.input).toBe(`cat a${b.index - 1}`)
    }
    // Los compactados son los más viejos: un prefijo de las acciones.
    expect(actions.slice(0, compacted.length)).toEqual(compacted)
    // Los tres últimos bloques (las dos últimas acciones y el uso) no se tocan.
    for (const b of blocks.slice(-3)) expect('truncated' in b && b.truncated === true).toBe(false)
    expect(t.view()?.compactedBelow).toBeGreaterThan(compacted.at(-1)?.index ?? 0)
    expect(t.mirror.blocks()).toEqual(blocks)
    expect(t.mirror.resyncs).toBe(0)
  })

  it('la ventana de recientes no se compacta aunque la cuenta siga por encima del presupuesto', async () => {
    const t = await boot()
    await t.turn([
      ...Array.from({ length: 4 }, (_, i) => closedAction(`a${i}`, 30 * 1024)).flat(),
      ...closedAction('grande', 100 * 1024),
    ])
    const blocks = t.doc()
    const flags = blocks.map((b) => 'truncated' in b && b.truncated === true)
    // usuario, a0..a2 compactadas; a3, la grande y el uso (los tres últimos) intactos.
    expect(flags).toEqual([false, true, true, true, false, false, false])
    expect(t.stats()?.contentBytes).toBeGreaterThan(64 * 1024)
    expect(t.view()?.compactedBelow).toBe(4)
  })

  it('anuncia la compactación: agent.block de cada bloque compactado y después agent.session con compactedBelow', async () => {
    const t = await boot()
    const from = t.bus.events.length
    await t.turn(Array.from({ length: 10 }, (_, i) => closedAction(`a${i}`, 10 * 1024)).flat())
    const events = t.bus.events.slice(from)
    const firstCompacted = events.findIndex(
      (e) => e.event === 'agent.block' && 'truncated' in e.data.block && e.data.block.truncated,
    )
    const announce = events.findIndex(
      (e) =>
        e.event === 'agent.session' &&
        'session' in e.data &&
        e.data.session.compactedBelow !== undefined,
    )
    expect(firstCompacted).toBeGreaterThan(-1)
    expect(announce).toBeGreaterThan(firstCompacted)
    const announced = events.flatMap((e) =>
      e.event === 'agent.session' && 'session' in e.data
        ? [e.data.session.compactedBelow ?? 0]
        : [],
    )
    expect([...announced].sort((a, b) => a - b)).toEqual(announced)
  })

  it('un bloque abierto no se toca; si el cursor ya lo pasó, se compacta al cerrarse', async () => {
    const t = await boot()
    const big = 'x'.repeat(20 * 1024)
    t.provider.script = () => [
      emit({
        type: 'block-start',
        ref: 'lento',
        block: { type: 'action', kind: 'exec', status: 'running', tool: 'Bash', title: 'make' },
      }),
      emit({ type: 'block-delta', ref: 'lento', field: 'output', text: big }),
      ...Array.from({ length: 8 }, (_, i) => closedAction(`a${i}`, 10 * 1024)).flat(),
      emit({ type: 'block-delta', ref: 'lento', field: 'output', text: 'fin' }, 1000),
      emit({ type: 'block-end', ref: 'lento' }, 1000),
    ]
    await t.service.send({ sessionId: t.session.id, text: 'hola' })
    t.clock.advance(500)
    const open = t.doc()[1]
    expect(open).toMatchObject({ type: 'action', status: 'running', output: big })
    expect(open?.type === 'action' && open.truncated).toBeFalsy()
    expect(t.view()?.compactedBelow).toBeGreaterThan(1)
    expect(t.stats()?.compactedBlocks).toBeGreaterThan(0)
    // El abierto sigue recibiendo deltas.
    t.clock.advance(1000)
    expect(t.doc()[1]).toMatchObject({ status: 'running', output: `${big}fin` })
    t.settle(10_000)
    const closed = t.doc()[1]
    expect(closed).toMatchObject({ type: 'action', status: 'ok', truncated: true })
    expect(contentBytes(closed as Block)).toBeLessThanOrEqual(512)
    expect(t.stats()?.contentBytes).toBe(sum(t.doc()))
    expect(t.mirror.blocks()).toEqual(t.doc())
  })

  it('texto y razonamiento también se compactan; usuario, permisos y planes no', async () => {
    const t = await boot({ maxSessionBytes: 32 * 1024, compactKeepBytes: 100, keepRecentBlocks: 1 })
    const long = 'palabra '.repeat(2000)
    await t.service.send({ sessionId: t.session.id, text: long })
    t.settle(10_000)
    await t.turn([
      emit({
        type: 'block-start',
        ref: 'r',
        block: { type: 'reasoning', text: long, complete: true },
      }),
      emit({ type: 'block-end', ref: 'r' }),
      emit({ type: 'block-start', ref: 'p', block: { type: 'plan', entries: [], markdown: long } }),
      emit({ type: 'block-end', ref: 'p' }),
      emit({ type: 'block-start', ref: 't', block: { type: 'text', text: long, complete: true } }),
      emit({ type: 'block-end', ref: 't' }),
      emit({ type: 'block-start', ref: 'u', block: { type: 'text', text: 'fin', complete: true } }),
      emit({ type: 'block-end', ref: 'u' }),
    ])
    const blocks = t.doc()
    const byType = (type: Block['type']) => blocks.filter((b) => b.type === type)
    expect(byType('user').map((b) => (b.type === 'user' ? b.text : ''))).toEqual([long, 'hola'])
    expect(byType('plan')[0]).toMatchObject({ markdown: long })
    expect(byType('reasoning')[0]).toMatchObject({ truncated: true })
    // El primer texto es el «Hola mundo» corto del primer turno.
    expect(byType('text')[0]).not.toHaveProperty('truncated')
    expect(byType('text')[1]).toMatchObject({ truncated: true, complete: true })
    expect(t.stats()?.contentBytes).toBe(sum(blocks))
  })

  it('la estimación de contexto para la renovación no baja por compactar', async () => {
    const steps = Array.from({ length: 10 }, (_, i) => closedAction(`a${i}`, 10 * 1024)).flat()
    const plain = await boot({ maxSessionBytes: 10 * 1024 * 1024 })
    await plain.turn(steps)
    const tight = await boot()
    await tight.turn(steps)
    expect(tight.stats()?.compactedBlocks).toBeGreaterThan(0)
    expect(tight.service.contextTokens(tight.session.id)).toBe(
      plain.service.contextTokens(plain.session.id),
    )
  })

  it('el presupuesto de la configuración no pasa del límite del contrato', async () => {
    const t = await boot({ maxSessionBytes: Number.MAX_SAFE_INTEGER })
    await t.turn(Array.from({ length: 4 }, (_, i) => closedAction(`a${i}`, 64 * 1024)).flat())
    expect(t.stats()?.compactedBlocks).toBe(0)
    expect(t.service.stats('agent-session-desconocida' as AgentSessionId)).toBeUndefined()
  })
})
