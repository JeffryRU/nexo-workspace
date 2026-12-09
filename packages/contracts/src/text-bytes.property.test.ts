import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { countFrom, fitsUtf8Bytes, utf8ByteLength } from './text.ts'

/** Texto con cualquier unidad UTF-16: pares sustitutos y también sustitutos sueltos. */
const units = fc
  .array(
    fc.oneof(
      fc.integer({ min: 0, max: 0x7f }),
      fc.integer({ min: 0x80, max: 0x7ff }),
      fc.integer({ min: 0xd800, max: 0xdfff }),
      fc.integer({ min: 0, max: 0xffff }),
    ),
    { maxLength: 300 },
  )
  .map((codes) => String.fromCharCode(...codes))

/** Referencia independiente: `TextEncoder` codifica cada sustituto suelto como U+FFFD (3 bytes). */
type Encoder = { encode(value: string): Uint8Array }
const Native = (globalThis as { TextEncoder?: new () => Encoder }).TextEncoder as new () => Encoder
const reference = (value: string) => new Native().encode(value).length

describe('utf8ByteLength (propiedades)', () => {
  it('coincide con TextEncoder y con el bucle carácter a carácter', () => {
    fc.assert(
      fc.property(units, (value) => {
        expect(utf8ByteLength(value)).toBe(reference(value))
        expect(countFrom(value, 0)).toBe(reference(value))
      }),
      { numRuns: 500 },
    )
  })

  it('es aditiva salvo cuando el corte parte un par sustituto', () => {
    fc.assert(
      fc.property(units, units, (a, b) => {
        const splitsPair =
          a.length > 0 && b.length > 0 && /[\ud800-\udbff]$/.test(a) && /^[\udc00-\udfff]/.test(b)
        const sum = utf8ByteLength(a) + utf8ByteLength(b)
        expect(utf8ByteLength(a + b)).toBe(splitsPair ? sum - 2 : sum)
      }),
      { numRuns: 300 },
    )
  })

  it('fitsUtf8Bytes equivale a comparar la longitud exacta', () => {
    fc.assert(
      fc.property(units, fc.integer({ min: 0, max: 1000 }), (value, max) => {
        expect(fitsUtf8Bytes(value, max)).toBe(reference(value) <= max)
      }),
      { numRuns: 500 },
    )
  })
})
