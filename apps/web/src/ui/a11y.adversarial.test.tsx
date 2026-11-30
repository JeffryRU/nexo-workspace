import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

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

  it('un espacio sin pestañas muestra el aviso dentro del main', async () => {
    const { container } = await mountApp(snapshotOf([mkWorkspace('w1', [], { name: 'vacío' })]))
    const empty = container.querySelector('.stage-empty')
    expect(empty).not.toBeNull()
    expect(empty?.closest('main')).not.toBeNull()
  })
})
