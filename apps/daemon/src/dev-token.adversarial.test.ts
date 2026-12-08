import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseEnv } from './config.ts'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'
const validToken = fc
  .array(fc.constantFrom(...ALPHABET), { minLength: 32, maxLength: 512 })
  .map((chars) => chars.join(''))

describe('NEXO_DEV_TOKEN: entradas hostiles', () => {
  it('cualquier token válido se acepta en desarrollo y nunca fuera de él', () => {
    fc.assert(
      fc.property(validToken, (token) => {
        expect(parseEnv({ NEXO_DEV: '1', NEXO_DEV_TOKEN: token }).devToken).toBe(token)
        expect(() => parseEnv({ NEXO_DEV_TOKEN: token })).toThrow()
      }),
    )
  })

  it.each([
    ['corto', 'a'.repeat(31)],
    ['enorme', 'a'.repeat(513)],
    ['con espacios', `${'a'.repeat(32)} b`],
    ['con salto de línea', `${'a'.repeat(32)}\n`],
    ['con NUL', `${'a'.repeat(32)}\u0000`],
    ['con separador de subprotocolo', `${'a'.repeat(32)},nexo.v1`],
    ['no ASCII', `${'a'.repeat(32)}ñ`],
    ['de un megabyte', 'a'.repeat(1024 * 1024)],
  ])('rechaza un token %s aun en desarrollo', (_name, token) => {
    expect(() => parseEnv({ NEXO_DEV: '1', NEXO_DEV_TOKEN: token })).toThrow(/NEXO_DEV_TOKEN/)
  })

  it('cualquier cadena fuera del patrón se rechaza', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 600 }).filter((s) => s !== '' && !/^[A-Za-z0-9_-]{32,512}$/.test(s)),
        (token) => {
          expect(() => parseEnv({ NEXO_DEV: '1', NEXO_DEV_TOKEN: token })).toThrow()
        },
      ),
    )
  })
})
