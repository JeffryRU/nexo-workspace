import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { closesLikeDaemon, mkPane, mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 4; i++) await tick()
}

/** Pestaña con un agente en reposo: `Supr` la cierra sin preguntar. */
const agentTab = (id: string, pane: string) =>
  mkTab(id, [pane], { panes: [mkPane(pane, { kind: 'agent' })] })

const scene = () =>
  snapshotOf([
    mkWorkspace('w1', [agentTab('t1', 'p1'), agentTab('t2', 'q1'), agentTab('t3', 'r1')], {
      name: 'Proyecto',
    }),
  ])

describe('Supr para cerrar (adversarial)', () => {
  it('mantener Supr pulsado (repetición) no cierra pestañas en cadena', async () => {
    const app = await mountApp(scene())
    closesLikeDaemon(app.client)
    const tab = app.getByRole('tab', { name: 'Pestaña t1' })
    for (let i = 0; i < 50; i++) fireEvent.keyDown(tab, { key: 'Delete', repeat: true })
    await settle()
    expect(app.client.callsOf('tab.close')).toHaveLength(0)
  })

  it('dos Supr seguidos antes de que responda el daemon piden un solo cierre', async () => {
    const app = await mountApp(scene())
    let release: () => void = () => {}
    app.client.handlers.set('tab.close', () => new Promise((ok) => (release = () => ok({}))))
    const tab = app.getByRole('tab', { name: 'Pestaña t1' })
    fireEvent.keyDown(tab, { key: 'Delete' })
    fireEvent.keyDown(tab, { key: 'Delete' })
    await settle()
    expect(app.client.callsOf('tab.close')).toHaveLength(1)
    release()
    await settle()
    // Ya respondió: otra pulsación vuelve a pedirlo (la pestaña sigue ahí porque el falso no avisó del cierre).
    fireEvent.keyDown(tab, { key: 'Delete' })
    await settle()
    expect(app.client.callsOf('tab.close')).toHaveLength(2)
  })

  it('si el daemon rechaza el cierre, la pestaña sigue con el foco y se avisa', async () => {
    const app = await mountApp(scene())
    app.client.handlers.set('tab.close', () => {
      throw Object.assign(new Error('no se pudo'), { code: 'INTERNAL' })
    })
    const tab = app.getByRole('tab', { name: 'Pestaña t1' })
    tab.focus()
    fireEvent.keyDown(tab, { key: 'Delete' })
    await settle()
    expect(document.activeElement).toBe(tab)
    const alerts = [...app.container.querySelectorAll('[role="alert"]')].map((el) => el.textContent)
    expect(alerts.join('\n')).toContain('no se pudo')
  })

  it('Supr dentro del campo de renombrar borra texto, no cierra la pestaña', async () => {
    const app = await mountApp(scene())
    closesLikeDaemon(app.client)
    const tab = app.getByRole('tab', { name: 'Pestaña t1' })
    fireEvent.keyDown(tab, { key: 'F2' })
    const input = app.getByRole('textbox', { name: 'Nombre de la pestaña' })
    fireEvent.keyDown(input, { key: 'Delete' })
    await settle()
    expect(app.client.callsOf('tab.close')).toHaveLength(0)
  })

  it('sin conexión con el daemon Supr no hace nada ni rompe', async () => {
    const app = await mountApp(scene())
    app.client.setState('closed')
    await settle()
    const tab = app.queryByRole('tab', { name: 'Pestaña t1' })
    if (tab !== null) fireEvent.keyDown(tab, { key: 'Delete' })
    await settle()
    expect(app.client.callsOf('tab.close')).toHaveLength(0)
    expect(await app.model.actions.closeTab('t1' as never)).toBe(false)
    expect(await app.model.actions.closeWorkspace('w1' as never)).toBe(false)
  })

  it('cerrar la última pestaña con Supr no deja el foco perdido en el documento', async () => {
    const app = await mountApp(snapshotOf([mkWorkspace('w1', [agentTab('t1', 'p1')])]))
    closesLikeDaemon(app.client)
    const tab = app.getByRole('tab', { name: 'Pestaña t1' })
    tab.focus()
    fireEvent.keyDown(tab, { key: 'Delete' })
    await settle()
    expect(app.queryAllByRole('tab')).toHaveLength(0)
    // Sin pestaña a la que volver, el foco no se queda en una pestaña desaparecida.
    expect(document.activeElement?.isConnected).toBe(true)
  })

  it.each([
    ['tab.close', true],
    ['tab.close', false],
    ['workspace.close', true],
    ['workspace.close', false],
  ] as const)(
    '%s: mientras responde el daemon solo el usuario (%s) puede llevarse el foco, no un panel que lo toma solo',
    async (method, byUser) => {
      const app = await mountApp(
        snapshotOf([
          mkWorkspace('w1', [agentTab('t1', 'p1'), agentTab('t2', 'q1')]),
          mkWorkspace('w2', [agentTab('t3', 'r1')]),
        ]),
      )
      closesLikeDaemon(app.client)
      const close = app.client.handlers.get(method)
      let release: () => void = () => {}
      app.client.handlers.set(method, (params) => {
        const result = close?.(params)
        return new Promise((ok) => (release = () => ok(result)))
      })
      const selector = method === 'tab.close' ? '#tab-t1' : '[data-workspace-id="w1"]'
      const trigger = app.container.querySelector(selector) as HTMLElement
      trigger.focus()
      fireEvent.keyDown(trigger, { key: 'Delete' })
      await settle()
      if (method === 'workspace.close') {
        fireEvent.click(app.getByText('Cerrar de todos modos'))
        await settle()
      }
      const elsewhere = document.createElement('textarea')
      document.body.append(elsewhere)
      if (byUser) fireEvent.pointerDown(elsewhere)
      elsewhere.focus()
      release()
      await settle()
      expect(app.client.callsOf(method)).toHaveLength(1)
      if (byUser) expect(document.activeElement).toBe(elsewhere)
      else if (method === 'tab.close') expect(document.activeElement?.id).toBe('tab-t2')
      else expect((document.activeElement as HTMLElement).dataset.workspaceId).toBe('w2')
      elsewhere.remove()
    },
  )

  it('Supr repetido con la pregunta abierta no la acepta ni abre otra', async () => {
    const app = await mountApp(scene())
    closesLikeDaemon(app.client)
    const name = app.container.querySelector('[data-workspace-id="w1"]') as HTMLElement
    for (let i = 0; i < 20; i++) fireEvent.keyDown(name, { key: 'Delete' })
    await settle()
    const box = app.container.querySelectorAll('.confirm-dialog')
    expect(box).toHaveLength(1)
    fireEvent.keyDown(box[0] as HTMLElement, { key: 'Delete' })
    await settle()
    expect(app.client.callsOf('workspace.close')).toHaveLength(0)
  })
})
