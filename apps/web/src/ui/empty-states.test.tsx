import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { mkPane, mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))
const q = <T extends Element>(root: ParentNode, sel: string) => root.querySelector<T>(sel)
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

describe('primer arranque (#99)', () => {
  it('sin espacios muestra la bienvenida centrada, con icono, acciones y atajos', async () => {
    const { container } = await mountApp(snapshotOf([]))
    const welcome = q(container, 'main.stage .welcome')
    expect(welcome).not.toBeNull()
    expect(q(welcome as Element, '.empty-icon svg.icon')).not.toBeNull()
    expect(text(q(welcome as Element, '.empty-title'))).toBe('Bienvenido a Nexo Workspace')
    const buttons = [...(welcome as Element).querySelectorAll('button')].map((b) => text(b))
    expect(buttons).toEqual(['Crear un espacio', 'Abrir un agente', 'Ver todos los atajos'])
    // Los atajos que se enseñan salen del mapa de teclas, no de un texto fijo.
    const keys = [...(welcome as Element).querySelectorAll('kbd')].map((k) => text(k))
    expect(keys).toEqual(['Alt+Shift+T', 'Alt+Shift+A', 'Alt+Shift+D'])
  })

  it('«Crear un espacio» crea espacio y pestaña', async () => {
    const { getByText, client } = await mountApp(snapshotOf([]))
    client.handlers.set('workspace.create', () => ({ workspace: mkWorkspace('a', []) }))
    fireEvent.click(getByText('Crear un espacio'))
    await tick()
    expect(client.callsOf('workspace.create')).toHaveLength(1)
    expect(client.callsOf('tab.create')).toHaveLength(1)
  })

  it('«Abrir un agente» crea el espacio y una pestaña con un panel de agente, sin dejar la terminal', async () => {
    const { getByText, client } = await mountApp(snapshotOf([]))
    const initial = mkPane('p1')
    client.handlers.set('workspace.create', () => ({ workspace: mkWorkspace('a', []) }))
    client.handlers.set('tab.create', () => ({ tab: { ...mkTab('t1', ['p1']), panes: [initial] } }))
    client.handlers.set('pane.split', () => ({ pane: mkPane('p2', { kind: 'agent' }) }))
    fireEvent.click(getByText('Abrir un agente'))
    await tick()
    await tick()
    expect(client.callsOf('workspace.create')).toHaveLength(1)
    expect(client.callsOf('pane.split')[0]?.params).toMatchObject({
      paneId: 'p1',
      kind: 'agent',
    })
    expect(client.callsOf('pane.close')[0]?.params).toEqual({ paneId: 'p1' })
  })

  it('«Ver todos los atajos» abre la ayuda', async () => {
    const { getByText, findByRole } = await mountApp(snapshotOf([]))
    fireEvent.click(getByText('Ver todos los atajos'))
    expect((await findByRole('dialog', { name: 'Atajos de teclado' })).textContent).toContain(
      'Alt+Shift+T',
    )
  })

  it('la barra de estado trae un botón de ayuda con el atajo en su título', async () => {
    const { container, findByRole } = await mountApp(snapshotOf([]))
    const help = q<HTMLButtonElement>(container, '.statusbar .help-toggle')
    expect(help?.getAttribute('aria-label')).toBe('Ayuda')
    expect(help?.title).toBe('Atajos de teclado (Ctrl+Shift+P)')
    fireEvent.click(help as HTMLElement)
    expect(await findByRole('dialog', { name: 'Atajos de teclado' })).not.toBeNull()
  })

  it('los botones «+» de la barra de pestañas y el atajo de la bienvenida también crean el primer espacio', async () => {
    const { getByLabelText, client } = await mountApp(snapshotOf([]))
    client.handlers.set('workspace.create', () => ({ workspace: mkWorkspace('a', []) }))
    client.handlers.set('tab.create', () => ({ tab: mkTab('t1', ['p1']) }))
    fireEvent.click(getByLabelText('Nueva pestaña'))
    await tick()
    expect(client.callsOf('workspace.create')).toHaveLength(1)
    expect(client.callsOf('tab.create')).toHaveLength(1)
    fireEvent.keyDown(document.body, { key: 'T', code: 'KeyT', altKey: true, shiftKey: true })
    await tick()
    expect(client.callsOf('workspace.create').length).toBeGreaterThanOrEqual(2)
  })

  it('«Nueva pestaña de agente» sin espacios crea el espacio y el agente', async () => {
    const { getByLabelText, client } = await mountApp(snapshotOf([]))
    client.handlers.set('workspace.create', () => ({ workspace: mkWorkspace('a', []) }))
    client.handlers.set('tab.create', () => ({ tab: mkTab('t1', ['p1']) }))
    client.handlers.set('pane.split', () => ({ pane: mkPane('p2', { kind: 'agent' }) }))
    fireEvent.click(getByLabelText('Nueva pestaña de agente'))
    await tick()
    await tick()
    expect(client.callsOf('workspace.create')).toHaveLength(1)
    expect(client.callsOf('pane.split')).toHaveLength(1)
  })

  it('con espacios no se enseña la bienvenida', async () => {
    const { container } = await mountApp(snapshotOf([mkWorkspace('w1', [mkTab('t1')])]))
    expect(q(container, '.welcome')).toBeNull()
  })

  it('un espacio sin pestañas ofrece abrir una terminal o un agente', async () => {
    const { container, client, getByText } = await mountApp(
      snapshotOf([mkWorkspace('w1', [], { name: 'vacío' })]),
    )
    const empty = q(container, 'main.stage .stage-empty')
    expect(text(q(empty as Element, '.empty-title'))).toBe('Este espacio no tiene pestañas.')
    expect(q(empty as Element, '[role="status"]')).not.toBeNull()
    expect(q(container, '.welcome')).toBeNull()
    client.handlers.set('tab.create', () => ({ tab: mkTab('t9', ['p9']) }))
    fireEvent.click(getByText('Nueva terminal'))
    await tick()
    expect(client.callsOf('tab.create')).toHaveLength(1)
  })

  it('la lista de espacios vacía lo explica sin repetir el botón de crear', async () => {
    const { container } = await mountApp(snapshotOf([]))
    const side = q(container, '.sidebar-empty')
    expect(text(side)).toContain('Aún no hay espacios.')
    expect(side?.querySelector('button')).toBeNull()
  })
})
