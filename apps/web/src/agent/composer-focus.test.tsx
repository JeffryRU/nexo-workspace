import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { FakeClient, mkPane, mkTab, mkWorkspace, pid, snapshotOf, xid } from '../test-helpers.ts'
import { FAKE_PROVIDER, mountAgent, settle } from './test-helpers.ts'

const composer = (root: ParentNode) => root.querySelector<HTMLTextAreaElement>('.composer-input')

/** Pestaña con una terminal (p1) y un agente (p2); el foco empieza en `focused`. */
async function mountMixed(focused: 'p1' | 'p2') {
  const client = new FakeClient()
  client.handlers.set('agent.providers', () => ({ providers: [FAKE_PROVIDER] }))
  const base = mkTab('t1', ['p1', 'p2'])
  const tab = {
    ...base,
    panes: [mkPane('p1', { terminalId: xid('x1') }), mkPane('p2', { kind: 'agent' as const })],
    focusedPaneId: pid(focused),
  }
  const app = await mountApp(snapshotOf([mkWorkspace('w1', [tab])]), client)
  await settle()
  app.frames.flush()
  await settle()
  const move = (to: 'p1' | 'p2', seq: number) => {
    client.emit(
      'layout.changed',
      { workspaceId: 'w1', tabId: 't1', layout: tab.layout, focusedPaneId: to, panes: tab.panes },
      seq,
    )
  }
  return { ...app, client, move }
}

describe('foco del redactor del agente', () => {
  it('un panel de agente que nace con el foco (pestaña nueva) lo pone en el redactor', async () => {
    const h = await mountAgent()
    const area = composer(h.container)
    expect(area).not.toBeNull()
    expect(document.activeElement).toBe(area)
  })

  it('pasar el foco al panel de agente (división o teclado) lleva el cursor al redactor', async () => {
    const h = await mountMixed('p1')
    const area = composer(h.container)
    expect(area).not.toBeNull()
    expect(document.activeElement).not.toBe(area)
    h.move('p2', 10)
    await settle()
    expect(document.activeElement).toBe(area)
  })

  it('un panel de agente sin el foco no se lo quita a otro', async () => {
    const h = await mountMixed('p1')
    expect(document.activeElement).not.toBe(composer(h.container))
  })

  it('si el foco ya está dentro del panel (un botón pulsado) no se mueve al redactor', async () => {
    const h = await mountMixed('p1')
    const inside = document.createElement('button')
    h.container.querySelector('[data-pane-id="p2"] .agent-panel')?.append(inside)
    inside.focus()
    h.move('p2', 10)
    await settle()
    expect(document.activeElement).toBe(inside)
  })

  it('perder y recuperar el foco vuelve a pedirlo; el redactor de una sesión rota no lo recibe', async () => {
    const h = await mountMixed('p2')
    const area = composer(h.container) as HTMLTextAreaElement
    expect(document.activeElement).toBe(area)
    area.blur()
    h.move('p1', 10)
    await settle()
    h.move('p2', 11)
    await settle()
    expect(document.activeElement).toBe(area)
    h.unmount()
    const broken = await mountAgent({ session: { status: 'error' } })
    expect(document.activeElement).not.toBe(composer(broken.container))
  })
})
