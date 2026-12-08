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

declare global {
  var __pwnedUpdate: unknown
}

afterEach(clearTauri)

describe('aviso de actualización: datos hostiles y fallos', () => {
  it('las notas con HTML se muestran como texto y no se ejecutan', async () => {
    globalThis.__pwnedUpdate = undefined
    const hostile =
      '<img src=x onerror="globalThis.__pwnedUpdate=1"><script>globalThis.__pwnedUpdate=2</script>'
    const h = await mountUpdate(status({ notes: hostile }))
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(4)
    const notes = dialog(h.container)?.querySelector('.update-notes')
    expect(notes?.textContent).toBe(hostile)
    expect(notes?.querySelector('img, script')).toBeNull()
    expect(globalThis.__pwnedUpdate).toBeUndefined()
  })

  it('una respuesta vacía o rara del daemon no enseña nada ni rompe la barra', async () => {
    for (const odd of [{}, null, { enabled: 'sí', available: 'sí' }]) {
      const h = await mountUpdate(() => odd as never)
      expect(toggle(h.container)).toBeNull()
      expect(h.container.querySelector('.statusbar')).not.toBeNull()
      h.unmount()
    }
  })

  it('si el daemon no responde a update.check, la barra sigue en pie', async () => {
    const h = await mountUpdate(() => {
      throw new Error('método desconocido')
    })
    expect(toggle(h.container)).toBeNull()
    expect(h.container.querySelector('.statusbar')).not.toBeNull()
  })

  it('un relanzamiento rechazado por Tauri (cadena) se ve como alerta', async () => {
    const invoked = fakeTauri(async () => {
      throw 'no hay ninguna actualización lista para aplicar'
    })
    const h = await mountUpdate(status())
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.update) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.confirm) as HTMLElement)
    await settle(8)
    expect(invoked).toEqual(['relaunch_after_update'])
    expect(dialog(h.container)?.querySelector('[role="alert"]')?.textContent).toBe(
      'No se pudo actualizar: no hay ninguna actualización lista para aplicar',
    )
  })

  it('un __TAURI__ falso sin invoke cuenta como navegador', async () => {
    ;(window as { __TAURI__?: unknown }).__TAURI__ = { core: { invoke: 'no' } }
    const h = await mountUpdate(status())
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    expect(button(h.container, es.update.update)).toBeUndefined()
    expect(dialog(h.container)?.textContent).toContain(es.update.browser)
  })

  it('el motivo de un error previo se enseña como alerta de texto', async () => {
    const h = await mountUpdate(status({ phase: 'error', reason: '<b>sin red</b>' }))
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    const alert = dialog(h.container)?.querySelector('[role="alert"]')
    expect(alert?.textContent).toBe('No se pudo actualizar: <b>sin red</b>')
    expect(alert?.querySelector('b')).toBeNull()
  })

  it('progreso absurdo (total 0, recibido mayor que el total) se acota', async () => {
    fakeTauri()
    const h = await mountUpdate(status(), () => new Promise(() => {}))
    fireEvent.click(toggle(h.container) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.update) as HTMLElement)
    await settle(2)
    fireEvent.click(button(h.container, es.update.confirm) as HTMLElement)
    await settle(2)
    const bar = () => dialog(h.container)?.querySelector<HTMLElement>('[role="progressbar"]')
    h.client.emit('update.progress', { phase: 'downloading', receivedBytes: 10, totalBytes: 0 })
    await settle(2)
    expect(bar()?.hasAttribute('aria-valuenow')).toBe(false)
    h.client.emit('update.progress', { phase: 'downloading', receivedBytes: 99, totalBytes: 10 })
    await settle(2)
    expect(bar()?.getAttribute('aria-valuenow')).toBe('100')
    expect(bar()?.querySelector<HTMLElement>('.update-bar-fill')?.style.width).toBe('100%')
  })
})
