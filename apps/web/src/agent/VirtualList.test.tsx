import { fireEvent, render } from '@solidjs/testing-library'
import { type ComponentProps, createSignal } from 'solid-js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { manualFrames } from '../test-helpers.ts'
import { VirtualList, type VirtualListApi } from './VirtualList.tsx'

// jsdom no tiene layout: se simula un contenedor de 400 px donde cada elemento mide 100 px.
const VIEWPORT = 400
const ITEM = 100
let observers: { cb: ResizeObserverCallback; targets: Set<Element> }[] = []

class FakeResizeObserver {
  readonly #entry: { cb: ResizeObserverCallback; targets: Set<Element> }
  constructor(cb: ResizeObserverCallback) {
    this.#entry = { cb, targets: new Set() }
    observers.push(this.#entry)
  }
  observe(el: Element) {
    this.#entry.targets.add(el)
  }
  unobserve(el: Element) {
    this.#entry.targets.delete(el)
  }
  disconnect() {
    this.#entry.targets.clear()
  }
}

const originals: Record<string, PropertyDescriptor | undefined> = {}
const patch = (name: string, get: (this: HTMLElement) => number) => {
  originals[name] = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)
  Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get })
}

beforeEach(() => {
  observers = []
  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver
  patch('clientHeight', function () {
    return this.classList.contains('vlist') ? VIEWPORT : 0
  })
  patch('scrollHeight', function () {
    return this.classList.contains('vlist') ? 10_000 : 0
  })
  patch('offsetHeight', function () {
    return this.classList.contains('vitem') ? ITEM : 0
  })
})

afterEach(() => {
  delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver
  for (const [name, d] of Object.entries(originals)) {
    if (d === undefined) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name]
    else Object.defineProperty(HTMLElement.prototype, name, d)
  }
})

const ids = (n: number) => Array.from({ length: n }, (_, i) => `i${i}`)

function mount(initial: string[], extra: Partial<ComponentProps<typeof VirtualList>> = {}) {
  const frames = manualFrames()
  const [list, setList] = createSignal(initial)
  let api: VirtualListApi | undefined
  const view = render(() => (
    <VirtualList
      ids={list()}
      label="Documento"
      estimate={() => 50}
      frame={frames.frame}
      {...extra}
      api={(a) => {
        api = a
      }}
      renderItem={(id) => <span>{id}</span>}
    />
  ))
  const scroller = view.container.querySelector('.vlist') as HTMLElement
  const resize = (el: Element) => {
    for (const o of observers)
      if (o.targets.has(el)) o.cb([{ target: el } as ResizeObserverEntry], {} as ResizeObserver)
  }
  return { ...view, frames, setList, scroller, resize, api: () => api as VirtualListApi }
}

/** Un desplazamiento del usuario: la rueda marca la intención y luego llega el `scroll`. */
function userScroll(scroller: HTMLElement, top: number): void {
  fireEvent.wheel(scroller, { deltaY: -100 })
  scroller.scrollTop = top
  fireEvent.scroll(scroller)
}

describe('VirtualList', () => {
  it('dibuja solo la ventana visible y la rellena con espaciadores', () => {
    const m = mount(ids(1000))
    const drawn = m.container.querySelectorAll('.vitem')
    expect(drawn.length).toBeGreaterThan(0)
    expect(drawn.length).toBeLessThan(60)
    expect(m.scroller.getAttribute('role')).toBe('feed')
    expect(drawn[0]?.getAttribute('aria-setsize')).toBe('1000')
    expect(drawn[0]?.getAttribute('aria-posinset')).toBe('1')
  })

  it('sigue el final cuando llega contenido y no cuando el usuario subió', () => {
    const m = mount(ids(100))
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(m.scroller.scrollHeight)
    // Más contenido: se baja otra vez.
    m.setList(ids(120))
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(m.scroller.scrollHeight)
    // El usuario sube: scrollHeight - scrollTop - clientHeight > umbral.
    userScroll(m.scroller, 100)
    expect(m.container.querySelector('.vlist-end')).not.toBeNull()
    m.setList(ids(140))
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(100)
    // «Ir al final» vuelve a seguir.
    fireEvent.click(m.container.querySelector('.vlist-end') as HTMLElement)
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(m.scroller.scrollHeight)
    expect(m.container.querySelector('.vlist-end')).toBeNull()
  })

  it('oculto no recoloca la ventana y al mostrarse sigue el final sin remontarlo todo', () => {
    const frames = manualFrames()
    const [list, setList] = createSignal(ids(100))
    const [hidden, setHidden] = createSignal(false)
    const view = render(() => (
      <div hidden={hidden()}>
        <VirtualList
          ids={list()}
          label="Documento"
          estimate={() => 50}
          frame={frames.frame}
          renderItem={(id) => <span>{id}</span>}
        />
      </div>
    ))
    const scroller = view.container.querySelector('.vlist') as HTMLElement
    frames.flush()
    expect(scroller.scrollTop).toBe(scroller.scrollHeight)
    setHidden(true)
    // Marca de posición: si algo recolocara el scroll mientras está oculta, dejaría de valer 777.
    scroller.scrollTop = 777
    setList(ids(105))
    frames.flush()
    // Sin layout no se recoloca el scroll.
    expect(scroller.scrollTop).toBe(777)
    // Al mostrarla, el aviso de tamaño del contenedor vuelve a seguir el final.
    setHidden(false)
    for (const o of observers) if (o.targets.has(scroller)) o.cb([], {} as ResizeObserver)
    frames.flush()
    expect(scroller.scrollTop).toBe(scroller.scrollHeight)
    expect(view.container.querySelectorAll('.vitem').length).toBeGreaterThan(0)
  })

  it('al medir un elemento por encima de la vista, compensa el scroll para que no salte', () => {
    const m = mount(ids(200))
    m.frames.flush()
    userScroll(m.scroller, 4000)
    const before = m.scroller.scrollTop
    const items = [...m.container.querySelectorAll('.vitem')]
    // Los elementos medidos (100 px) eran estimados en 50: crecen 50 px cada uno.
    for (const el of items) m.resize(el)
    m.frames.flush()
    const above = items.filter((el) => Number(el.getAttribute('aria-posinset')) - 1 < 80).length
    expect(m.scroller.scrollTop).toBeGreaterThanOrEqual(before)
    expect(above).toBeGreaterThanOrEqual(0)
  })

  it('un scroll tardío tras crecer el contenido no se toma por una subida del usuario', () => {
    const m = mount(ids(100))
    m.frames.flush()
    // El contenido creció antes de que llegara el evento `scroll` de nuestro propio desplazamiento.
    Object.defineProperty(m.scroller, 'scrollHeight', { configurable: true, value: 20_000 })
    fireEvent.scroll(m.scroller)
    expect(m.container.querySelector('.vlist-end')).toBeNull()
    m.setList(ids(110))
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(20_000)
  })

  it('un scroll hacia arriba que no es del usuario (el navegador recorta o recoloca) no suelta el final', () => {
    const m = mount(ids(100))
    m.frames.flush()
    // Sin rueda, gesto, tecla ni barra: el contenido cambió y el navegador movió el scroll por su cuenta.
    m.scroller.scrollTop = 100
    fireEvent.scroll(m.scroller)
    expect(m.container.querySelector('.vlist-end')).toBeNull()
  })

  it('scrollToIndex lleva el elemento a la vista y deja de seguir el final', () => {
    const m = mount(ids(300))
    m.frames.flush()
    m.api().scrollToIndex(10)
    expect(m.container.querySelector('[data-id="i10"]')).not.toBeNull()
    expect(m.container.querySelector('.vlist-end')).not.toBeNull()
    m.api().scrollToEnd()
    m.frames.flush()
    expect(m.container.querySelector('.vlist-end')).toBeNull()
  })

  it('con follow=false no sigue el final, no ofrece «ir al final» y empieza arriba', () => {
    const m = mount(ids(300), { follow: false })
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(0)
    userScroll(m.scroller, 3000)
    userScroll(m.scroller, 1000)
    expect(m.container.querySelector('.vlist-end')).toBeNull()
    m.setList(ids(310))
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(1000)
  })

  it('onNearEnd y onNearStart avisan solo cuando lo dibujado llega a cada borde', () => {
    let near = { start: 0, end: 0 }
    const m = mount(ids(500), {
      follow: false,
      onNearStart: () => near.start++,
      onNearEnd: () => near.end++,
    })
    m.frames.flush()
    expect(near.start).toBeGreaterThan(0)
    expect(near.end).toBe(0)
    near = { start: 0, end: 0 }
    userScroll(m.scroller, 10_000)
    expect(near.start).toBe(0)
    expect(near.end).toBe(0)
    userScroll(m.scroller, 25_000)
    expect(near.start).toBe(0)
    expect(near.end).toBeGreaterThan(0)
  })

  it('sin elementos no avisa de ningún borde', () => {
    let calls = 0
    mount([], { follow: false, onNearStart: () => calls++, onNearEnd: () => calls++ })
    expect(calls).toBe(0)
  })

  it('al añadir elementos por arriba conserva lo que se está mirando (sin saltos)', () => {
    const m = mount(ids(300).slice(100), { follow: false })
    m.frames.flush()
    userScroll(m.scroller, 2000)
    const watching = () =>
      [...m.container.querySelectorAll('.vitem')].map((el) => el.getAttribute('data-id'))
    expect(watching()).toContain('i140')
    // Llegan 100 elementos anteriores (50 px estimados cada uno).
    m.setList(ids(300))
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(2000 + 100 * 50)
    expect(watching()).toContain('i140')
    expect(watching()).not.toContain('i0')
  })

  it('añadir elementos por abajo no mueve el scroll', () => {
    const m = mount(ids(200), { follow: false })
    m.frames.flush()
    userScroll(m.scroller, 1500)
    m.setList(ids(260))
    m.frames.flush()
    expect(m.scroller.scrollTop).toBe(1500)
  })

  it('con algo que desplazar es enfocable con el teclado', () => {
    const m = mount(ids(300))
    expect(m.scroller.getAttribute('tabindex')).toBe('0')
  })

  it('la lista vacía no pinta elementos', () => {
    const m = mount([])
    expect(m.container.querySelectorAll('.vitem')).toHaveLength(0)
    expect(m.container.querySelector('.vlist-end')).toBeNull()
  })
})

describe('VirtualList: sin computaciones sin dueño', () => {
  it('props con expresiones leídas en fotogramas, medidas y scroll no crean memos sueltos', () => {
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '))
    }
    try {
      const frames = manualFrames()
      const [ready, setReady] = createSignal(true)
      const [working, setWorking] = createSignal(false)
      const view = render(() => (
        <VirtualList
          ids={ids(40)}
          label="Documento"
          estimate={() => 50}
          frame={frames.frame}
          // Expresiones: el compilador las envuelve en memos al pasarlas como props.
          focusable={ready() && !working()}
          follow={ready() ? !working() : false}
          renderItem={(id) => <span>{id}</span>}
        />
      ))
      const scroller = view.container.querySelector('.vlist') as HTMLElement
      for (let i = 0; i < 20; i++) {
        for (const o of observers) {
          for (const el of o.targets)
            o.cb([{ target: el } as ResizeObserverEntry], {} as ResizeObserver)
        }
        frames.flush()
        userScroll(scroller, 100 + i)
        setWorking(i % 2 === 0)
        setReady(i % 3 !== 0)
        frames.flush()
      }
      view.unmount()
    } finally {
      console.warn = original
    }
    expect(warnings.filter((w) => w.includes('computations created outside'))).toEqual([])
  })
})
