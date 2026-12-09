import { existsSync, readFileSync } from 'node:fs'
import { fireEvent } from '@solidjs/testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountMemory } from '../memory/test-helpers.ts'
import { composerRows } from './Composer.tsx'
import {
  COMPACT_MAX_HEIGHT,
  COMPOSER_MAX_ROWS,
  COMPOSER_MAX_ROWS_COMPACT,
  NARROW_MAX_WIDTH,
  pendingPosition,
} from './compact.ts'
import { blocks, mountAgent, settle } from './test-helpers.ts'

type Observer = { cb: ResizeObserverCallback; targets: Set<Element> }
let observers: Observer[] = []

class FakeResizeObserver {
  private readonly entry: Observer
  constructor(cb: ResizeObserverCallback) {
    this.entry = { cb, targets: new Set() }
    observers.push(this.entry)
  }
  observe(el: Element) {
    this.entry.targets.add(el)
  }
  unobserve(el: Element) {
    this.entry.targets.delete(el)
  }
  disconnect() {
    this.entry.targets.clear()
  }
}

/** Dice a los observadores del panel (y solo a ellos) que mide `height` de alto y `width` de ancho. */
function resizePanel(height: number, width = 800) {
  for (const o of observers) {
    for (const el of o.targets) {
      if (!el.classList.contains('agent-panel')) continue
      o.cb(
        [{ target: el, contentRect: { height, width } } as unknown as ResizeObserverEntry],
        o as unknown as ResizeObserver,
      )
    }
  }
}

beforeEach(() => {
  observers = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('modo compacto: lógica', () => {
  it('el umbral del CSS es el mismo que COMPACT_MAX_HEIGHT', () => {
    // vitest procesa el CSS importado, así que se lee el archivo; la raíz del proceso es el repo o `apps/web`.
    const file = ['src/agent/agent.css', 'apps/web/src/agent/agent.css'].find((f) => existsSync(f))
    const css = readFileSync(file ?? 'src/agent/agent.css', 'utf8')
    expect(css).toContain(`@container agent (max-height: ${COMPACT_MAX_HEIGHT}px)`)
    expect(css).toMatch(/container:\s*agent \/ size/)
  })

  describe('cabecera de panel compacta (#99)', () => {
    const read = (rel: string): string => {
      const file = [`src/${rel}`, `apps/web/src/${rel}`].find((f) => existsSync(f))
      return readFileSync(file ?? `src/${rel}`, 'utf8')
    }
    const token = (css: string, name: string): number =>
      Number(new RegExp(`--${name}:\\s*(\\d+)px`).exec(css)?.[1])

    it('se compacta con el mismo umbral que el agente: su contenido (420) más la cabecera normal', () => {
      const tokens = read('styles/app.css')
      const pane = read('ui/PaneView.css')
      expect(pane).toMatch(/container:\s*pane \/ size/)
      expect(pane).toContain(
        `@container pane (max-height: ${COMPACT_MAX_HEIGHT + token(tokens, 'pane-header-h')}px)`,
      )
    })

    it('la cabecera compacta es más baja y sus botones no bajan del objetivo de 24 px', () => {
      const tokens = read('styles/app.css')
      expect(token(tokens, 'pane-header-compact-h')).toBeLessThan(token(tokens, 'pane-header-h'))
      expect(token(tokens, 'hit-compact')).toBeGreaterThanOrEqual(24)
      expect(token(tokens, 'pane-header-compact-h')).toBeGreaterThanOrEqual(
        token(tokens, 'hit-compact'),
      )
      // Un icono par en un botón par queda a píxeles enteros (docs/diseno.md).
      expect(token(tokens, 'hit-compact') % 2).toBe(0)
    })
  })

  it('el campo de texto crece hasta 4 líneas en compacto y hasta 8 en normal', () => {
    const text = 'a\n'.repeat(20)
    expect(composerRows('', COMPOSER_MAX_ROWS_COMPACT)).toBe(1)
    expect(composerRows(text, COMPOSER_MAX_ROWS_COMPACT)).toBe(4)
    expect(composerRows(text)).toBe(COMPOSER_MAX_ROWS)
  })

  it('«k de N» solo con más de un pendiente y con un bloque pendiente', () => {
    expect(pendingPosition(['a'], 'a')).toBeUndefined()
    expect(pendingPosition(['a', 'b'], 'x')).toBeUndefined()
    expect(pendingPosition(['a', 'b', 'c'], 'b')).toEqual({ index: 2, count: 3 })
  })
})

describe('modo compacto: panel de agente', () => {
  const pendingBlocks = () => [
    blocks.user(0, 'hola'),
    blocks.permission(1),
    blocks.text(2, 'x'),
    blocks.question(3),
  ]

  it('en altura normal conserva la franja de pendientes y el redactor de siempre', async () => {
    const h = await mountAgent({ blocks: pendingBlocks(), session: { status: 'needs-input' } })
    resizePanel(COMPACT_MAX_HEIGHT + 1)
    await settle()
    expect(h.container.querySelector('.agent-banner.pending')).not.toBeNull()
    expect(h.container.querySelector('.pending-nav')).toBeNull()
    expect(h.container.querySelector('.chip-summary')).toBeNull()
  })

  it('en compacto la franja pasa a una región viva para lectores y el contador a las tarjetas', async () => {
    const h = await mountAgent({ blocks: pendingBlocks(), session: { status: 'needs-input' } })
    resizePanel(COMPACT_MAX_HEIGHT)
    await settle()
    expect(h.container.querySelector('.agent-banner.pending')).toBeNull()
    const live = [...h.container.querySelectorAll('[role="status"].sr-only')].map(
      (e) => e.textContent,
    )
    expect(live).toContain('2 pendientes de tu respuesta')
    const counters = [...h.container.querySelectorAll('.pending-nav .pending-count')].map(
      (e) => e.textContent,
    )
    expect(counters).toEqual(['1 de 2', '2 de 2'])
    const next = h.container.querySelector<HTMLButtonElement>('.perm .pending-nav button')
    expect(next?.getAttribute('aria-label')).toBe('Ir al siguiente')
    expect(next?.title).toContain('Alt+Mayús+↓')
    expect(next?.getAttribute('aria-keyshortcuts')).toBe('Alt+Shift+ArrowDown')
  })

  it('«Ir al siguiente» de la tarjeta salta a la otra pendiente y deja el foco en su respuesta', async () => {
    const h = await mountAgent({ blocks: pendingBlocks(), session: { status: 'needs-input' } })
    resizePanel(300)
    await settle()
    fireEvent.click(h.container.querySelector('.perm .pending-nav button') as HTMLElement)
    await settle()
    const focused = document.activeElement
    expect(focused?.closest('[data-block-id]')?.getAttribute('data-block-type')).toBe('permission')
    // Sin foco previo en un bloque, el primero es la primera pendiente: la opción 1, no el botón de la cabecera.
    expect(focused?.classList.contains('icon-button')).toBe(false)
    expect(focused?.hasAttribute('data-option')).toBe(true)
  })

  it('con un solo pendiente no hay contador y la ayuda del permiso sigue enlazada', async () => {
    const h = await mountAgent({
      blocks: [blocks.permission(0)],
      session: { status: 'needs-input' },
    })
    resizePanel(300)
    await settle()
    expect(h.container.querySelector('.pending-nav')).toBeNull()
    const group = h.container.querySelector('.perm-options') as HTMLElement
    const hint = h.container.querySelector(`#${group.getAttribute('aria-describedby')}`)
    expect(hint?.textContent).toContain('Pulsa 1-4')
  })

  it('los atajos 1-4 siguen eligiendo en compacto', async () => {
    const h = await mountAgent({
      blocks: [blocks.permission(0)],
      session: { status: 'needs-input' },
    })
    resizePanel(300)
    await settle()
    h.client.handlers.set('agent.respond', () => ({}))
    const first = h.container.querySelector<HTMLButtonElement>('.perm-option')
    first?.focus()
    fireEvent.keyDown(first as HTMLElement, { key: '3' })
    await settle()
    expect(h.client.callsOf('agent.respond')[0]?.params).toMatchObject({ optionId: 'no' })
  })

  it('la memoria pasa a iconos dentro de las fichas con el mismo texto accesible', async () => {
    const h = await mountMemory({
      session: { memory: { seedTokens: 1500, renewals: 2, renewing: false } },
    })
    resizePanel(300)
    await settle(8)
    expect(h.container.querySelector('.memory-bar')).toBeNull()
    const badge = h.container.querySelector('.chips [data-testid="memory-badge"]')
    expect(badge?.textContent).toBe('Memoria recibida · 2 renovaciones')
    expect(badge?.getAttribute('title')).toContain('1,5 k')
    const renew = h.container.querySelector<HTMLButtonElement>('.chips .memory-renew-button')
    expect(renew?.getAttribute('aria-label')).toBe('Renovar sesión')
    expect(renew?.title).not.toBe('')
  })

  it('con sesión: una fila con el resumen, el modo y la carpeta como icono con ruta accesible', async () => {
    const h = await mountAgent({ session: { cwd: '/work/proyecto', model: 'm1', effort: 'low' } })
    resizePanel(300)
    await settle()
    const summary = h.container.querySelector('.chip-summary')
    expect(summary?.textContent).toBe('Proveedor falso · Modelo uno · Bajo')
    expect(summary?.getAttribute('title')).toContain('Modelo: Modelo uno')
    const folder = h.container.querySelector('.chip-icon[role="img"]')
    expect(folder?.getAttribute('aria-label')).toBe('Carpeta: /work/proyecto')
    expect(folder?.getAttribute('title')).toBe('/work/proyecto')
    expect(h.container.querySelectorAll('.chips .chip').length).toBeLessThanOrEqual(4)
  })

  it('sin sesión: «⋯» abre esfuerzo y carpeta, Esc los cierra y devuelve el foco', async () => {
    const h = await mountAgent({ withSession: false })
    resizePanel(300)
    await settle()
    expect(h.container.querySelector('.chips-more')).toBeNull()
    const more = h.container.querySelector<HTMLButtonElement>('.chip-more')
    expect(more?.getAttribute('aria-expanded')).toBe('false')
    expect(more?.getAttribute('aria-label')).toBe('Más opciones de la sesión')
    fireEvent.click(more as HTMLElement)
    await settle()
    expect(more?.getAttribute('aria-expanded')).toBe('true')
    const extra = h.container.querySelector('.chips-more') as HTMLElement
    expect(extra.id).toBe(more?.getAttribute('aria-controls'))
    expect(extra.querySelector('select[aria-label="Esfuerzo"]')).not.toBeNull()
    const cwd = extra.querySelector('input[aria-label="Carpeta"]') as HTMLInputElement
    cwd.focus()
    fireEvent.keyDown(cwd, { key: 'Escape' })
    await settle()
    expect(h.container.querySelector('.chips-more')).toBeNull()
    expect(more?.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(more)
  })

  it('un panel oculto (altura 0) conserva su modo', async () => {
    const h = await mountAgent({ blocks: pendingBlocks(), session: { status: 'needs-input' } })
    resizePanel(300)
    await settle()
    resizePanel(0)
    await settle()
    expect(h.container.querySelector('.agent-banner.pending')).toBeNull()
  })

  it('el campo de texto no pasa de 4 filas en compacto', async () => {
    const h = await mountAgent()
    resizePanel(300)
    await settle()
    const area = h.container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.input(area, { target: { value: 'x\n'.repeat(12) } })
    await settle()
    expect(area.rows).toBe(4)
    resizePanel(900)
    await settle()
    expect(area.rows).toBe(8)
  })
})

describe('panel estrecho: fichas plegadas tras «Opciones de la sesión» (#13)', () => {
  const toggle = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLButtonElement>('button.chip-options')].find(
      (b) => b.textContent === 'Opciones de la sesión',
    )

  it('con anchura normal las fichas siguen en la fila y no hay botón', async () => {
    const h = await mountAgent({ withSession: false })
    resizePanel(800, NARROW_MAX_WIDTH + 1)
    await settle()
    expect(toggle(h.container)).toBeUndefined()
    expect(h.container.querySelector('input[aria-label="Carpeta"]')).not.toBeNull()
  })

  it('estrecho: el proveedor y el botón; el botón abre lo demás y Esc lo cierra devolviendo el foco', async () => {
    const h = await mountAgent({ withSession: false })
    resizePanel(800, NARROW_MAX_WIDTH)
    await settle()
    const button = toggle(h.container) as HTMLButtonElement
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(h.container.querySelector('.chips select[aria-label="Proveedor"]')).not.toBeNull()
    expect(h.container.querySelector('select[aria-label="Permisos"]')).toBeNull()
    expect(h.container.querySelector('input[aria-label="Carpeta"]')).toBeNull()
    fireEvent.click(button)
    await settle()
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const panel = document.getElementById(button.getAttribute('aria-controls') ?? '')
    expect(panel?.querySelector('select[aria-label="Permisos"]')).not.toBeNull()
    const cwd = panel?.querySelector('input[aria-label="Carpeta"]') as HTMLInputElement
    expect(cwd).not.toBeNull()
    fireEvent.keyDown(cwd, { key: 'Escape' })
    await settle()
    expect(h.container.querySelector('input[aria-label="Carpeta"]')).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('una sesión abierta en un panel estrecho usa la fila resumida', async () => {
    const h = await mountAgent()
    resizePanel(800, 300)
    await settle()
    expect(h.container.querySelector('.chip-summary')).not.toBeNull()
  })

  it('adversarial: anchura 0 (panel oculto) no cambia el modo', async () => {
    const h = await mountAgent({ withSession: false })
    resizePanel(800, NARROW_MAX_WIDTH)
    await settle()
    resizePanel(0, 0)
    await settle()
    expect(toggle(h.container)).not.toBeUndefined()
  })
})
