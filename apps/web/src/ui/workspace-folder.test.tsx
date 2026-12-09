import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => {
  for (let i = 0; i < 4; i++) await tick()
}

class Rejection extends Error {
  readonly code = 'INVALID_PARAMS'
}

describe('carpeta de los espacios en la barra lateral', () => {
  it('«+» crea el espacio con la carpeta escrita', async () => {
    const { getByLabelText, client, container } = await mountApp(snapshotOf([]))
    client.handlers.set('workspace.create', () => ({ workspace: mkWorkspace('nuevo') }))
    fireEvent.click(getByLabelText('Nuevo espacio'))
    const input = getByLabelText('Carpeta del espacio nuevo (opcional)', {
      selector: 'input',
    }) as HTMLInputElement
    expect(document.activeElement).toBe(input)
    input.value = '  /home/ana/proyecto  '
    fireEvent.submit(input.form as HTMLFormElement)
    await settle()
    expect(client.callsOf('workspace.create')[0]?.params).toEqual({
      name: 'Espacio 1',
      cwd: '/home/ana/proyecto',
    })
    expect(container.querySelector('.ws-create')).toBeNull()
  })

  it('un fallo del daemon se muestra junto al campo, sin cerrarlo ni perder lo escrito', async () => {
    const { getByLabelText, client, container } = await mountApp(snapshotOf([]))
    client.handlers.set('workspace.create', () => {
      throw new Rejection('la carpeta no existe o no es un directorio')
    })
    fireEvent.click(getByLabelText('Nuevo espacio'))
    const input = getByLabelText('Carpeta del espacio nuevo (opcional)', {
      selector: 'input',
    }) as HTMLInputElement
    input.value = '/no/existe'
    fireEvent.submit(input.form as HTMLFormElement)
    await settle()
    const alert = container.querySelector('.ws-create [role="alert"]')
    expect(alert?.textContent).toBe('la carpeta no existe o no es un directorio')
    expect(input.value).toBe('/no/existe')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(input.getAttribute('aria-describedby')).toContain(alert?.id ?? '-')
    expect(client.callsOf('tab.create')).toHaveLength(0)
    // Sin aviso lejano: el error está en el campo.
    expect(container.querySelector('.toast')).toBeNull()
  })

  it('Esc cancela la creación sin llamar al daemon', async () => {
    const { getByLabelText, client, container } = await mountApp(snapshotOf([]))
    fireEvent.click(getByLabelText('Nuevo espacio'))
    const input = getByLabelText('Carpeta del espacio nuevo (opcional)', { selector: 'input' })
    fireEvent.keyDown(input, { key: 'Escape' })
    await tick()
    expect(container.querySelector('.ws-create')).toBeNull()
    expect(client.callsOf('workspace.create')).toHaveLength(0)
  })

  it('la carpeta de un espacio se ve, se cambia y se quita', async () => {
    const { getByLabelText, client, container } = await mountApp(
      snapshotOf([mkWorkspace('w1', [mkTab('t1', ['p1'])], { name: 'Proyecto', cwd: '/srv/a' })]),
    )
    const folder = container.querySelector('.ws-folder') as HTMLButtonElement
    expect(folder.textContent).toContain('/srv/a')
    fireEvent.click(folder)
    const input = getByLabelText('Cambiar la carpeta del espacio: Proyecto', {
      selector: 'input',
    }) as HTMLInputElement
    expect(input.value).toBe('/srv/a')
    input.value = '/srv/b'
    fireEvent.submit(input.form as HTMLFormElement)
    await settle()
    expect(client.callsOf('workspace.setCwd')[0]?.params).toEqual({
      workspaceId: 'w1',
      cwd: '/srv/b',
    })
    expect(container.querySelector('.sidebar .folder-field')).toBeNull()

    fireEvent.click(container.querySelector('.ws-folder') as HTMLButtonElement)
    fireEvent.click(
      [...container.querySelectorAll('.sidebar .folder-field button')].find(
        (b) => b.textContent === 'Quitar carpeta',
      ) as HTMLButtonElement,
    )
    await settle()
    expect(client.callsOf('workspace.setCwd')[1]?.params).toEqual({ workspaceId: 'w1', cwd: null })
  })

  it('sin carpeta propia dice que usa la predeterminada y no ofrece quitarla', async () => {
    const { container } = await mountApp(
      snapshotOf([mkWorkspace('w1', [mkTab('t1', ['p1'])], { name: 'Proyecto' })]),
    )
    const folder = container.querySelector('.ws-folder') as HTMLButtonElement
    expect(folder.textContent).toContain('Carpeta predeterminada')
    fireEvent.click(folder)
    const labels = [...container.querySelectorAll('.sidebar .folder-field button')].map(
      (b) => b.textContent,
    )
    expect(labels).toEqual(['Guardar', 'Cancelar'])
  })

  it('adversarial: dos envíos seguidos solo llaman una vez y un error enorme no rompe el campo', async () => {
    const { getByLabelText, client, container } = await mountApp(snapshotOf([]))
    let release: () => void = () => {}
    client.handlers.set(
      'workspace.create',
      () =>
        new Promise((_, reject) => {
          release = () => reject(new Rejection('x'.repeat(50_000)))
        }),
    )
    fireEvent.click(getByLabelText('Nuevo espacio'))
    const input = getByLabelText('Carpeta del espacio nuevo (opcional)', {
      selector: 'input',
    }) as HTMLInputElement
    input.value = '/a'
    fireEvent.submit(input.form as HTMLFormElement)
    fireEvent.submit(input.form as HTMLFormElement)
    await tick()
    expect(client.callsOf('workspace.create')).toHaveLength(1)
    expect(input.disabled).toBe(true)
    release()
    await settle()
    expect(input.disabled).toBe(false)
    expect(container.querySelector('.ws-create [role="alert"]')?.textContent?.length).toBe(50_000)
  })
})
