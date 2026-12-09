import { describe, expect, it } from 'vitest'
import { es, format, plural } from './es.ts'

describe('i18n/es', () => {
  it('define el nombre de la app', () => {
    expect(es.appName).toBe('Nexo Workspace')
  })

  it('format sustituye marcadores y deja los desconocidos', () => {
    expect(format('código {code} {otro}', { code: 3 })).toBe('código 3 {otro}')
  })

  it('format no interpreta HTML', () => {
    expect(format('{x}', { x: '<img onerror=1>' })).toBe('<img onerror=1>')
  })

  it('plural elige la forma según el número y no deja «(s)» en los textos', () => {
    expect(plural(es.attention.pendingCount, 1)).toBe('1 pendiente')
    expect(plural(es.attention.pendingCount, 0)).toBe('0 pendientes')
    expect(plural(es.agent.pendingCount, 3)).toBe('3 pendientes de tu respuesta')
    expect(JSON.stringify(es)).not.toMatch(/\((s|es)\)/)
  })

  it('plural con números raros nunca lanza y usa la forma plural', () => {
    for (const n of [Number.NaN, 1.5, Number.POSITIVE_INFINITY, 0]) {
      expect(plural({ one: 'uno', other: 'varios {count}' }, n)).toMatch(/^varios /)
    }
  })
})
