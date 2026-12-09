import { utf8ByteLength } from '@nexo/contracts'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  countedPrefix,
  indexAfterBytesCounted,
  indexOfSuffixWithin,
  skipBytes,
  splitSized,
} from './utf8.ts'

/** Unidades UTF-16 cualesquiera, con tramos ASCII largos (el caso real) y sustitutos sueltos o en par. */
const text = fc
  .array(
    fc.oneof(
      fc.string({ unit: fc.constantFrom('a', 'b', '\n', '\x1b'), minLength: 1, maxLength: 40 }),
      fc.integer({ min: 0x80, max: 0x7ff }).map((c) => String.fromCharCode(c)),
      fc.integer({ min: 0x800, max: 0xffff }).map((c) => String.fromCharCode(c)),
      fc.constantFrom('😀', '𝔘', '\ud800', '\udc00'),
    ),
    { maxLength: 60 },
  )
  .map((parts) => parts.join(''))

const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff
/** ¿`i` está entre las dos mitades de un par? */
const insidePair = (s: string, i: number) =>
  i > 0 && i < s.length && isHigh(s.charCodeAt(i - 1)) && isLow(s.charCodeAt(i))

describe('utf8 de core (propiedades): los atajos dan lo mismo que el bucle', () => {
  it('indexAfterBytesCounted coincide con el bucle de referencia', () => {
    fc.assert(
      fc.property(text, fc.nat(), fc.integer({ min: 0, max: 200 }), (s, rawFrom, max) => {
        const from = s.length === 0 ? 0 : rawFrom % (s.length + 1)
        if (insidePair(s, from)) return
        const [index, bytes] = indexAfterBytesCounted(s, from, max)
        expect([index, bytes]).toEqual(countedPrefix(s, from, 0, max))
        expect(bytes).toBe(utf8ByteLength(s.slice(from, index)))
        expect(insidePair(s, index)).toBe(false)
      }),
      { numRuns: 500 },
    )
  })

  it('skipBytes salta al menos lo pedido y como mucho un carácter de más', () => {
    fc.assert(
      fc.property(text, fc.integer({ min: 0, max: 300 }), (s, skip) => {
        const { index, skipped } = skipBytes(s, skip)
        expect(skipped).toBe(utf8ByteLength(s.slice(0, index)))
        expect(insidePair(s, index)).toBe(false)
        if (index < s.length) {
          expect(skipped).toBeGreaterThanOrEqual(skip)
          expect(skipped - skip).toBeLessThan(4)
        } else expect(skipped).toBe(utf8ByteLength(s))
      }),
      { numRuns: 500 },
    )
  })

  it('indexOfSuffixWithin da el sufijo más largo que cabe', () => {
    fc.assert(
      fc.property(text, fc.integer({ min: 0, max: 200 }), (s, max) => {
        const from = indexOfSuffixWithin(s, max)
        expect(utf8ByteLength(s.slice(from))).toBeLessThanOrEqual(max)
        expect(insidePair(s, from)).toBe(false)
        if (from > 0) {
          const step =
            from >= 2 && isLow(s.charCodeAt(from - 1)) && isHigh(s.charCodeAt(from - 2)) ? 2 : 1
          expect(utf8ByteLength(s.slice(from - step))).toBeGreaterThan(max)
        }
      }),
      { numRuns: 500 },
    )
  })

  it('splitSized reconstruye el texto, respeta el máximo y declara el tamaño exacto de cada trozo', () => {
    fc.assert(
      fc.property(text, fc.integer({ min: 4, max: 64 }), (s, max) => {
        const pieces = splitSized(s, max)
        expect(pieces.map((p) => p.text).join('')).toBe(s)
        for (const piece of pieces) {
          expect(piece.bytes).toBe(utf8ByteLength(piece.text))
          expect(piece.bytes).toBeLessThanOrEqual(max)
          expect(piece.text.length).toBeGreaterThan(0)
        }
        // Cada corte es el mayor posible: el siguiente carácter ya no cabía.
        for (let i = 0; i + 1 < pieces.length; i++) {
          const next = pieces[i + 1] as { text: string }
          const first = next.text.codePointAt(0) as number
          const extra = utf8ByteLength(String.fromCodePoint(first))
          expect((pieces[i] as { bytes: number }).bytes + extra).toBeGreaterThan(max)
        }
      }),
      { numRuns: 500 },
    )
  })
})
