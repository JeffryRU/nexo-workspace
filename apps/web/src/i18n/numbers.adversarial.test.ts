import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { formatBytes, formatCost, formatDuration, formatNumber, formatTokens } from './numbers.ts'

describe('cifras: entradas hostiles', () => {
  const formatters = [formatNumber, formatTokens, formatCost, formatBytes, formatDuration]

  it('NaN, infinitos y negativos dan cero, nunca «NaN» ni «∞»', () => {
    for (const f of formatters) {
      for (const bad of [Number.NaN, -1, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
        const out = f(bad)
        expect(out).not.toMatch(/NaN|∞|-/)
        expect(out).toMatch(/^0/)
      }
    }
  })

  it('para cualquier número, el resultado es corto y sin punto decimal inglés', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e15, noNaN: true }), (n) => {
        for (const f of [formatTokens, formatCost, formatBytes, formatDuration]) {
          const out = f(n)
          expect(out.length).toBeLessThan(40)
          expect(out).not.toMatch(/\d\.\d{1,2}(?!\d)/)
        }
        // Las duraciones nunca dicen «60 s».
        expect(formatDuration(n)).not.toMatch(/(^|\D)60 s$/)
      }),
      { numRuns: 300 },
    )
  })
})
