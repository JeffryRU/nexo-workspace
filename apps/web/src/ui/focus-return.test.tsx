import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { mkPane, mkTab, mkWorkspace, pid, snapshotOf, tid, xid } from '../test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))

/** Una pestaña con dos terminales (p1 enfocada, p2) y otra pestaña aparte. */
function twoPanes() {
  const tab = {
    ...mkTab('t1', ['p1', 'p2']),
    panes: [mkPane('p1', { terminalId: xid('x1') }), mkPane('p2', { terminalId: xid('x2') })],
  }
  return snapshotOf([mkWorkspace('w1', [tab, mkTab('t2', ['q1'])])])
}

describe('el foco no se pierde al cerrar ni al renombrar', () => {
  it('cerrar un panel que no tenía el foco (su botón desaparece) devuelve el foco al panel enfocado', async () => {
    const app = await mountApp(twoPanes())
    app.client.handlers.set('pane.close', () => ({}))
    const xterm = app.xterms.get(0)
    expect(xterm).toBeDefined()
    const before = xterm?.focused ?? 0
    ;(document.activeElement as HTMLElement | null)?.blur()
    await app.model.actions.closePane(pid('p2'))
    expect(xterm?.focused).toBeGreaterThan(before)
  })

  it('cerrar una pestaña con el foco en otro sitio no lo mueve', async () => {
    const app = await mountApp(twoPanes())
    app.client.handlers.set('tab.close', () => ({}))
    const outside = document.createElement('button')
    document.body.append(outside)
    outside.focus()
    const before = app.xterms.get(0)?.focused ?? 0
    await app.model.actions.closeTab(tid('t2'))
    expect(app.xterms.get(0)?.focused).toBe(before)
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })

  it('renombrar una pestaña con Intro o Esc devuelve el foco a la pestaña', async () => {
    const app = await mountApp(twoPanes())
    app.client.handlers.set('tab.rename', () => ({}))
    for (const key of ['Enter', 'Escape']) {
      const tab = app.getAllByRole('tab')[0] as HTMLElement
      tab.focus()
      fireEvent.keyDown(tab, { key: 'F2' })
      const input = app.container.querySelector<HTMLInputElement>('.inline-edit')
      expect(document.activeElement).toBe(input)
      fireEvent.keyDown(input as HTMLInputElement, { key })
      await tick()
      expect(document.activeElement).toBe(app.getAllByRole('tab')[0])
    }
  })

  it('renombrar un espacio con Intro devuelve el foco a su botón; salir con el ratón no lo mueve', async () => {
    const app = await mountApp(twoPanes())
    app.client.handlers.set('workspace.rename', () => ({}))
    const name = () => app.container.querySelector<HTMLButtonElement>('.ws-name') as HTMLElement
    name().focus()
    fireEvent.keyDown(name(), { key: 'F2' })
    const input = app.container.querySelector<HTMLInputElement>('.inline-edit') as HTMLInputElement
    input.value = 'otro nombre'
    fireEvent.keyDown(input, { key: 'Enter' })
    await tick()
    expect(document.activeElement).toBe(name())
    expect(app.client.callsOf('workspace.rename')).toHaveLength(1)

    fireEvent.keyDown(name(), { key: 'F2' })
    const again = app.container.querySelector<HTMLInputElement>('.inline-edit') as HTMLInputElement
    const elsewhere = document.createElement('button')
    document.body.append(elsewhere)
    elsewhere.focus()
    fireEvent.blur(again)
    await tick()
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })
})
