import { describe, expect, it } from 'vitest'
import { es } from '../i18n/es.ts'
import { mountApp } from '../test-app.tsx'
import { type FakeXterm, mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

const ctrlShiftF = () =>
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'F',
      code: 'KeyF',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }),
  )

async function mountSearch() {
  const view = await mountApp(snapshotOf([mkWorkspace('w1', [mkTab('t1', ['p1'])])]))
  ctrlShiftF()
  const input = () => view.container.querySelector('.searchbar input') as HTMLInputElement | null
  const status = () => view.container.querySelector('.searchbar-status')
  const xterm = [...view.xterms.values()][0] as FakeXterm
  const type = (q: string) => {
    const i = input() as HTMLInputElement
    i.value = q
    i.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }
  return { ...view, input, status, xterm, type }
}

describe('búsqueda en la terminal: entradas hostiles', () => {
  it('recuentos absurdos (negativos, NaN, enormes) no muestran posiciones inventadas', async () => {
    const h = await mountSearch()
    h.type('x')
    h.xterm.emitSearchResults({ index: -5, count: 0 })
    expect(h.status()?.textContent).toBe(es.search.noMatches)
    h.xterm.emitSearchResults({ index: Number.NaN, count: Number.NaN })
    expect(h.status()?.textContent).not.toContain('NaN')
    h.xterm.emitSearchResults({ index: 5, count: 3 })
    expect(h.status()?.textContent).toBe('3 coincidencias')
    h.xterm.emitSearchResults({ index: 10, count: 1e12 })
    expect(h.status()?.textContent).toMatch(/^Más de/)
  })

  it('al cerrar la búsqueda deja de escuchar: un recuento tardío no la reabre ni falla', async () => {
    const h = await mountSearch()
    h.type('x')
    expect(h.xterm.searchListeners.size).toBe(1)
    ;(h.input() as HTMLInputElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    expect(h.input()).toBeNull()
    expect(h.xterm.searchListeners.size).toBe(0)
    expect(() => h.xterm.emitSearchResults({ index: 0, count: 1 })).not.toThrow()
    ctrlShiftF()
    expect(h.status()?.textContent ?? '').toBe('')
  })

  it('una consulta enorme o con metacaracteres se pasa tal cual y el aviso sigue siendo corto', async () => {
    const h = await mountSearch()
    h.xterm.findResult = false
    const q = `${'.*('.repeat(30_000)}‮`
    h.type(q)
    expect(h.xterm.searches.at(-1)).toBe(`next:${q}`)
    expect(h.status()?.textContent).toBe(es.search.noMatches)
  })
})
