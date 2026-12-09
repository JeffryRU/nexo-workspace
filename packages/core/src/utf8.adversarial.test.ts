import { utf8ByteLength } from '@nexo/contracts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  countedPrefix,
  indexAfterBytesCounted,
  indexOfSuffixWithin,
  skipBytes,
  splitSized,
} from './utf8.ts'

describe('utf8 de core (adversarial)', () => {
  it('el corte de encodeInto cae dentro de un par: se incluye entero o se deja fuera, nunca a medias', () => {
    // Con `from` en «ñ» y tope de N bytes, el tramo que se codifica son N unidades: el par queda partido en el corte.
    for (const max of [4, 5, 6, 7, 8, 64, 1000]) {
      for (let pad = 0; pad < 6; pad++) {
        const s = `ñ${'a'.repeat(pad)}😀😀b`
        for (let from = 0; from <= 1; from++) {
          expect(indexAfterBytesCounted(s, from, max)).toEqual(countedPrefix(s, from, 0, max))
        }
      }
    }
  })

  it('topes por encima del búfer de encodeInto (1 MiB) usan el bucle y dan lo mismo', () => {
    const s = `ñ${'xy€'.repeat(600_000)}`
    const max = 1024 * 1024 + 3
    expect(indexAfterBytesCounted(s, 0, max)).toEqual(countedPrefix(s, 0, 0, max))
    const { index, skipped } = skipBytes(s, max)
    expect(skipped).toBe(utf8ByteLength(s.slice(0, index)))
    expect(skipped).toBeGreaterThanOrEqual(max)
  })

  it('ráfaga de 16 MiB no ASCII: trozos exactos y sin perder nada', () => {
    const s = 'ñ€😀'.repeat(1_500_000)
    const pieces = splitSized(s, 64 * 1024)
    let total = 0
    let joined = 0
    for (const piece of pieces) {
      total += piece.bytes
      joined += piece.text.length
      expect(piece.bytes).toBeLessThanOrEqual(64 * 1024)
    }
    expect(joined).toBe(s.length)
    expect(total).toBe(utf8ByteLength(s))
  })

  it('sufijos ASCII, no ASCII y vacíos', () => {
    expect(indexOfSuffixWithin('', 0)).toBe(0)
    expect(indexOfSuffixWithin('abc', 0)).toBe(3)
    expect(indexOfSuffixWithin('abc', 9)).toBe(0)
    expect(indexOfSuffixWithin(`ñ${'a'.repeat(10)}`, 10)).toBe(1)
    expect(indexOfSuffixWithin(`${'a'.repeat(10)}ñ`, 10)).toBe(2)
    expect(indexOfSuffixWithin('😀😀', 4)).toBe(2)
    expect(indexOfSuffixWithin('😀😀', 3)).toBe(4)
  })

  it('desde más allá del final no avanza ni cuenta', () => {
    expect(indexAfterBytesCounted('abc', 3, 10)).toEqual([3, 0])
    expect(indexAfterBytesCounted('abc', 9, 10)).toEqual([9, 0])
    expect(skipBytes('', 5)).toEqual({ index: 0, skipped: 0 })
  })
})

describe('utf8 de core sin TextEncoder', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('cae al bucle y da lo mismo', async () => {
    vi.stubGlobal('TextEncoder', undefined)
    vi.resetModules()
    const fallback = await import('./utf8.ts')
    for (const s of ['', 'abc', 'ñ€😀ab', '\ud800x\udc00', `${'a'.repeat(50)}😀😀`]) {
      for (const max of [0, 1, 3, 4, 7, 100]) {
        expect(fallback.indexAfterBytesCounted(s, 0, max)).toEqual(countedPrefix(s, 0, 0, max))
        expect(fallback.skipBytes(s, max)).toEqual(skipBytes(s, max))
      }
    }
  })
})
