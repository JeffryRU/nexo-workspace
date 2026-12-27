import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { snapshotOf } from '../test-helpers.ts'

describe('ayuda de atajos en español', () => {
  it('rotula las teclas en español e incluye las del agente, F2, Supr y «Atrás»', async () => {
    const { getByText, findByRole } = await mountApp(snapshotOf([]))
    fireEvent.click(getByText('Ver todos los atajos'))
    const dialog = await findByRole('dialog', { name: 'Atajos de teclado' })
    const rows = new Map<string, string[]>()
    for (const dt of dialog.querySelectorAll('dt')) {
      const dd = dt.nextElementSibling
      rows.set(
        dt.textContent ?? '',
        [...(dd?.querySelectorAll('kbd') ?? [])].map((k) => k.textContent ?? ''),
      )
    }
    expect(rows.get('Panel de la izquierda')).toEqual(['Alt+←'])
    expect(rows.get('Pestaña siguiente')).toEqual(['Ctrl+AvPág', 'Alt+AvPág'])
    expect(rows.get('Pestaña anterior')).toEqual(['Ctrl+RePág', 'Alt+RePág'])
    expect(rows.get('Ir a la pestaña 1-9')).toEqual(['Alt+1…9'])
    expect(rows.get('Ir a lo siguiente (o anterior) que espera respuesta en un agente')).toEqual([
      'Alt+Mayús+↓',
      'Alt+Mayús+↑',
    ])
    expect(rows.get('Interrumpir al agente (desde su redactor)')).toEqual(['Esc'])
    expect(rows.get('Renombrar la pestaña o el espacio enfocado')).toEqual(['F2'])
    expect(rows.get('Cerrar la pestaña o el espacio enfocado')).toEqual(['Supr'])
    expect(rows.get('Volver al archivo anterior en el visor')).toEqual(['Alt+←'])
    expect(dialog.textContent).not.toMatch(/Shift|Arrow|Page|Delete/)
  })
})
