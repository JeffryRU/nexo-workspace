import { LIMITS, utf8ByteLength } from '@nexo/contracts'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { body, line, splitDelta, TextCarry, truncateUtf8 } from '../src/text.ts'

describe('text', () => {
  it('line colapsa control y espacios y recorta sin partir un par', () => {
    expect(line('  a\n\tb   c\u0000d ', 50)).toBe('a b c�d')
    expect(line('😀😀😀', 3)).toBe('😀')
    expect(line('', 5, 'x')).toBe('x')
    expect(line('\n\n', 5, 'x')).toBe('x')
    expect(line('a b\u0085c', 10)).toBe('a b c')
  })

  it('body limpia y recorta por bytes', () => {
    expect(body('a\u0000b', 100)).toEqual({ text: 'a�b', truncated: false })
    const r = body('é'.repeat(100), 11)
    expect(r.truncated).toBe(true)
    expect(utf8ByteLength(r.text)).toBeLessThanOrEqual(11)
    expect(body('\ud800x', 10)).toEqual({ text: '�x', truncated: false })
  })

  it('splitDelta: los trozos respetan el tope y se concatenan al original', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: 'grapheme', maxLength: 200 }),
        fc.integer({ min: 4, max: 40 }),
        (text, max) => {
          const chunks = splitDelta(text, max)
          expect(chunks.join('')).toBe(text)
          for (const c of chunks) expect(utf8ByteLength(c)).toBeLessThanOrEqual(max)
        },
      ),
    )
    expect(splitDelta('')).toEqual([])
    expect(splitDelta('hola')).toEqual(['hola'])
    const big = 'é'.repeat(LIMITS.maxDeltaBytes)
    const chunks = splitDelta(big)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.join('')).toBe(big)
  })

  it('TextCarry: cualquier partición equivale al texto completo', () => {
    fc.assert(
      fc.property(
        fc.string({ unit: 'binary', maxLength: 60 }),
        fc.array(fc.nat(60), { maxLength: 8 }),
        (text, cuts) => {
          const carry = new TextCarry()
          const points = [...new Set(cuts.map((c) => c % (text.length + 1)))].sort((a, b) => a - b)
          let out = ''
          let last = 0
          for (const p of [...points, text.length]) {
            out += carry.push(text.slice(last, p))
            last = p
          }
          out += carry.flush()
          const whole = new TextCarry()
          const expected = whole.push(text) + whole.flush()
          expect(out).toBe(expected)
        },
      ),
    )
  })

  it('TextCarry retiene un sustituto alto suelto hasta el siguiente trozo', () => {
    const carry = new TextCarry()
    expect(carry.push('a\ud83d')).toBe('a')
    expect(carry.push('\ude00b')).toBe('😀b')
    expect(carry.push('\ud83d')).toBe('')
    expect(carry.flush()).toBe('\ud83d')
    expect(carry.flush()).toBe('')
  })

  it('truncateUtf8 recorta sin partir un carácter y dice si se perdió algo', () => {
    expect(truncateUtf8('hola', 10)).toEqual({ text: 'hola', truncated: false })
    expect(truncateUtf8('😀😀', 5)).toEqual({ text: '😀', truncated: true })
    expect(truncateUtf8('ñandú', 3)).toEqual({ text: 'ña', truncated: true })
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', maxLength: 100 }), fc.nat(120), (text, max) => {
        const r = truncateUtf8(text, max)
        expect(utf8ByteLength(r.text)).toBeLessThanOrEqual(Math.max(max, 0))
        expect(text.startsWith(r.text)).toBe(true)
        expect(r.truncated).toBe(r.text !== text)
      }),
    )
  })
})
