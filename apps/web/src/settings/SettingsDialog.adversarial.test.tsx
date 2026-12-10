import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { settle } from '../agent/test-helpers.ts'
import { dialogOf, mountSettings, openSettings, view } from './test-helpers.ts'

const HOSTILE = '/home/<img src=x onerror=alert(1)>/‮dlrow'

describe('ajustes en caliente (adversarial)', () => {
  it('una carpeta hostil se pinta como texto, nunca como marcado', async () => {
    const h = await mountSettings({
      settings: { defaultCwd: HOSTILE, systemDefaultCwd: HOSTILE, defaultCwdSource: 'user' },
    })
    await openSettings(h)
    const dialog = dialogOf(h)
    expect(dialog?.querySelector('img')).toBeNull()
    expect(dialog?.textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('el sistema nunca se nombra con un id crudo: tampoco al cambiar en vivo ni si es desconocido', async () => {
    const h = await mountSettings({ settings: { platform: 'darwin' } })
    await openSettings(h)
    const current = () =>
      dialogOf(h)?.querySelector('[data-testid="settings-current"]')?.textContent
    expect(current()).toContain('la de tu sistema (macOS)')
    h.client.emit('settings.changed', view({ platform: 'other' }))
    await settle(4)
    expect(current()).toContain('la de tu sistema')
    expect(current()).not.toMatch(/\(|other|darwin|win32|linux/)
  })

  it('un error del daemon al guardar se anuncia y no cambia nada', async () => {
    const h = await mountSettings()
    await openSettings(h)
    const field = dialogOf(h)?.querySelector<HTMLInputElement>(
      '.settings-input',
    ) as HTMLInputElement
    fireEvent.input(field, { target: { value: '/no/existe' } })
    fireEvent.submit(field.form as HTMLFormElement)
    await settle(8)
    const alert = dialogOf(h)?.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('la carpeta no existe')
    expect(h.settingsState.view.defaultCwd).toBe('/home/ana')
    expect(h.container.querySelector<HTMLInputElement>('.chip-cwd')?.placeholder).toBe(
      'Carpeta predeterminada: /home/ana',
    )
  })

  it('un campo vacío o solo con espacios no se manda', async () => {
    const h = await mountSettings()
    await openSettings(h)
    const field = dialogOf(h)?.querySelector<HTMLInputElement>(
      '.settings-input',
    ) as HTMLInputElement
    for (const value of ['', '   ']) {
      fireEvent.input(field, { target: { value } })
      fireEvent.submit(field.form as HTMLFormElement)
      await settle(2)
    }
    expect(h.client.callsOf('settings.configure')).toHaveLength(0)
  })

  it('una ráfaga de avisos deja el último y nunca muestra valores de credenciales', async () => {
    const h = await mountSettings()
    await openSettings(h)
    for (let i = 0; i < 50; i++) {
      h.client.emit(
        'settings.changed',
        view({
          defaultCwd: `/r/${i}`,
          credentials: { claudeOAuthToken: i % 2 === 0, anthropicApiKey: true },
        }),
      )
    }
    await settle(6)
    expect(dialogOf(h)?.querySelector('[data-testid="settings-current"]')?.textContent).toContain(
      '/r/49',
    )
    expect(dialogOf(h)?.textContent).not.toMatch(/sk-ant/)
  })

  it('si settings.get falla, el diálogo lo dice y el redactor sigue con el texto genérico', async () => {
    const h = await mountSettings({
      setup: (client) => {
        client.handlers.set('settings.get', () => {
          throw new Error('daemon antiguo')
        })
      },
    })
    await openSettings(h)
    await settle(8)
    expect(dialogOf(h)?.querySelector('[role="alert"]')?.textContent).toContain('daemon antiguo')
    expect(h.container.querySelector<HTMLInputElement>('.chip-cwd')?.placeholder).toBe(
      'Carpeta predeterminada',
    )
  })
})
