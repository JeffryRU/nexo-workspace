import { fireEvent } from '@solidjs/testing-library'
import { afterEach, describe, expect, it } from 'vitest'
import { settle } from '../agent/test-helpers.ts'
import { es } from '../i18n/es.ts'
import {
  button,
  clearTauri,
  dialog,
  fakeTauri,
  mountUpdate,
  status,
  toggle,
} from './test-helpers.ts'

afterEach(clearTauri)

describe('aviso de actualización', () => {
  it('sin versión nueva no enseña nada', async () => {
    const h = await mountUpdate(status({ available: false, latest: '1.0.0' }))
    expect(toggle(h.container)).toBeNull()
    expect(h.client.callsOf('update.check')).toEqual([{ method: 'update.check', params: {} }])
  })

  it('desactivado no enseña nada aunque haya versión', async () => {
    const h = await mountUpdate(status({ enabled: false }))
    expect(toggle(h.container)).toBeNull()
  })

  it('con versión nueva enseña «Actualización disponible vX.Y.Z» y el diálogo con las notas', async () => {
    const h = await mountUpdate(status())
    const t = toggle(h.container)
    expect(t?.textContent?.trim()).toBe('Actualización disponible v1.2.0')
    expect(t?.getAttribute('aria-haspopup')).toBe('dialog')
    fireEvent.click(t as HTMLElement)
    await settle(2)
    const d = dialog(h.container)
    expect(d?.getAttribute('role')).toBe('dialog')
    expect(d?.getAttribute('aria-label')).toBe(es.update.title)
    expect(d?.querySelector('.update-notes')?.textContent).toBe('## Novedades\n- Se actualiza sola')
    expect(d?.textContent).toContain('Tienes la v1.0.0; la nueva es la v1.2.0.')
  })

  it('en el navegador solo informa y enlaza la release', async () => {
    const h = await mountUpdate(status())
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    expect(button(h.container, es.update.update)).toBeUndefined()
    expect(dialog(h.container)?.textContent).toContain(es.update.browser)
    const link = button(h.container, es.update.openRelease) as HTMLAnchorElement
    expect(link.href).toBe('https://github.com/JeffryRU/nexo-workspace/releases/tag/v1.2.0')
    expect(link.rel).toContain('noopener')
  })

  it('en el escritorio, una instalación manual (deb/MSI) solo enlaza', async () => {
    fakeTauri()
    const h = await mountUpdate(status({ install: 'deb', apply: 'manual' }))
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    expect(button(h.container, es.update.update)).toBeUndefined()
    expect(dialog(h.container)?.textContent).toContain(es.update.manual)
  })

  it('en el escritorio: confirmar avisa del cierre, aplica y relanza', async () => {
    const invoked = fakeTauri()
    const h = await mountUpdate(status())
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.update) as HTMLElement)
    await settle(2)
    expect(dialog(h.container)?.querySelector('.update-warning')?.textContent).toBe(
      es.update.warning,
    )
    expect(h.client.callsOf('update.apply')).toHaveLength(0)
    fireEvent.click(button(h.container, es.update.confirm) as HTMLElement)
    await settle(6)
    expect(h.client.callsOf('update.apply')).toHaveLength(1)
    expect(invoked).toEqual(['relaunch_after_update'])
    expect(dialog(h.container)?.textContent).toContain(es.update.restarting)
  })

  it('cancelar la confirmación vuelve atrás sin aplicar; Esc en la confirmación también', async () => {
    fakeTauri()
    const h = await mountUpdate(status({ install: 'nsis', apply: 'installer' }))
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.update) as HTMLElement)
    await settle(2)
    expect(dialog(h.container)?.textContent).toContain(es.update.warningInstaller)
    fireEvent.click(button(h.container, es.update.cancel) as HTMLElement)
    await settle(2)
    expect(button(h.container, es.update.update)).toBeDefined()
    fireEvent.click(button(h.container, es.update.update) as HTMLElement)
    await settle(2)
    fireEvent.keyDown(dialog(h.container) as HTMLElement, { key: 'Escape' })
    await settle(2)
    expect(dialog(h.container)).not.toBeNull()
    expect(button(h.container, es.update.update)).toBeDefined()
    fireEvent.keyDown(dialog(h.container) as HTMLElement, { key: 'Escape' })
    await settle(2)
    expect(dialog(h.container)).toBeNull()
    expect(h.client.callsOf('update.apply')).toHaveLength(0)
  })

  it('muestra el progreso de la descarga como barra accesible', async () => {
    fakeTauri()
    let finish: (v: unknown) => void = () => {}
    const h = await mountUpdate(status(), () => new Promise((r) => (finish = r)))
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.update) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.confirm) as HTMLElement)
    await settle(2)
    h.client.emit('update.progress', {
      phase: 'downloading',
      receivedBytes: 512 * 1024,
      totalBytes: 2 * 1024 * 1024,
    })
    await settle(2)
    const bar = dialog(h.container)?.querySelector('[role="progressbar"]')
    expect(bar?.getAttribute('aria-valuenow')).toBe('25')
    expect(bar?.getAttribute('aria-valuetext')).toBe('0,5 MB de 2,0 MB')
    expect(dialog(h.container)?.querySelector('[role="status"]')?.textContent).toBe(
      es.update.phases.downloading,
    )
    finish({ ready: 'relaunch', version: '1.2.0' })
    await settle(6)
  })

  it('un fallo de apply se ve como alerta y se puede reintentar', async () => {
    const invoked = fakeTauri()
    const h = await mountUpdate(status(), () => {
      throw new Error('la suma SHA-256 no coincide')
    })
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.update) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.confirm) as HTMLElement)
    await settle(6)
    expect(dialog(h.container)?.querySelector('[role="alert"]')?.textContent).toBe(
      'No se pudo actualizar: la suma SHA-256 no coincide',
    )
    expect(invoked).toEqual([])
    expect(button(h.container, es.update.update)).toBeDefined()
  })

  it('el evento update.available hace aparecer el aviso sin volver a preguntar', async () => {
    const h = await mountUpdate(status({ available: false, latest: '1.0.0' }))
    expect(toggle(h.container)).toBeNull()
    h.client.emit('update.available', status({ latest: '1.3.0' }))
    await settle(4)
    expect(toggle(h.container)?.textContent?.trim()).toBe('Actualización disponible v1.3.0')
    expect(h.client.callsOf('update.check')).toHaveLength(1)
  })

  it('una actualización ya descargada ofrece reiniciar directamente', async () => {
    const invoked = fakeTauri()
    const h = await mountUpdate(status({ phase: 'ready', ready: 'relaunch' }))
    expect(toggle(h.container)?.textContent?.trim()).toBe(es.update.readyShort)
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.restart) as HTMLElement)
    await settle(4)
    expect(invoked).toEqual(['relaunch_after_update'])
    expect(h.client.callsOf('update.apply')).toHaveLength(0)
  })
})
