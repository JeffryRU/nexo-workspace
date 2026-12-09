import { describe, expect, it } from 'vitest'
import { es } from '../i18n/es.ts'
import { SEARCH_HIGHLIGHT_LIMIT } from '../terminal/search.ts'
import { mountApp } from '../test-app.tsx'
import { type FakeXterm, mkTab, mkWorkspace, snapshotOf } from '../test-helpers.ts'

function openSearch() {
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
}

async function mountSearch() {
  const view = await mountApp(snapshotOf([mkWorkspace('w1', [mkTab('t1', ['p1'])])]))
  openSearch()
  const input = view.container.querySelector('.searchbar input') as HTMLInputElement
  const status = () => view.container.querySelector('.searchbar-status')
  const xterm = () => [...view.xterms.values()][0] as FakeXterm
  const type = (q: string) => {
    input.value = q
    input.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }
  return { ...view, input, status, xterm, type }
}

describe('búsqueda en la terminal', () => {
  it('avisa cuando no hay coincidencias y marca el campo', async () => {
    const h = await mountSearch()
    h.xterm().findResult = false
    h.type('nada')
    expect(h.status()?.textContent).toBe(es.search.noMatches)
    expect(h.input.getAttribute('aria-invalid')).toBe('true')
    expect(h.status()?.getAttribute('aria-live')).toBe('polite')
  })

  it('muestra «n de total» con el recuento de xterm y lo sigue al avanzar', async () => {
    const h = await mountSearch()
    h.type('error')
    h.xterm().emitSearchResults({ index: 0, count: 3 })
    expect(h.status()?.textContent).toBe('1 de 3')
    h.xterm().emitSearchResults({ index: 2, count: 3 })
    expect(h.status()?.textContent).toBe('3 de 3')
    expect(h.input.hasAttribute('aria-invalid')).toBe(false)
  })

  it('con más coincidencias de las que se resaltan, lo dice sin inventar la posición', async () => {
    const h = await mountSearch()
    h.type('a')
    h.xterm().emitSearchResults({ index: -1, count: SEARCH_HIGHLIGHT_LIMIT })
    expect(h.status()?.textContent).toBe(
      `Más de ${SEARCH_HIGHLIGHT_LIMIT.toLocaleString('es')} coincidencias`,
    )
    h.xterm().emitSearchResults({ index: -1, count: 12 })
    expect(h.status()?.textContent).toBe('12 coincidencias')
  })

  it('borrar la consulta limpia el aviso y no busca la cadena vacía', async () => {
    const h = await mountSearch()
    h.xterm().findResult = false
    h.type('x')
    h.type('')
    expect(h.status()?.textContent).toBe('')
    expect(h.input.hasAttribute('aria-invalid')).toBe(false)
    expect(h.xterm().searches).toEqual(['next:x'])
  })
})
