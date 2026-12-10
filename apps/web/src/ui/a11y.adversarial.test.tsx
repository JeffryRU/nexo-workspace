import type { Attention } from '@nexo/contracts'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { mkPane, mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'
import { attentionDescribedBy, attentionDescription } from './parts.tsx'

describe('accesibilidad (adversarial, issue #94)', () => {
  it('con cientos de pestañas y títulos hostiles sigue habiendo un solo main y ningún id repetido', async () => {
    const titles = ['', 'x'.repeat(20_000), '<b id="tab-t0">x</b>', 'مرحبا', '‮oculto‬', '"><main>']
    const tabs = Array.from({ length: 300 }, (_, i) =>
      mkTab(`t${i}`, [`p${i}`], { title: titles[i % titles.length] ?? '' }),
    )
    const { container } = await mountApp(snapshotOf([mkWorkspace('w1', tabs, { name: 'a' })]))
    expect(container.querySelectorAll('main')).toHaveLength(1)
    const ids = [...container.querySelectorAll('[id]')].map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
    // Un título con marcado no crea elementos: sigue siendo texto.
    expect(container.querySelectorAll('.tab b, .tab main')).toHaveLength(0)
  })

  it('todos los botones de cerrar quedan fuera del orden de Tab aunque haya cientos', async () => {
    const tabs = Array.from({ length: 300 }, (_, i) => mkTab(`t${i}`, [`p${i}`]))
    const { container } = await mountApp(snapshotOf([mkWorkspace('w1', tabs, { name: 'a' })]))
    const closes = [...container.querySelectorAll<HTMLElement>('.tab-close')]
    expect(closes).toHaveLength(300)
    expect(closes.every((c) => c.tabIndex === -1 && c.getAttribute('aria-hidden') === 'true')).toBe(
      true,
    )
  })

  it('estado y pendientes: un título que imita un estado no se mezcla y un contador enorme se lee entero', async () => {
    const agents = Array.from({ length: 150 }, (_, i) =>
      mkPane(`a${i}`, { kind: 'agent', attention: 'needs-input' }),
    )
    const busy = { ...mkTab('t1', ['a0']), title: 'Terminado, 3 pendientes', panes: agents }
    const { getByRole } = await mountApp(
      snapshotOf([mkWorkspace('w1', [busy], { name: 'Necesita tu respuesta' })]),
    )
    const tab = getByRole('tab', {
      name: 'Terminado, 3 pendientes',
      description: 'Necesita tu respuesta, 150 pendientes',
    })
    // A la vista el número se recorta a «99+»; para el lector de pantalla va entero en la descripción.
    expect(tab.querySelector('.attention-count')?.textContent).toBe('99+')
    expect(
      getByRole('button', {
        name: 'Necesita tu respuesta',
        description: 'Necesita tu respuesta, 150 pendientes',
      }),
    ).toBeTruthy()
  })

  it('attentionDescription y attentionDescribedBy con entradas raras', () => {
    const states: Attention[] = ['idle', 'working', 'needs-input', 'done', 'error']
    for (const state of states) {
      for (const pending of [0, 1, 2, 99, 100, 1e9]) {
        const text = attentionDescription(state, pending)
        expect(text.startsWith(', ')).toBe(false)
        expect(text.endsWith(', ')).toBe(false)
        expect(attentionDescribedBy('d', state, pending)).toBe(text === '' ? undefined : 'd')
      }
    }
    // Un contador negativo o NaN (no debería llegar) no inventa pendientes.
    expect(attentionDescription('idle', -1)).toBe('')
    expect(attentionDescription('idle', Number.NaN)).toBe('')
    expect(attentionDescription('done', 1)).toBe('Terminado, 1 pendiente')
  })

  it('un espacio sin pestañas muestra el aviso dentro del main', async () => {
    const { container } = await mountApp(snapshotOf([mkWorkspace('w1', [], { name: 'vacío' })]))
    const empty = container.querySelector('.stage-empty')
    expect(empty).not.toBeNull()
    expect(empty?.closest('main')).not.toBeNull()
  })
})
