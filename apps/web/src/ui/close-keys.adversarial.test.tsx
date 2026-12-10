import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { closesLikeDaemon, mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 4; i++) await tick()
}

const scene = () =>
  snapshotOf([
    mkWorkspace('w1', [mkTab('t1', ['p1']), mkTab('t2', ['q1']), mkTab('t3', ['r1'])], {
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
    expect(app.container.querySelector('[role="alert"]')?.textContent).toContain('no se pudo')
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
    const app = await mountApp(snapshotOf([mkWorkspace('w1', [mkTab('t1', ['p1'])])]))
    closesLikeDaemon(app.client)
    const tab = app.getByRole('tab', { name: 'Pestaña t1' })
    tab.focus()
    fireEvent.keyDown(tab, { key: 'Delete' })
    await settle()
    expect(app.queryAllByRole('tab')).toHaveLength(0)
    // Sin pestaña a la que volver, el foco no se queda en una pestaña desaparecida.
    expect(document.activeElement?.isConnected).toBe(true)
  })
})
