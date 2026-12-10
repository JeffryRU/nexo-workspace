import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { FOLDER_ERRORS, isFolderError } from './settings.ts'

describe('isFolderError', () => {
  it('reconoce los dos motivos con INVALID_PARAMS', () => {
    for (const message of Object.values(FOLDER_ERRORS)) {
      expect(isFolderError({ code: 'INVALID_PARAMS', message })).toBe(true)
      expect(isFolderError(Object.assign(new Error(message), { code: 'INVALID_PARAMS' }))).toBe(
        true,
      )
    }
  })

  it('adversarial: otro código, otro mensaje o algo que no es un objeto no cuenta', () => {
    for (const value of [
      null,
      undefined,
      'la ruta debe ser absoluta',
      42,
      { code: 'NOT_FOUND', message: FOLDER_ERRORS.missing },
      { code: 'INVALID_PARAMS', message: `${FOLDER_ERRORS.missing} ` },
      { code: 'INVALID_PARAMS' },
      Object.create(null),
    ]) {
      expect(isFolderError(value)).toBe(false)
    }
  })

  it('con cualquier mensaje solo acepta los motivos exactos', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (code, message) => {
        const known = (Object.values(FOLDER_ERRORS) as string[]).includes(message)
        expect(isFolderError({ code, message })).toBe(code === 'INVALID_PARAMS' && known)
      }),
    )
  })
})
