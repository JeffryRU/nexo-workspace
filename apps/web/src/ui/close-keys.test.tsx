import type { Attention } from '@nexo/contracts'
import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { closesLikeDaemon, mkPane, mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 4; i++) await tick()
}

function scene(attention: Attention = 'idle') {
  const busy = mkTab('t1', ['p1'])
  busy.panes = [mkPane('p1', { kind: 'agent', attention })]
  return snapshotOf([
    mkWorkspace('w1', [busy, mkTab('t2', ['q1']), mkTab('t3', ['r1'])], { name: 'Proyecto' }),
    mkWorkspace('w2', [mkTab('t4', ['s1'])], { name: 'Otro' }),
  ])
}

async function mount(attention: Attention = 'idle') {
  const app = await mountApp(scene(attention))
  closesLikeDaemon(app.client)
  return app
}

type App = Awaited<ReturnType<typeof mount>>
/** Acepta la pregunta que hace `Supr` antes de cerrar terminales. */
async function accept(app: App) {
  fireEvent.click(app.getByText('Cerrar de todos modos'))
  await settle()
}

const tabNamed = (app: Awaited<ReturnType<typeof mount>>, name: string) =>
  app.getByRole('tab', { name }) as HTMLElement
const workspaceNamed = (app: Awaited<ReturnType<typeof mount>>, name: string) =>
  app.container.querySelector<HTMLElement>(`.ws-name[title][data-workspace-id="${name}"]`)

describe('Supr cierra la pestaña o el espacio enfocado', () => {
  it('una pestaña con terminales y un espacio preguntan antes; cancelar no cierra y devuelve el foco', async () => {
    const app = await mount()
    const targets = [
      [() => tabNamed(app, 'Pestaña t2'), 'Terminales abiertas en esta pestaña: 1'],
      [
        () => workspaceNamed(app, 'w1') as HTMLElement,
        'Se cierra «Proyecto» con sus pestañas (3) y se detienen sus terminales (2)',
      ],
    ] as const
    for (const [target, message] of targets) {
      target().focus()
      fireEvent.keyDown(target(), { key: 'Delete' })
      await settle()
      expect(app.container.querySelector('.confirm-dialog')?.textContent).toContain(message)
      fireEvent.click(app.getByText('Cancelar'))
      await settle()
      expect(document.activeElement).toBe(target())
    }
    expect(app.client.callsOf('tab.close')).toHaveLength(0)
    expect(app.client.callsOf('workspace.close')).toHaveLength(0)
  })

  it('el botón «×» sigue sin preguntar por las terminales', async () => {
    const app = await mount()
    fireEvent.click(app.container.querySelectorAll('.tab-close')[1] as HTMLElement)
    await settle()
    expect(app.client.callsOf('tab.close').map((c) => c.params)).toEqual([{ tabId: 't2' }])
  })

  it('Supr sobre una pestaña la cierra y el foco pasa a la pestaña que queda elegida', async () => {
    const app = await mount()
    const tab = tabNamed(app, 'Pestaña t1')
    tab.focus()
    fireEvent.keyDown(tab, { key: 'Delete' })
    await settle()
    expect(app.client.callsOf('tab.close').map((c) => c.params)).toEqual([{ tabId: 't1' }])
    expect(app.queryByRole('tab', { name: 'Pestaña t1' })).toBeNull()
    const selected = tabNamed(app, 'Pestaña t2')
    expect(selected.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(selected)
    // Se pueden cerrar varias seguidas sin volver a buscar la pestaña.
    fireEvent.keyDown(selected, { key: 'Delete' })
    await settle()
    await accept(app)
    expect(document.activeElement).toBe(tabNamed(app, 'Pestaña t3'))
  })

  it('con un agente en marcha pregunta antes; Esc no cierra y el foco vuelve a la pestaña', async () => {
    const app = await mount('working')
    const tab = tabNamed(app, 'Pestaña t1')
    tab.focus()
    fireEvent.keyDown(tab, { key: 'Delete' })
    await settle()
    const box = app.container.querySelector('.confirm-dialog') as HTMLElement
    expect(box?.textContent).toContain('esta pestaña: 1')
    fireEvent.keyDown(box, { key: 'Escape' })
    await settle()
    expect(app.client.callsOf('tab.close')).toHaveLength(0)
    expect(document.activeElement).toBe(tabNamed(app, 'Pestaña t1'))

    fireEvent.keyDown(tabNamed(app, 'Pestaña t1'), { key: 'Delete' })
    await settle()
    fireEvent.click(app.getByText('Cerrar de todos modos'))
    await settle()
    expect(app.client.callsOf('tab.close')).toHaveLength(1)
    expect(document.activeElement).toBe(tabNamed(app, 'Pestaña t2'))
  })

  it('con modificadores no cierra (Mayús+Supr, Ctrl+Supr, Alt+Supr)', async () => {
    const app = await mount()
    const tab = tabNamed(app, 'Pestaña t1')
    for (const mod of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey'])
      fireEvent.keyDown(tab, { key: 'Delete', [mod]: true })
    await settle()
    expect(app.client.callsOf('tab.close')).toHaveLength(0)
  })

  it('Supr sobre el nombre de un espacio lo cierra; el foco pasa al que queda y, sin ninguno, a «Nuevo espacio»', async () => {
    const app = await mount()
    const first = workspaceNamed(app, 'w1') as HTMLElement
    first.focus()
    fireEvent.keyDown(first, { key: 'Delete' })
    await settle()
    await accept(app)
    expect(app.client.callsOf('workspace.close').map((c) => c.params)).toEqual([
      { workspaceId: 'w1' },
    ])
    const other = workspaceNamed(app, 'w2') as HTMLElement
    expect(document.activeElement).toBe(other)
    fireEvent.keyDown(other, { key: 'Delete' })
    await settle()
    await accept(app)
    expect(document.activeElement).toBe(app.getByRole('button', { name: 'Nuevo espacio' }))
  })

  it('un espacio con agentes en marcha pregunta antes de cerrarse con Supr', async () => {
    const app = await mount('needs-input')
    const first = workspaceNamed(app, 'w1') as HTMLElement
    first.focus()
    fireEvent.keyDown(first, { key: 'Delete' })
    await settle()
    expect(app.container.querySelector('.confirm-dialog')?.textContent).toContain('este espacio: 1')
    expect(app.client.callsOf('workspace.close')).toHaveLength(0)
  })

  it('las pestañas y los espacios anuncian sus teclas y la «×» de la pestaña enseña Supr', async () => {
    const app = await mount()
    expect(tabNamed(app, 'Pestaña t1').getAttribute('aria-keyshortcuts')).toBe('F2 Delete')
    expect(workspaceNamed(app, 'w1')?.getAttribute('aria-keyshortcuts')).toBe('F2 Delete')
    expect(app.container.querySelector('.tab-close')?.getAttribute('title')).toBe(
      'Cerrar pestaña (Supr)',
    )
  })
})
