import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { AbsolutePath, CredentialSecret, SettingsView } from './settings.ts'

const segment = fc.stringMatching(/^[A-Za-z0-9 ._ñáé-]{1,20}$/)

describe('settings (propiedades)', () => {
  it('toda ruta POSIX o de Windows absoluta y limpia se acepta', () => {
    fc.assert(
      fc.property(fc.array(segment, { maxLength: 8 }), fc.boolean(), (parts, windows) => {
        const path = windows ? `C:\\${parts.join('\\')}` : `/${parts.join('/')}`
        expect(AbsolutePath.safeParse(path).success).toBe(true)
      }),
    )
  })

  it('ninguna ruta relativa se acepta', () => {
    fc.assert(
      fc.property(fc.array(segment, { minLength: 1, maxLength: 8 }), (parts) => {
        const path = parts.join('/')
        fc.pre(!/^[A-Za-z]:[\\/]/.test(path))
        expect(AbsolutePath.safeParse(path).success).toBe(false)
      }),
    )
  })

  it('una ruta con un carácter de control nunca se acepta', () => {
    fc.assert(
      fc.property(segment, fc.integer({ min: 0, max: 0x1f }), (s, code) => {
        expect(AbsolutePath.safeParse(`/${s}${String.fromCharCode(code)}`).success).toBe(false)
      }),
    )
  })

  it('las credenciales son ASCII imprimible sin espacios y de 8 a 4096 caracteres', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 0, maxLength: 64 }), (s) => {
        const valid = s.length >= 8 && /^[\x21-\x7e]+$/.test(s)
        expect(CredentialSecret.safeParse(s).success).toBe(valid)
      }),
    )
  })

  it('la vista de ajustes es estricta', () => {
    const view = {
      defaultCwd: '/home/ana',
      defaultCwdSource: 'system',
      systemDefaultCwd: '/home/ana',
      platform: 'linux',
      credentials: { claudeOAuthToken: false, anthropicApiKey: false },
    }
    expect(SettingsView.safeParse(view).success).toBe(true)
    expect(
      SettingsView.safeParse({ ...view, credentials: { claudeOAuthToken: 'sk-ant-x' } }).success,
    ).toBe(false)
    expect(SettingsView.safeParse({ ...view, token: 'x' }).success).toBe(false)
  })
})
