import { fireEvent } from '@solidjs/testing-library'
import { describe, expect, it } from 'vitest'
import { mountApp } from '../test-app.tsx'
import { mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'
import { focusableIn } from './focus-trap.ts'

const snapshot = (count = 3) =>
  snapshotOf([
    mkWorkspace(
      'w1',
      Array.from({ length: count }, (_, i) => mkTab(`t${i}`, [`p${i}`], { title: `pestaña ${i}` })),
      { name: 'tienda' },
    ),
  ])

describe('accesibilidad: estructura (issue #94)', () => {
  it('hay un único main con nombre, una navegación con nombre y un pie de información', async () => {
    const { container } = await mountApp(snapshot())
    const mains = container.querySelectorAll('main')
    expect(mains).toHaveLength(1)
    expect(mains[0]?.getAttribute('aria-label')).toBeTruthy()
    expect(container.querySelectorAll('nav[aria-label]')).toHaveLength(1)
    expect(container.querySelectorAll('footer.statusbar')).toHaveLength(1)
    // El pie no cuelga del main: si no, deja de ser contentinfo.
    expect(container.querySelector('main footer')).toBeNull()
  })

  it('los paneles de las pestañas viven dentro del main', async () => {
    const { container } = await mountApp(snapshot())
    const panels = container.querySelectorAll('[role="tabpanel"]')
    expect(panels.length).toBe(3)
    for (const p of panels) expect(p.closest('main')).not.toBeNull()
  })
})

describe('accesibilidad: pestañas y foco', () => {
  it('el botón de cerrar de una pestaña no está en el orden de Tab ni en el árbol de accesibilidad', async () => {
    const { container } = await mountApp(snapshot())
    const list = container.querySelector('.tablist') as HTMLElement
    const closes = list.querySelectorAll<HTMLElement>('.tab-close')
    expect(closes).toHaveLength(3)
    for (const c of closes) {
      expect(c.getAttribute('aria-hidden')).toBe('true')
      expect(c.tabIndex).toBe(-1)
    }
    // `focusableIn` es lo que usa la trampa de foco: tampoco lo ve.
    expect(focusableIn(list).some((el) => el.classList.contains('tab-close'))).toBe(false)
  })

  it('cerrar con el ratón sigue funcionando (el botón existe y es pulsable)', async () => {
    const { container } = await mountApp(snapshot())
    const close = container.querySelector('.tab-close') as HTMLElement
    expect(fireEvent.click(close)).toBe(true)
  })

  it('solo una pestaña está en el orden de Tab (tabindex itinerante)', async () => {
    const { container } = await mountApp(snapshot(5))
    const tabbable = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].filter(
      (t) => t.tabIndex === 0,
    )
    expect(tabbable).toHaveLength(1)
    expect(tabbable[0]?.getAttribute('aria-selected')).toBe('true')
  })

  it('los hijos directos de cada contenedor de pestañas son solo pestañas o su envoltorio sin rol', async () => {
    const { container } = await mountApp(snapshot())
    const list = container.querySelector('[role="tablist"]') as HTMLElement
    for (const wrap of list.children) {
      expect(wrap.getAttribute('role')).toBeNull()
      // Lo único con rol propio y alcanzable dentro del envoltorio es la pestaña.
      const interactive = [...wrap.querySelectorAll('button')].filter(
        (b) => b.getAttribute('aria-hidden') !== 'true',
      )
      expect(interactive.every((b) => b.getAttribute('role') === 'tab')).toBe(true)
    }
  })
})
