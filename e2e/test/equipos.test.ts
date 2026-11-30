import { describe, expect, it } from 'vitest'
import { ciMatrix, comboFor, fullMatrix, matrix } from '../equipos.ts'

describe('matriz de equipos (issue #85)', () => {
  it('un 1920x1080 al 125 % da 1536x864 con DSF 1,25 y al 150 % 1280x720 con DSF 1,5', () => {
    const m = { width: 1920, height: 1080, scales: [1] }
    expect(comboFor(m, 1.25)).toMatchObject({ width: 1536, height: 864, dsf: 1.25 })
    expect(comboFor(m, 1.5)).toMatchObject({ width: 1280, height: 720, dsf: 1.5 })
  })

  it('el zoom del navegador reduce el tamaño CSS y multiplica el DSF', () => {
    const c = comboFor({ width: 1920, height: 1080, scales: [1] }, 1, 1.5)
    expect(c).toMatchObject({ width: 1280, height: 720, dsf: 1.5, zoom: 1.5 })
    expect(c.name).toBe('1920x1080-zoom150')
  })

  it('el tamaño CSS es siempre entero y los nombres no se repiten', () => {
    for (const list of [fullMatrix(), ciMatrix()]) {
      for (const c of list) {
        expect(Number.isInteger(c.width)).toBe(true)
        expect(Number.isInteger(c.height)).toBe(true)
        expect(c.dsf).toBeGreaterThanOrEqual(1)
      }
      expect(new Set(list.map((c) => c.name)).size).toBe(list.length)
    }
  })

  it('la matriz cubre el mínimo de Tauri, la media pantalla y las ultrapanorámicas', () => {
    const sizes = fullMatrix().map((c) => `${c.width}x${c.height}`)
    for (const s of ['480x360', '683x728', '960x1040', '3440x1440', '1536x864', '1280x720']) {
      expect(sizes).toContain(s)
    }
    // Todo el subconjunto del CI forma parte de la matriz completa.
    const names = new Set(fullMatrix().map((c) => c.name))
    for (const c of ciMatrix()) expect(names.has(c.name)).toBe(true)
  })

  it('NEXO_EQUIPOS=completo elige la matriz completa y cualquier otro valor, el subconjunto', () => {
    expect(matrix('completo').length).toBe(fullMatrix().length)
    expect(matrix(undefined).length).toBe(ciMatrix().length)
    expect(matrix('x').length).toBeLessThan(fullMatrix().length)
  })
})
