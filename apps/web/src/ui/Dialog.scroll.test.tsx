import { render } from '@solidjs/testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Markdown } from '../agent/markdown.tsx'
import { Dialog } from './Dialog.tsx'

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
  disconnect() {
    this.entry.targets.clear()
  }
  unobserve() {}
}

const sizes = (el: Element, scrollHeight: number, clientHeight: number) => {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
}
const widths = (el: Element, scrollWidth: number, clientWidth: number) => {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth })
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth })
}
const fire = () => {
  for (const o of observers) if (o.targets.size > 0) o.cb([], {} as ResizeObserver)
}

beforeEach(() => {
  observers = []
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
})
afterEach(() => vi.unstubAllGlobals())

describe('cuerpo del diálogo con desplazamiento (#99)', () => {
  it('solo es alcanzable con teclado mientras el contenido no cabe', () => {
    const { container } = render(() => (
      <Dialog label="Atajos de teclado" closeLabel="Cerrar" onClose={() => {}}>
        <p>contenido</p>
      </Dialog>
    ))
    const body = container.querySelector('.dialog-body') as HTMLElement
    expect(body.hasAttribute('tabindex')).toBe(false)
    expect(body.hasAttribute('role')).toBe(false)

    sizes(body, 600, 200)
    fire()
    expect(body.tabIndex).toBe(0)
    expect(body.getAttribute('role')).toBe('region')
    expect(body.getAttribute('aria-label')).toBe('Atajos de teclado')

    sizes(body, 200, 200)
    fire()
    expect(body.hasAttribute('tabindex')).toBe(false)
    expect(body.hasAttribute('role')).toBe(false)
    expect(body.hasAttribute('aria-label')).toBe(false)
  })

  it('sin ResizeObserver no rompe el diálogo', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    const { container } = render(() => (
      <Dialog label="Historial" closeLabel="Cerrar" onClose={() => {}}>
        <p>contenido</p>
      </Dialog>
    ))
    expect(container.querySelector('.dialog-body')?.textContent).toBe('contenido')
  })

  it('un redondeo de un píxel no lo hace desplazable', () => {
    const { container } = render(() => (
      <Dialog label="Memoria" closeLabel="Cerrar" onClose={() => {}}>
        <p>contenido</p>
      </Dialog>
    ))
    const body = container.querySelector('.dialog-body') as HTMLElement
    sizes(body, 201, 200)
    fire()
    expect(body.hasAttribute('tabindex')).toBe(false)
  })

  it('al desmontar deja de observar', () => {
    const view = render(() => (
      <Dialog label="Memoria" closeLabel="Cerrar" onClose={() => {}}>
        <p>contenido</p>
      </Dialog>
    ))
    expect(observers.some((o) => o.targets.size > 0)).toBe(true)
    view.unmount()
    expect(observers.every((o) => o.targets.size === 0)).toBe(true)
  })
})

describe('tabla Markdown más ancha que la columna', () => {
  it('es alcanzable con teclado solo mientras desplaza en horizontal', () => {
    const { container } = render(() => (
      <Markdown text={['| a | b |', '| - | - |', '| 1 | 2 |'].join('\n')} />
    ))
    const wrap = container.querySelector('.md-table-wrap') as HTMLElement
    expect(wrap.hasAttribute('tabindex')).toBe(false)

    widths(wrap, 900, 400)
    fire()
    expect(wrap.tabIndex).toBe(0)
    expect(wrap.getAttribute('role')).toBe('region')
    expect(wrap.getAttribute('aria-label')).toBe('Tabla')

    widths(wrap, 400, 400)
    fire()
    expect(wrap.hasAttribute('tabindex')).toBe(false)
    expect(wrap.hasAttribute('role')).toBe(false)
  })
})
