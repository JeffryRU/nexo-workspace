import fc from 'fast-check'
import { createRoot, createSignal } from 'solid-js'
import { describe, expect, it } from 'vitest'
import { createViewerHistory, useViewerHistoryTracking, viewerPaths } from './history.ts'

describe('pila «Atrás» del visor', () => {
  it('apila el archivo anterior y volver atrás no apila nada', () => {
    const h = createViewerHistory()
    h.record('v', undefined, '/a')
    expect(h.canGoBack('v')).toBe(false)
    h.record('v', '/a', '/b')
    h.record('v', '/b', '/c')
    expect(h.back('v')).toBe('/b')
    h.record('v', '/c', '/b')
    expect(h.back('v')).toBe('/a')
    h.record('v', '/b', '/a')
    expect(h.canGoBack('v')).toBe(false)
    expect(h.back('v')).toBeUndefined()
  })

  it('cada visor tiene su pila y cerrar uno la olvida', () => {
    const h = createViewerHistory()
    h.record('v1', '/a', '/b')
    expect(h.canGoBack('v2')).toBe(false)
    h.forget('v1')
    expect(h.canGoBack('v1')).toBe(false)
  })

  it('si volver atrás falla, el archivo vuelve a la pila', () => {
    const h = createViewerHistory()
    h.record('v', '/a', '/b')
    const previous = h.back('v') as string
    h.restore('v', previous)
    expect(h.back('v')).toBe('/a')
  })

  it('adversarial: un cambio que no es la vuelta esperada sí se apila y la pila tiene tope', () => {
    const h = createViewerHistory(3)
    h.record('v', '/a', '/b')
    h.back('v') // vuelve a /a…
    h.record('v', '/b', '/z') // …pero un agente abre /z antes de que llegue
    expect(h.back('v')).toBe('/b')
    for (let i = 0; i < 10; i++) h.record('v', `/${i}`, `/${i + 1}`)
    const seen: string[] = []
    for (let p = h.back('v'); p !== undefined; p = h.back('v')) seen.push(p)
    expect(seen).toEqual(['/9', '/8', '/7'])
  })

  it('con cualquier secuencia de archivos nunca pasa del tope ni apila dos veces seguidas el mismo', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('/a', '/b', '/c', undefined), { maxLength: 80 }),
        (paths) => {
          const h = createViewerHistory(10)
          let prev: string | undefined
          for (const p of paths) {
            h.record('v', prev, p)
            prev = p
          }
          const out: string[] = []
          for (let x = h.back('v'); x !== undefined; x = h.back('v')) out.push(x)
          expect(out.length).toBeLessThanOrEqual(10)
          for (let i = 1; i < out.length; i++) expect(out[i]).not.toBe(out[i - 1])
        },
      ),
    )
  })

  it('el seguimiento del estado apunta los cambios de cada visor y olvida los cerrados', () => {
    const viewer = (id: string, viewerPath?: string) => ({
      tabs: [{ panes: [{ id, kind: 'viewer', ...(viewerPath ? { viewerPath } : {}) }] }],
    })
    const h = createViewerHistory()
    const [ws, setWs] = createSignal<ReturnType<typeof viewer>[]>([
      viewer('v', '/a'),
      { tabs: [{ panes: [{ id: 't', kind: 'terminal' }] }] },
    ])
    const dispose = createRoot((d) => {
      useViewerHistoryTracking(h, ws)
      return d
    })
    setWs([viewer('v', '/b')])
    expect(h.canGoBack('v')).toBe(true)
    setWs([])
    expect(h.canGoBack('v')).toBe(false)
    dispose()
    expect(viewerPaths([viewer('x')]).get('x')).toBeUndefined()
  })
})
