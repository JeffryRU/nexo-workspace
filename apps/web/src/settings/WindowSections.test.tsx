import { fireEvent, screen } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { settle } from '../agent/test-helpers.ts'
import { mountWindow } from '../window/test-helpers.ts'
import type { Rasterize } from './rasterize.ts'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const OTHER = 'data:image/png;base64,AAAA'

async function open(rasterize: Rasterize) {
  const h = await mountWindow({ a: {} }, { app: { rasterize } })
  h.model.ui.setSettingsOpen(true)
  await settle(8)
  const pick = (file = new File(['x'], 'logo.png')) => {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    fireEvent.change(input)
  }
  return { ...h, pick }
}

describe('ajustes de la ventana', () => {
  it('se puede volver a la ventana clásica y regresar', async () => {
    const h = await open(async () => PNG)
    const workbench = () => h.container.querySelector('.workbench')?.getAttribute('data-window')
    expect(workbench()).toBe('agents')
    const [agents, classic] = screen.getAllByRole('radio')
    fireEvent.click(classic as HTMLElement)
    expect(workbench()).toBe('classic')
    fireEvent.click(agents as HTMLElement)
    expect(workbench()).toBe('agents')
  })

  it('la imagen elegida para un proveedor se ve en su agente y se puede quitar', async () => {
    const h = await open(async () => PNG)
    h.pick()
    await settle()
    expect(h.container.querySelector('.agent-row .provider-mark')?.getAttribute('src')).toBe(PNG)
    fireEvent.click(screen.getByRole('button', { name: /Quitar.*Proveedor falso/ }))
    expect(h.container.querySelector('.provider-mark')).toBeNull()
  })
})

describe('imágenes hostiles', () => {
  it('lo que no se puede leer, o no es un PNG propio, avisa y no se guarda', async () => {
    for (const result of [
      undefined,
      'data:image/svg+xml,<svg onload=alert(1)>',
      'https://x.test/a',
    ]) {
      const h = await open(async () => result)
      h.pick()
      await settle()
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(h.model.settings.providerIcon('fake')).toBeUndefined()
      h.unmount()
    }
  })

  it('al elegir dos seguidas gana la última, aunque la primera tarde más', async () => {
    const pending: ((icon: string) => void)[] = []
    const h = await open(() => new Promise((resolve) => pending.push(resolve)))
    h.pick()
    h.pick()
    pending[1]?.(OTHER)
    await settle()
    pending[0]?.(PNG)
    await settle()
    expect(h.model.settings.providerIcon('fake')).toBe(OTHER)
  })
})
