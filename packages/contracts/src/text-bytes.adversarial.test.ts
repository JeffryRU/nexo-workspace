import { afterEach, describe, expect, it, vi } from 'vitest'
import { boundedBytes, countFrom, fitsUtf8Bytes, utf8ByteLength } from './text.ts'

/** `encodeInto` se llama por tramos de 16 Ki unidades: los cortes entre tramos son el borde delicado. */
const CHUNK = 16 * 1024

describe('utf8ByteLength (adversarial)', () => {
  it('un par sustituto justo en el corte entre tramos cuenta 4 bytes, no 3 + 3', () => {
    for (const before of [CHUNK - 2, CHUNK - 1, CHUNK, 2 * CHUNK - 1]) {
      const value = `ñ${'a'.repeat(before - 1)}😀z`
      expect(utf8ByteLength(value)).toBe(countFrom(value, 0))
      expect(utf8ByteLength(value)).toBe(2 + (before - 1) + 4 + 1)
    }
  })

  it('sustitutos sueltos en el corte entre tramos cuentan 3 cada uno', () => {
    for (const lone of ['\ud800', '\udc00']) {
      const value = `ñ${'a'.repeat(CHUNK - 2)}${lone}${lone}b`
      expect(utf8ByteLength(value)).toBe(countFrom(value, 0))
    }
    const highs = '\ud83d'.repeat(3 * CHUNK + 5)
    expect(utf8ByteLength(highs)).toBe(3 * highs.length)
  })

  it('textos enormes (8 MiB) en ASCII, no ASCII y mezclados dan lo mismo que el bucle', () => {
    const ascii = 'x'.repeat(8 * 1024 * 1024)
    expect(utf8ByteLength(ascii)).toBe(ascii.length)
    const mixed = `${'línea con acentos y 😀 '.repeat(200_000)}`
    expect(utf8ByteLength(mixed)).toBe(countFrom(mixed, 0))
    const lateNonAscii = `${'a'.repeat(5_000_000)}ñ`
    expect(utf8ByteLength(lateNonAscii)).toBe(5_000_002)
  })

  it('fitsUtf8Bytes decide por la longitud sin contar cuando basta', () => {
    expect(fitsUtf8Bytes('', 0)).toBe(true)
    expect(fitsUtf8Bytes('a', 0)).toBe(false)
    expect(fitsUtf8Bytes('€', 2)).toBe(false)
    expect(fitsUtf8Bytes('€', 3)).toBe(true)
    expect(fitsUtf8Bytes('😀', 3)).toBe(false)
    expect(fitsUtf8Bytes('😀', 4)).toBe(true)
    expect(fitsUtf8Bytes('ñ'.repeat(10), 19)).toBe(false)
    expect(fitsUtf8Bytes('ñ'.repeat(10), 20)).toBe(true)
  })

  it('boundedBytes sigue rechazando por bytes lo que cabe por unidades', () => {
    const schema = boundedBytes(8)
    expect(schema.safeParse('ñññn').success).toBe(true)
    expect(schema.safeParse('ññññn').success).toBe(false)
    expect(schema.safeParse('€€€').success).toBe(false)
  })
})

describe('utf8ByteLength sin TextEncoder', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('cae al bucle y da lo mismo', async () => {
    vi.stubGlobal('TextEncoder', undefined)
    vi.resetModules()
    const fallback = await import('./text.ts')
    for (const value of ['', 'abc', 'ñ€😀', '\ud800x\udc00', `${'a'.repeat(CHUNK)}😀`]) {
      expect(fallback.utf8ByteLength(value)).toBe(countFrom(value, 0))
    }
  })
})
