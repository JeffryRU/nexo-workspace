import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('estados vacíos: casos hostiles (#99)', () => {
  it('la bienvenida desaparece al llegar el primer espacio y vuelve al cerrarlo', async () => {
    const { container, client, model } = await mountApp(snapshotOf([]))
    expect(container.querySelector('.welcome')).not.toBeNull()
    model.store.applySnapshot(snapshotOf([mkWorkspace('w1', [mkTab('t1')])], 5))
    await tick()
    expect(container.querySelector('.welcome')).toBeNull()
    model.store.applySnapshot(snapshotOf([], 6))
    await tick()
    expect(container.querySelector('.welcome')).not.toBeNull()
    expect(client.callsOf('workspace.create')).toHaveLength(0)
  })

  it('sin conexión los botones de la bienvenida no lanzan ni llaman al daemon', async () => {
    const { getByText, client } = await mountApp(snapshotOf([]))
    client.setState('reconnecting')
    await tick()
    for (const name of ['Crear un espacio', 'Abrir un agente']) {
      fireEvent.click(getByText(name))
      await tick()
    }
    expect(client.callsOf('workspace.create')).toHaveLength(0)
  })

  it('pulsaciones repetidas sobre «Crear un espacio» no rompen la interfaz', async () => {
    const { getByText, client, container } = await mountApp(snapshotOf([]))
    client.handlers.set('workspace.create', () => ({ workspace: mkWorkspace('a', []) }))
    for (let i = 0; i < 25; i++) fireEvent.click(getByText('Crear un espacio'))
    await tick()
    expect(client.callsOf('workspace.create').length).toBeGreaterThan(0)
    expect(container.querySelector('main.stage')).not.toBeNull()
  })
})
