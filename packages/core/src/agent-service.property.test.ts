import { type Block, type ProviderEvent, utf8ByteLength } from '@nexo/contracts'
import { AgentMirror, arbBody, bootAgentHarness, type FakeStep } from '@nexo/testkit'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { contentBytes, isOpenBlock } from './agent-budget.ts'

type Harness = Awaited<ReturnType<typeof bootAgentHarness>>

const emit = (event: ProviderEvent, delayMs = 0): FakeStep => ({ type: 'emit', event, delayMs })

/** El documento completo, página a página (puede haber menos bloques por página que `limit`). */
function document(
  t: Harness,
  sessionId: Parameters<Harness['service']['snapshot']>[0]['sessionId'],
) {
  const blocks: Block[] = []
  for (let from: number | null = 0; from !== null; ) {
    const page = t.service.snapshot({ sessionId, fromIndex: from, limit: 7 })
    blocks.push(...page.blocks)
    from = page.nextIndex
  }
  return blocks
}

/** Parte `text` en `cuts` trozos sin dividir caracteres. */
function partition(text: string, cuts: readonly number[]): string[] {
  const chars = Array.from(text)
  const points = [...new Set(cuts.map((c) => c % (chars.length + 1)))].sort((a, b) => a - b)
  const out: string[] = []
  let last = 0
  for (const p of [...points, chars.length]) {
    const piece = chars.slice(last, p).join('')
    if (piece.length > 0) out.push(piece)
    last = p
  }
  return out
}

async function runText(parts: readonly string[], batchMs: number, gaps: readonly number[]) {
  const t = await bootAgentHarness({ config: { batchMs } })
  t.provider.script = () => [
    emit({ type: 'block-start', ref: 't', block: { type: 'text', text: '', complete: false } }),
    ...parts.map((text, i) =>
      emit(
        { type: 'block-delta', ref: 't', field: 'text', text },
        gaps[i % Math.max(1, gaps.length)] ?? 0,
      ),
    ),
    emit({ type: 'block-end', ref: 't' }),
  ]
  const { session } = await t.create()
  const mirror = new AgentMirror(t.bus, session.id)
  await t.service.send({ sessionId: session.id, text: 'x' })
  t.settle(10_000)
  const blocks = document(t, session.id)
  return { blocks, mirror: mirror.blocks(), resyncs: mirror.resyncs, t }
}

describe('AgentService (propiedades): deltas', () => {
  it('el documento final es el mismo con cualquier partición de los deltas', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbBody(1),
        fc.array(fc.nat(500), { maxLength: 12 }),
        fc.array(fc.nat(500), { maxLength: 12 }),
        fc.constantFrom(1, 8, 50, 400),
        fc.array(fc.nat(30), { maxLength: 6 }),
        async (text, cutsA, cutsB, batchMs, gaps) => {
          const a = await runText(partition(text, cutsA), batchMs, gaps)
          const b = await runText(partition(text, cutsB), 1, [])
          const final = (blocks: Block[]) => {
            const block = blocks.find((x) => x.type === 'text')
            return block?.type === 'text' ? block.text : undefined
          }
          expect(final(a.blocks)).toBe(text)
          expect(final(b.blocks)).toBe(text)
          expect(a.blocks.map((x) => x.type)).toEqual(b.blocks.map((x) => x.type))
          expect(a.mirror).toEqual(a.blocks)
          expect(a.resyncs).toBe(0)
        },
      ),
      { numRuns: 60 },
    )
  })

  it('con deltas que superan el tope de bloque, cualquier partición da el mismo recorte', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.nat(2000), { maxLength: 10 }),
        fc.constantFrom(4, 64),
        async (cuts, batchMs) => {
          const text = 'añ😀'.repeat(60_000)
          // Un delta del proveedor no pasa de 32 KiB: se trocea cada pieza en bloques de 3000 caracteres.
          const parts = partition(
            text,
            cuts.map((c) => c * 100),
          ).flatMap((piece) => {
            const chars = Array.from(piece)
            const out: string[] = []
            for (let i = 0; i < chars.length; i += 3000) out.push(chars.slice(i, i + 3000).join(''))
            return out
          })
          const a = await runText(parts.length === 0 ? [text] : parts, batchMs, [])
          const block = a.blocks.find((x) => x.type === 'text')
          expect(block).toMatchObject({ truncated: true })
          const body = block?.type === 'text' ? block.text : ''
          expect(text.startsWith(body)).toBe(true)
          expect(utf8ByteLength(body)).toBeLessThanOrEqual(128 * 1024)
          expect(utf8ByteLength(body)).toBeGreaterThan(128 * 1024 - 4)
          expect(a.mirror).toEqual(a.blocks)
        },
      ),
      { numRuns: 15 },
    )
  })
})

// Operaciones de un turno arbitrario: válidas, inválidas y de todo tipo.
type Op =
  | { k: 'start'; ref: number; kind: 'text' | 'reasoning' | 'action' }
  | { k: 'delta'; ref: number; field: 'text' | 'output'; text: string }
  | { k: 'update'; ref: number; text: string }
  | { k: 'end'; ref: number }
  | { k: 'permission'; id: number }
  | { k: 'question'; id: number }
  | { k: 'cancel'; id: number }
  | { k: 'error' }
  | { k: 'usage' }
  | { k: 'junk' }

const arbOp: fc.Arbitrary<Op> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      k: fc.constant('start' as const),
      ref: fc.nat(4),
      kind: fc.constantFrom('text', 'reasoning', 'action' as const),
    }),
  },
  {
    weight: 8,
    arbitrary: fc.record({
      k: fc.constant('delta' as const),
      ref: fc.nat(4),
      field: fc.constantFrom('text', 'output' as const),
      text: arbBody(1),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ k: fc.constant('update' as const), ref: fc.nat(4), text: arbBody() }),
  },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('end' as const), ref: fc.nat(4) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('permission' as const), id: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('question' as const), id: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('cancel' as const), id: fc.nat(3) }) },
  { weight: 1, arbitrary: fc.constant({ k: 'error' as const }) },
  { weight: 1, arbitrary: fc.constant({ k: 'usage' as const }) },
  { weight: 1, arbitrary: fc.constant({ k: 'junk' as const }) },
)

function toStep(op: Op): FakeStep {
  switch (op.k) {
    case 'start':
      return emit({
        type: 'block-start',
        ref: `r${op.ref}`,
        block:
          op.kind === 'action'
            ? { type: 'action', kind: 'exec', status: 'running', tool: 'Bash', title: 'x' }
            : { type: op.kind, text: '', complete: false },
      })
    case 'delta':
      return emit({ type: 'block-delta', ref: `r${op.ref}`, field: op.field, text: op.text })
    case 'update':
      return emit({
        type: 'block-update',
        ref: `r${op.ref}`,
        block: { type: 'text', text: op.text, complete: false },
      })
    case 'end':
      return emit({ type: 'block-end', ref: `r${op.ref}` })
    case 'permission':
      return {
        type: 'raw',
        value: {
          type: 'permission-request',
          requestId: `p${op.id}`,
          tool: 'x',
          title: 't',
          options: [{ id: 'a', label: 'a', kind: 'allow-once' }],
        } satisfies ProviderEvent,
      }
    case 'question':
      return {
        type: 'raw',
        value: {
          type: 'question-request',
          requestId: `q${op.id}`,
          questions: [{ id: 'x', question: '?', options: [], multiSelect: false, allowText: true }],
        } satisfies ProviderEvent,
      }
    case 'cancel':
      return emit({ type: 'request-cancelled', requestId: `p${op.id}` })
    case 'error':
      return emit({
        type: 'error',
        error: { code: 'E', message: 'm', fatal: false },
      })
    case 'usage':
      return emit({ type: 'usage', usage: { inputTokens: 1 } })
    case 'junk':
      return { type: 'raw', value: { basura: true } }
  }
}

describe('AgentService (propiedades): documento de turnos arbitrarios', () => {
  it('index sin huecos ni repetidos, ids únicos, y el cliente reproduce el snapshot', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(arbOp, { maxLength: 25 }), { minLength: 1, maxLength: 3 }),
        fc.constantFrom(1, 16, 200),
        fc.array(fc.nat(40), { maxLength: 8 }),
        async (turns, batchMs, advances) => {
          const t = await bootAgentHarness({
            config: { batchMs, maxConsecutiveInvalid: 10_000, maxMessageBytes: 16 * 1024 },
          })
          let n = 0
          t.provider.script = () => (turns[n++ % turns.length] ?? []).map(toStep)
          const { session } = await t.create()
          const mirror = new AgentMirror(t.bus, session.id)
          for (let i = 0; i < turns.length; i++) {
            await t.service.send({ sessionId: session.id, text: `turno ${i}` })
            for (const ms of advances) {
              t.clock.advance(ms)
              if (ms % 3 === 0) t.service.snapshot({ sessionId: session.id, limit: 3 })
            }
            t.settle(10_000)
            expect(t.service.list().sessions[0]?.status).not.toBe('working')
            if (t.service.list().sessions[0]?.status === 'needs-input') {
              await t.service.interrupt({ sessionId: session.id })
            }
          }
          const blocks = document(t, session.id)
          expect(blocks.map((b) => b.index)).toEqual(blocks.map((_, i) => i))
          expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length)
          for (let i = 1; i < blocks.length; i++) {
            expect((blocks[i] as Block).turn).toBeGreaterThanOrEqual((blocks[i - 1] as Block).turn)
          }
          expect(mirror.blocks()).toEqual(blocks)
          expect(mirror.resyncs).toBe(0)
          expect(t.service.list().sessions[0]?.blockCount).toBe(blocks.length)
        },
      ),
      { numRuns: 80 },
    )
  })
})

describe('AgentService (propiedades): presupuesto de contenido diminuto', () => {
  it('con compactación, el cliente reproduce el snapshot, la cuenta es exacta y lo cerrado bajo el cursor está compactado', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(arbOp, { maxLength: 25 }), { minLength: 1, maxLength: 4 }),
        fc.constantFrom(1, 16),
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 4 }),
        async (turns, batchMs, maxSessionBytes, keep, keepRecentBlocks) => {
          const t = await bootAgentHarness({
            config: {
              batchMs,
              maxConsecutiveInvalid: 10_000,
              maxSessionBytes,
              compactKeepBytes: keep,
              keepRecentBlocks,
            },
          })
          let n = 0
          t.provider.script = () => (turns[n++ % turns.length] ?? []).map(toStep)
          const { session } = await t.create()
          const mirror = new AgentMirror(t.bus, session.id)
          let cursor = 0
          for (let i = 0; i < turns.length; i++) {
            await t.service.send({ sessionId: session.id, text: `turno ${i}` })
            t.settle(10_000)
            if (t.service.list().sessions[0]?.status === 'needs-input') {
              await t.service.interrupt({ sessionId: session.id })
            }
            const below = t.service.list().sessions[0]?.compactedBelow ?? 0
            expect(below).toBeGreaterThanOrEqual(cursor)
            cursor = below
          }
          const blocks = document(t, session.id)
          expect(blocks.map((b) => b.index)).toEqual(blocks.map((_, i) => i))
          expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length)
          expect(t.service.stats(session.id)?.contentBytes).toBe(
            blocks.reduce((sum, b) => sum + contentBytes(b), 0),
          )
          for (const b of blocks.slice(0, cursor)) {
            if (isOpenBlock(b)) continue
            if (b.type === 'text' || b.type === 'reasoning' || b.type === 'action') {
              expect(contentBytes(b)).toBeLessThanOrEqual(Math.max(keep, 0))
            }
          }
          expect(mirror.blocks()).toEqual(blocks)
          expect(mirror.resyncs).toBe(0)
        },
      ),
      { numRuns: 80 },
    )
  })
})

describe('AgentService (propiedades): tamaño acumulado de los deltas de una acción', () => {
  const token = fc.constantFrom('a', '"', '\\', '\u001b', '\n', 'ñ', '€', '😀')
  // Tramos repetidos de longitud uniforme: con `fc.array` a secas casi todos los deltas serían cortos y la acción
  // nunca llegaría al límite.
  const delta = fc
    .array(fc.tuple(token, fc.integer({ min: 1, max: 300 })), { minLength: 1, maxLength: 4 })
    .map((runs) => runs.map(([t, n]) => t.repeat(n)).join(''))

  it('recorta la acción justo cuando su JSON dejaría de caber, igual que serializándola en cada delta', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(delta, { minLength: 1, maxLength: 30, size: 'max' }),
        async (deltas) => {
          // 16 KiB de mensaje dejan 8 KiB por bloque: los deltas rondan ese borde.
          const t = await bootAgentHarness({ config: { maxMessageBytes: 16 * 1024, batchMs: 1 } })
          const limit = 8 * 1024
          t.provider.script = () => [
            emit({
              type: 'block-start',
              ref: 'c',
              block: { type: 'action', kind: 'exec', status: 'running', tool: 'Bash', title: 'ls' },
            }),
            ...deltas.map((text) =>
              emit({ type: 'block-delta', ref: 'c', field: 'output', text }, 5),
            ),
          ]
          const { session } = await t.create()
          const mirror = new AgentMirror(t.bus, session.id)
          // Tras cada evento (el espejo ya lo aplicó), ningún bloque que vea un cliente pasa del límite.
          let largest = 0
          t.bus.subscribe(() => {
            for (const b of mirror.blocks()) {
              largest = Math.max(largest, utf8ByteLength(JSON.stringify(b)))
            }
          })
          await t.service.send({ sessionId: session.id, text: 'x' })
          t.settle()
          expect(largest).toBeLessThanOrEqual(limit)
          const blocks = document(t, session.id)
          const action = blocks[1]
          if (action?.type !== 'action') throw new Error('esperaba la acción')
          const all = deltas.join('')
          // Lo más grande que la acción llegó a ser sin recortar: en curso, con toda la salida.
          const whole = { ...action, status: 'running', output: all, seq: deltas.length }
          if (utf8ByteLength(JSON.stringify(whole)) <= limit) {
            expect(action.output).toBe(all)
            expect(action.truncated).toBeUndefined()
          } else {
            expect(action.truncated).toBe(true)
            expect(all.startsWith(action.output ?? '')).toBe(true)
          }
          expect(utf8ByteLength(JSON.stringify(action))).toBeLessThanOrEqual(limit)
          expect(mirror.blocks()).toEqual(blocks)
          expect(mirror.resyncs).toBe(0)
        },
      ),
      { numRuns: 150 },
    )
  })
})
