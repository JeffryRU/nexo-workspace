import { FOLDER_ERRORS } from '@nexo/contracts'
import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountAgent, settle } from './test-helpers.ts'

class RpcError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const alertOf = (root: HTMLElement) => root.querySelector('.agent-error[role="alert"]')

describe('fallos del agente dentro del panel', () => {
  it('un fallo de una orden sale sobre el redactor, no se cierra solo y se cierra con la «×»', async () => {
    const h = await mountAgent({ session: { status: 'done' } })
    h.client.handlers.set('agent.send', () => {
      throw new RpcError('CONFLICT', 'turno en curso')
    })
    await h.model.send('hola')
    await h.flush()
    const alert = alertOf(h.container)
    expect(alert?.textContent).toContain('turno en curso')
    // Sobre el redactor: el aviso va antes del formulario en el panel.
    const composer = h.container.querySelector('form.composer') as HTMLElement
    expect(
      (alert?.compareDocumentPosition(composer) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(h.appModel.ui.error()).toBeUndefined()
    // Pasa el tiempo y sigue ahí.
    await new Promise((r) => setTimeout(r, 50))
    await h.flush()
    expect(alertOf(h.container)).not.toBeNull()
    fireEvent.click(alert?.querySelector('button[aria-label="Cerrar el aviso"]') as HTMLElement)
    await h.flush()
    expect(alertOf(h.container)).toBeNull()
  })

  it('una carpeta rechazada se explica junto al campo «Carpeta» y no en el aviso general', async () => {
    const h = await mountAgent({ withSession: false })
    h.client.handlers.set('agent.create', () => {
      throw new RpcError('INVALID_PARAMS', FOLDER_ERRORS.missing)
    })
    const cwd = h.container.querySelector('input[aria-label="Carpeta"]') as HTMLInputElement
    fireEvent.input(cwd, { target: { value: '/no/existe' } })
    const area = h.container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.input(area, { target: { value: 'hola' } })
    fireEvent.submit(h.container.querySelector('form.composer') as HTMLFormElement)
    await h.flush()
    const error = h.container.querySelector('.chip-cwd-error[role="alert"]')
    expect(error?.textContent).toBe(FOLDER_ERRORS.missing)
    expect(cwd.getAttribute('aria-invalid')).toBe('true')
    expect(cwd.getAttribute('aria-describedby')).toBe(error?.id)
    expect(alertOf(h.container)).toBeNull()
    // El borrador no se pierde y al corregir la carpeta el aviso desaparece.
    expect(area.value).toBe('hola')
    fireEvent.input(cwd, { target: { value: '/otra' } })
    await h.flush()
    expect(h.container.querySelector('.chip-cwd-error')).toBeNull()
    expect(cwd.hasAttribute('aria-invalid')).toBe(false)
  })

  it('adversarial: otro INVALID_PARAMS en la creación no se confunde con la carpeta', async () => {
    const h = await mountAgent({ withSession: false })
    h.client.handlers.set('agent.create', () => {
      throw new RpcError('INVALID_PARAMS', 'modelo desconocido')
    })
    const area = h.container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.input(area, { target: { value: 'hola' } })
    fireEvent.submit(h.container.querySelector('form.composer') as HTMLFormElement)
    await h.flush()
    expect(h.container.querySelector('.chip-cwd-error')).toBeNull()
    expect(alertOf(h.container)?.textContent).toContain('modelo desconocido')
  })

  it('adversarial: un mensaje enorme y con marcado se muestra como texto', async () => {
    const h = await mountAgent({ session: { status: 'done' } })
    const evil = `<img src=x onerror="alert(1)">${'x'.repeat(20_000)}`
    h.client.handlers.set('agent.send', () => {
      throw new RpcError('INTERNAL', evil)
    })
    await h.model.send('hola')
    await h.flush()
    expect(h.container.querySelector('.agent-error img')).toBeNull()
    expect(alertOf(h.container)?.textContent).toContain(evil)
  })
})
