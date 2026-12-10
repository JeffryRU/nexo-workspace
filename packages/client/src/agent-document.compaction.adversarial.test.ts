import type { Block } from '@nexo/contracts'
import { describe, expect, it } from 'vitest'
import { AgentDocument, type AgentDocumentEvent } from './agent-document.ts'
import { fakeClient, SID, session, textBlock } from './test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))

/** Seis bloques cerrados: cuatro del turno 1 y dos del turno 2 (un resync relee desde el 4). */
const full = () =>
  [0, 1, 2, 3, 4, 5].map((n) =>
    textBlock(n, `texto largo ${n}`, { complete: true, turn: n < 4 ? 1 : 2 }),
  )
const compact = (blocks: Block[], below: number) =>
  blocks.map((b) =>
    b.index < below && b.type === 'text' ? { ...b, text: 'tex', truncated: true } : b,
  )

/** Un daemon falso cuyo documento y `compactedBelow` cambia la prueba. */
function daemon() {
  const state: { blocks: Block[]; compactedBelow: number | undefined } = {
    blocks: full(),
    compactedBelow: undefined,
  }
  const f = fakeClient((from) => ({
    blocks: state.blocks.filter((b) => b.index >= from),
    nextIndex: null,
    session: session(
      state.compactedBelow === undefined ? {} : { compactedBelow: state.compactedBelow },
    ),
  }))
  return { ...f, state }
}

describe('AgentDocument (adversarial): compactación del daemon', () => {
  it('un agent.session en vivo que llega tras el resync y antes de la página no tapa la relectura', async () => {
    const d = daemon()
    const doc = await AgentDocument.open(d.client, SID)
    d.state.blocks = compact(d.state.blocks, 4)
    d.state.compactedBelow = 4
    d.calls.length = 0
    d.emit('resync', { reason: 'reconnect' })
    // Tras reconectar, el primer evento ya trae el cursor nuevo, pero los agent.block se perdieron.
    d.emit('agent.session', { session: session({ compactedBelow: 4 }) })
    await doc.settled()
    expect(d.calls).toEqual([4, 0])
    expect(doc.blocks()).toEqual(d.state.blocks)
  })

  it('si la relectura falla, el siguiente resync vuelve a pedir desde el cursor conocido', async () => {
    const d = daemon()
    const doc = await AgentDocument.open(d.client, SID)
    const events: AgentDocumentEvent[] = []
    doc.subscribe((e) => events.push(e))
    d.state.blocks = compact(d.state.blocks, 4)
    d.state.compactedBelow = 4
    d.calls.length = 0
    d.emit('resync', { reason: 'reconnect' })
    // La página desde el 4 ya salió; falla la que relee desde el 0.
    d.fail(new Error('red caída'))
    await doc.settled()
    expect(events.some((e) => e.type === 'error')).toBe(true)
    expect(doc.blocks()[0]).toMatchObject({ text: 'texto largo 0' })
    // Un agent.session en vivo no da por buenos los bloques que siguen completos.
    d.emit('agent.session', { session: session({ compactedBelow: 4 }) })
    d.emit('resync', { reason: 'reconnect' })
    await doc.settled()
    expect(d.calls).toEqual([4, 0, 4, 0])
    expect(doc.blocks()).toEqual(d.state.blocks)
  })

  it('un daemon que anuncia un cursor sin cambiar nada solo cuesta una relectura', async () => {
    const d = daemon()
    const doc = await AgentDocument.open(d.client, SID)
    d.state.compactedBelow = 6
    d.calls.length = 0
    for (let i = 0; i < 5; i++) {
      d.emit('resync', { reason: 'backpressure' })
      await doc.settled()
    }
    expect(d.calls).toEqual([4, 0, 4, 4, 4, 4])
    expect(doc.blocks()).toEqual(d.state.blocks)
  })

  it('con el cursor en el 0 o ausente nunca se relee de más, y un resync durante otro se encadena', async () => {
    const d = daemon()
    const doc = await AgentDocument.open(d.client, SID)
    d.state.compactedBelow = 0
    d.calls.length = 0
    d.emit('resync', {})
    d.emit('resync', {})
    await tick()
    await doc.settled()
    expect(d.calls.every((from) => from === 4)).toBe(true)
  })
})
