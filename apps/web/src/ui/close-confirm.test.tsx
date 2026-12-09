import type { Attention } from '@nexo/contracts'
import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { activeAgentCount } from '../state/actions.ts'
import { mountApp } from '../test-app.tsx'
import { mkPane, mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 4; i++) await tick()
}

function withAgent(attention: Attention) {
  const tab = mkTab('t1', ['p1', 'p2'])
  tab.panes = [mkPane('p1'), mkPane('p2', { kind: 'agent', attention })]
  return snapshotOf([mkWorkspace('w1', [tab, mkTab('t2', ['q1'])], { name: 'Proyecto' })])
}

const dialog = (root: HTMLElement) => root.querySelector('.confirm-dialog')

describe('confirmar antes de cerrar con agentes en marcha', () => {
  it('cerrar un panel con un agente trabajando pregunta; «Cancelar» no cierra', async () => {
    const { model, client, container } = await mountApp(withAgent('working'))
    const closing = model.actions.closePane('p2' as never)
    await settle()
    const box = dialog(container)
    expect(box?.getAttribute('role')).toBe('dialog')
    expect(box?.textContent).toContain('Si lo cierras, se detiene')
    expect(document.activeElement?.textContent).toBe('Cancelar')
    fireEvent.click(document.activeElement as HTMLElement)
    await closing
    expect(client.callsOf('pane.close')).toHaveLength(0)
    expect(dialog(container)).toBeNull()
  })

  it('«Cerrar de todos modos» cierra la pestaña y cuenta los agentes', async () => {
    const { model, client, container, getByText } = await mountApp(withAgent('needs-input'))
    const closing = model.actions.closeTab('t1' as never)
    await settle()
    expect(dialog(container)?.textContent).toContain('esta pestaña: 1')
    fireEvent.click(getByText('Cerrar de todos modos'))
    await closing
    expect(client.callsOf('tab.close')[0]?.params).toEqual({ tabId: 't1' })
  })

  it('Esc responde que no; un agente en reposo o una terminal no preguntan', async () => {
    const { model, client, container } = await mountApp(withAgent('working'))
    const closing = model.actions.closeWorkspace('w1' as never)
    await settle()
    fireEvent.keyDown(dialog(container) as HTMLElement, { key: 'Escape' })
    await closing
    expect(client.callsOf('workspace.close')).toHaveLength(0)

    await model.actions.closeTab('t2' as never)
    expect(client.callsOf('tab.close')).toHaveLength(1)
    await model.actions.closePane('p1' as never)
    expect(client.callsOf('pane.close')).toHaveLength(1)
    expect(dialog(container)).toBeNull()
  })

  it('el atajo de cerrar panel también pregunta', async () => {
    const { client, container } = await mountApp(withAgent('working'))
    const tab = mkTab('t1', ['p1', 'p2'])
    client.emit(
      'layout.changed',
      {
        workspaceId: 'w1',
        tabId: 't1',
        layout: tab.layout,
        panes: [mkPane('p1'), mkPane('p2', { kind: 'agent', attention: 'working' })],
        focusedPaneId: 'p2',
      },
      9,
    )
    await settle()
    fireEvent.keyDown(document.body, { key: 'W', code: 'KeyW', altKey: true, shiftKey: true })
    await settle()
    expect(dialog(container)).not.toBeNull()
    expect(client.callsOf('pane.close')).toHaveLength(0)
  })

  it('adversarial: dos peticiones seguidas dejan una sola pregunta y la anterior responde que no', async () => {
    const { model, client, container, getByText } = await mountApp(withAgent('working'))
    const first = model.actions.closePane('p2' as never)
    await settle()
    const second = model.actions.closeTab('t1' as never)
    await settle()
    await first
    expect(container.querySelectorAll('.confirm-dialog')).toHaveLength(1)
    expect(client.callsOf('pane.close')).toHaveLength(0)
    fireEvent.click(getByText('Cerrar de todos modos'))
    await second
    expect(client.callsOf('tab.close')).toHaveLength(1)
  })

  it('activeAgentCount solo cuenta agentes trabajando o esperando', () => {
    const states: Attention[] = ['idle', 'working', 'needs-input', 'done', 'error']
    expect(
      activeAgentCount([
        ...states.map((attention) => ({ kind: 'agent', attention })),
        { kind: 'terminal', attention: 'working' },
        {},
      ]),
    ).toBe(2)
  })
})
