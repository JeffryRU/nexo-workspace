import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { settle } from '../agent/test-helpers.ts'
import { systemSourceText } from './SettingsDialog.tsx'
import { dialogOf, mountSettings, openSettings, view } from './test-helpers.ts'

const text = (el: Element | null | undefined) => el?.textContent ?? ''
const input = (h: Awaited<ReturnType<typeof mountSettings>>) =>
  dialogOf(h)?.querySelector<HTMLInputElement>('.settings-input') as HTMLInputElement
const button = (h: Awaited<ReturnType<typeof mountSettings>>, label: string) =>
  [...(dialogOf(h)?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find(
    (b) => text(b) === label,
  ) as HTMLButtonElement

describe('origen de la carpeta predeterminada', () => {
  it('nombra el sistema como lo conoce una persona, no por su id de Node', () => {
    expect(systemSourceText('linux')).toBe('la de tu sistema (Linux)')
    expect(systemSourceText('win32')).toBe('la de tu sistema (Windows)')
    expect(systemSourceText('darwin')).toBe('la de tu sistema (macOS)')
    expect(systemSourceText('other')).toBe('la de tu sistema')
  })

  it('en el diálogo, Windows sale como «Windows» y no como «win32»', async () => {
    const h = await mountSettings({
      settings: {
        platform: 'win32',
        defaultCwd: 'C:\\Users\\Ana',
        systemDefaultCwd: 'C:\\Users\\Ana',
      },
    })
    await openSettings(h)
    const current = text(dialogOf(h)?.querySelector('[data-testid="settings-current"]'))
    expect(current).toContain('la de tu sistema (Windows)')
    expect(current).not.toContain('win32')
  })
})

describe('ajustes en caliente', () => {
  it('el campo de carpeta del redactor muestra la carpeta predeterminada efectiva', async () => {
    const h = await mountSettings()
    await settle(4)
    const cwd = h.container.querySelector<HTMLInputElement>('.chip-cwd')
    expect(cwd?.placeholder).toBe('Carpeta predeterminada: /home/ana')
  })

  it('el aviso settings.changed (de otra ventana o de la CLI) actualiza el redactor en vivo', async () => {
    const h = await mountSettings()
    await settle(4)
    h.client.emit('settings.changed', view({ defaultCwd: '/srv/obra', defaultCwdSource: 'user' }))
    await settle(4)
    expect(h.container.querySelector<HTMLInputElement>('.chip-cwd')?.placeholder).toBe(
      'Carpeta predeterminada: /srv/obra',
    )
  })

  it('sin carpeta escrita, el agente se crea sin cwd: el daemon pone la predeterminada', async () => {
    const h = await mountSettings()
    await settle(4)
    h.client.handlers.set('agent.create', () => ({ session: h.state.session }))
    h.client.handlers.set('agent.send', () => ({ blockId: 'b-0', index: 0, turn: 1 }))
    const area = h.container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.input(area, { target: { value: 'hola' } })
    fireEvent.keyDown(area, { key: 'Enter' })
    await h.flush()
    const params = h.client.callsOf('agent.create')[0]?.params as Record<string, unknown>
    expect(params).toBeDefined()
    expect(params.cwd).toBeUndefined()
  })

  it('el botón de la barra abre el diálogo con la carpeta, su origen y las credenciales', async () => {
    const h = await mountSettings({
      settings: { credentials: { claudeOAuthToken: true, anthropicApiKey: false } },
    })
    await openSettings(h)
    const dialog = dialogOf(h)
    expect(dialog?.getAttribute('role')).toBe('dialog')
    expect(dialog?.getAttribute('aria-label')).toBe('Ajustes')
    expect(text(dialog?.querySelector('[data-testid="settings-current"]'))).toContain(
      'Ahora: /home/ana · la de tu sistema (Linux)',
    )
    expect(input(h).value).toBe('/home/ana')
    expect(text(dialog?.querySelector('[data-testid="settings-credentials"]'))).toContain(
      'Token OAuth de Claude: en memoria',
    )
    expect(button(h, 'Usar la del sistema').disabled).toBe(true)
    // Sin cambios no hay nada que guardar.
    expect(button(h, 'Guardar').disabled).toBe(true)
  })

  it('guarda una carpeta nueva con Intro, avisa y la usa el redactor', async () => {
    const h = await mountSettings()
    await openSettings(h)
    fireEvent.input(input(h), { target: { value: '  /home/ana/proyecto  ' } })
    fireEvent.submit(input(h).form as HTMLFormElement)
    await settle(8)
    expect(h.client.callsOf('settings.configure')[0]?.params).toEqual({
      defaultCwd: '/home/ana/proyecto',
    })
    expect(text(dialogOf(h)?.querySelector('[role="status"]'))).toContain('/home/ana/proyecto')
    expect(text(dialogOf(h)?.querySelector('[data-testid="settings-current"]'))).toContain(
      'elegida por ti',
    )
    expect(h.container.querySelector<HTMLInputElement>('.chip-cwd')?.placeholder).toBe(
      'Carpeta predeterminada: /home/ana/proyecto',
    )
  })

  it('«Usar la del sistema» manda null', async () => {
    const h = await mountSettings({
      settings: { defaultCwd: '/home/ana/proyecto', defaultCwdSource: 'user' },
    })
    await openSettings(h)
    button(h, 'Usar la del sistema').click()
    await settle(8)
    expect(h.client.callsOf('settings.configure')[0]?.params).toEqual({ defaultCwd: null })
    expect(input(h).value).toBe('/home/ana')
  })

  it('«Volver a detectar proveedores» vuelve a pedir agent.providers y lista el resultado', async () => {
    const h = await mountSettings()
    await openSettings(h)
    const before = h.client.callsOf('agent.providers').length
    button(h, 'Volver a detectar proveedores').click()
    await settle(8)
    expect(h.client.callsOf('agent.providers').length).toBe(before + 1)
    expect(text(dialogOf(h)?.querySelector('.settings-providers'))).toContain('disponible')
  })

  it('Esc cierra el diálogo', async () => {
    const h = await mountSettings()
    await openSettings(h)
    fireEvent.keyDown(dialogOf(h) as HTMLElement, { key: 'Escape' })
    await settle(2)
    expect(dialogOf(h)).toBeNull()
  })
})
