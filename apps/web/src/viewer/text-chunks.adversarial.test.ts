import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { chunkLines } from './text-chunks.ts'

const SCALE = Math.max(1, Number(process.env.NEXO_TEST_TIMEOUT_SCALE ?? '1') || 1)

describe('tramos de líneas: entradas hostiles', () => {
  it('unidos, los tramos son exactamente el original y ninguno pasa de N líneas', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: fc.constantFrom('a', '\n', '\r', ' ', 'ñ', ' ', '😀'), maxLength: 400 }),
        fc.integer({ min: -3, max: 20 }),
        (text, n) => {
          const chunks = chunkLines(text, n)
          expect(chunks.map((c) => c.text).join('')).toBe(text)
          const size = Math.max(1, n)
          for (const [i, c] of chunks.entries()) {
            const breaks = c.text.split('\n').length - 1
            expect(breaks).toBeLessThanOrEqual(size)
            // Todos salvo el último acaban en salto de línea.
            if (i < chunks.length - 1) expect(c.text.endsWith('\n')).toBe(true)
          }
        },
      ),
      { numRuns: 300 },
    )
  })

  it('un millón de caracteres sin saltos ni con un salto por carácter no cuelgan', () => {
    const t = performance.now()
    expect(chunkLines('x'.repeat(1_000_000))).toHaveLength(1)
    expect(chunkLines('\n'.repeat(1_000_000)).length).toBe(2500)
    expect(performance.now() - t).toBeLessThan(2000 * SCALE)
  })

  it('un tamaño de tramo no numérico se trata como 1', () => {
    expect(chunkLines('a\nb', Number.NaN)).toHaveLength(2)
  })
})
