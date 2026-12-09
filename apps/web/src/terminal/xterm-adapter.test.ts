import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  webglThrows: false,
  webglInstances: [] as { dispose: ReturnType<typeof vi.fn>; lose: () => void }[],
  terminals: [] as Record<string, unknown>[],
  fits: 0,
  searchListeners: new Set<(r: { resultIndex: number; resultCount: number }) => void>(),
}))

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    static strings = { promptLabel: 'Terminal input', tooMuchOutput: 'Too much output' }
    cols = 80
    rows = 24
    unicode = { activeVersion: '' }
    written: string[] = []
    buffer = {
      active: { length: 2, getLine: (i: number) => ({ translateToString: () => `línea ${i}` }) },
    }
    options: unknown
    dataCb: ((d: string) => void) | undefined
    constructor(options: unknown) {
      this.options = options
      state.terminals.push(this as unknown as Record<string, unknown>)
    }
    loadAddon() {}
    open() {}
    write(data: string, cb?: () => void) {
      this.written.push(data)
      cb?.()
    }
    onData(cb: (d: string) => void) {
      this.dataCb = cb
    }
    onResize() {}
    focus() {}
    reset() {}
    dispose() {}
  },
}))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {
      state.fits++
    }
  },
}))
vi.mock('@xterm/addon-search', () => ({
  SearchAddon: class {
    findNext(q: string) {
      return q === 'si'
    }
    findPrevious(q: string) {
      return q === 'si'
    }
    clearDecorations() {}
    onDidChangeResults(cb: (r: { resultIndex: number; resultCount: number }) => void) {
      state.searchListeners.add(cb)
      return { dispose: () => state.searchListeners.delete(cb) }
    }
  },
}))
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }))
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }))
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    dispose = vi.fn()
    #loss: (() => void) | undefined
    constructor() {
      if (state.webglThrows) throw new Error('sin WebGL')
      state.webglInstances.push({ dispose: this.dispose, lose: () => this.#loss?.() })
    }
    onContextLoss(cb: () => void) {
      this.#loss = cb
    }
  },
}))

const { createXtermHandle } = await import('./xterm-adapter.ts')
const { Terminal } = await import('@xterm/xterm')

beforeEach(() => {
  state.webglThrows = false
  state.webglInstances.length = 0
  state.terminals.length = 0
  state.fits = 0
})

describe('createXtermHandle', () => {
  it('pone en español los textos de xterm para lectores de pantalla', () => {
    createXtermHandle().dispose()
    expect(Terminal.strings.promptLabel).toBe('Entrada de la terminal')
    expect(Terminal.strings.tooMuchOutput).toMatch(/demasiada salida/)
  })

  it('reenvía el recuento de la búsqueda y deja de hacerlo al darse de baja', () => {
    const h = createXtermHandle()
    const got: { index: number; count: number }[] = []
    const off = h.onSearchResults((r) => got.push(r))
    for (const cb of state.searchListeners) cb({ resultIndex: 2, resultCount: 7 })
    off()
    for (const cb of state.searchListeners) cb({ resultIndex: 3, resultCount: 7 })
    expect(got).toEqual([{ index: 2, count: 7 }])
    expect(state.searchListeners.size).toBe(0)
    h.dispose()
  })

  it('solo con __NEXO_E2E__ expone el texto del búfer, y lo retira al liberar', () => {
    const quiet = createXtermHandle()
    expect(globalThis.__NEXO_E2E_TERMS__).toBeUndefined()
    quiet.dispose()
    globalThis.__NEXO_E2E__ = true
    try {
      const h = createXtermHandle()
      expect(globalThis.__NEXO_E2E_TERMS__?.map((t) => t.text())).toEqual(['línea 0\nlínea 1'])
      expect(globalThis.__NEXO_E2E_TERMS__?.map((t) => [t.cols, t.rows])).toEqual([[80, 24]])
      h.dispose()
      expect(globalThis.__NEXO_E2E_TERMS__).toEqual([])
    } finally {
      globalThis.__NEXO_E2E__ = undefined
      globalThis.__NEXO_E2E_TERMS__ = undefined
    }
  })

  it('abre la terminal una sola vez y reubica su elemento', () => {
    const h = createXtermHandle()
    const a = document.createElement('div')
    const b = document.createElement('div')
    h.mount(a)
    h.mount(b)
    expect(a.contains(h.element)).toBe(false)
    expect(b.contains(h.element)).toBe(true)
    h.unmount()
    expect(b.contains(h.element)).toBe(false)
  })

  it('carga WebGL al activarlo y lo libera al desactivarlo', () => {
    const h = createXtermHandle()
    h.setWebgl(true) // sin abrir todavía: no hace nada
    expect(h.webglActive).toBe(false)
    h.mount(document.createElement('div'))
    h.setWebgl(true)
    h.setWebgl(true)
    expect(h.webglActive).toBe(true)
    expect(state.webglInstances).toHaveLength(1)
    h.setWebgl(false)
    expect(h.webglActive).toBe(false)
    expect(state.webglInstances[0]?.dispose).toHaveBeenCalledTimes(1)
    h.setWebgl(true)
    expect(state.webglInstances).toHaveLength(2)
  })

  it('si WebGL falla al crearse se queda con el renderer DOM sin romper', () => {
    state.webglThrows = true
    const h = createXtermHandle()
    h.mount(document.createElement('div'))
    expect(() => h.setWebgl(true)).not.toThrow()
    expect(h.webglActive).toBe(false)
  })

  it('si se pierde el contexto WebGL cae al renderer DOM', () => {
    const h = createXtermHandle()
    h.mount(document.createElement('div'))
    h.setWebgl(true)
    state.webglInstances[0]?.lose()
    expect(h.webglActive).toBe(false)
    expect(state.webglInstances[0]?.dispose).toHaveBeenCalled()
    // y se puede volver a intentar
    h.setWebgl(true)
    expect(h.webglActive).toBe(true)
  })

  it('vuelve a ajustar al cargar WebGL, al soltarlo y al perder el contexto (la celda cambia de medida)', () => {
    const h = createXtermHandle()
    Object.defineProperty(h.element, 'clientWidth', { value: 500 })
    Object.defineProperty(h.element, 'clientHeight', { value: 300 })
    h.mount(document.createElement('div'))
    h.setWebgl(true)
    expect(state.fits).toBe(1)
    h.setWebgl(false)
    expect(state.fits).toBe(2)
    h.setWebgl(true)
    state.webglInstances[1]?.lose()
    expect(state.fits).toBe(4)
    h.setWebgl(false) // ya sin WebGL: nada que reajustar
    expect(state.fits).toBe(4)
    h.dispose()
    expect(state.fits).toBe(4)
  })

  it('vuelve a medir y ajustar al cargar fuentes y al cambiar de escala, y deja de oír al liberar', () => {
    const fontListeners = new Set<() => void>()
    const mediaListeners = new Set<() => void>()
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: new Promise(() => {}),
        addEventListener: (_t: string, cb: () => void) => fontListeners.add(cb),
        removeEventListener: (_t: string, cb: () => void) => fontListeners.delete(cb),
      },
    })
    window.matchMedia = ((_q: string) => ({
      addEventListener: (_t: string, cb: () => void) => mediaListeners.add(cb),
      removeEventListener: (_t: string, cb: () => void) => mediaListeners.delete(cb),
    })) as unknown as typeof window.matchMedia
    try {
      const h = createXtermHandle()
      Object.defineProperty(h.element, 'clientWidth', { value: 500 })
      Object.defineProperty(h.element, 'clientHeight', { value: 300 })
      h.mount(document.createElement('div'))
      const term = state.terminals[0] as { options: { fontFamily: string } }
      const family = term.options.fontFamily
      for (const cb of [...fontListeners]) cb()
      expect(state.fits).toBe(1)
      expect(term.options.fontFamily).toBe(family)
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1.5 })
      for (const cb of [...mediaListeners]) cb()
      expect(state.fits).toBe(2)
      expect(term.options.fontFamily).toBe(family)
      h.dispose()
      expect(fontListeners.size).toBe(0)
      expect(mediaListeners.size).toBe(0)
    } finally {
      Reflect.deleteProperty(document, 'fonts')
      Reflect.deleteProperty(window, 'matchMedia')
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 })
    }
  })

  it('fit devuelve undefined si el contenedor no tiene tamaño', () => {
    const h = createXtermHandle()
    expect(h.fit()).toBeUndefined()
    h.mount(document.createElement('div'))
    expect(h.fit()).toBeUndefined() // jsdom: clientWidth = 0
  })

  it('búsqueda, avisos, escritura y datos', () => {
    const h = createXtermHandle()
    expect(h.find('', 'next')).toBe(false)
    expect(h.find('si', 'next')).toBe(true)
    expect(h.find('si', 'prev')).toBe(true)
    h.clearSearch()
    h.notice('hola\x1b[31m')
    const term = state.terminals[0] as { written: string[]; dataCb?: (d: string) => void }
    expect(term.written[0]).not.toContain('\x1b[31m')
    const got: string[] = []
    h.onData((d) => got.push(d))
    h.onResize(() => {})
    term.dataCb?.('x')
    expect(got).toEqual(['x'])
    const done = vi.fn()
    h.write('abc', done)
    expect(done).toHaveBeenCalled()
    h.focus()
    h.reset()
    expect(h.cols).toBe(80)
    expect(h.rows).toBe(24)
    h.dispose()
  })
})
