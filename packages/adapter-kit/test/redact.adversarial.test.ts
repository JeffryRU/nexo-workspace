import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createSecretRedactor, redactEnv } from '../src/redact.ts'

describe('redact adversarial', () => {
  it('un secreto que contiene a otro se tacha entero (primero el más largo)', () => {
    const short = 'abcdefgh12'
    const long = `${short}-mucho-mas-largo`
    const r = createSecretRedactor({ A_TOKEN: short, B_TOKEN: long })
    expect(r.scrub(`x ${long} y`)).toBe('x [REDACTED] y')
    expect(r.scrub(`x ${short} y`)).toBe('x [REDACTED] y')
  })

  it('un secreto literal nunca sobrevive, esté donde esté', () => {
    // Sin mayúsculas ni corchetes: así la máscara («[REDACTED]») no puede formar el secreto con lo que la rodea.
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9_.-]{8,40}$/),
        fc.string({ maxLength: 200 }),
        fc.string({ maxLength: 200 }),
        (secret, before, after) => {
          const r = createSecretRedactor({ MI_SECRET: secret })
          expect(r.scrub(before + secret + after)).not.toContain(secret)
          expect(r.redact(before + secret + after)).not.toContain(secret)
        },
      ),
    )
  })

  it('textos hostiles no tardan: sin retroceso catastrófico en los patrones', () => {
    const r = createSecretRedactor({})
    const hostile = [
      `authorization=${'a'.repeat(8000)}`,
      `${'bearer '.repeat(1200)}`,
      `token${' '.repeat(8000)}=`,
      `eyJ${'a'.repeat(4000)}.${'b'.repeat(4000)}`,
      'sk-'.repeat(2700),
    ]
    const start = performance.now()
    for (const text of hostile) r.redact(text)
    expect(performance.now() - start).toBeLessThan(2000)
  })

  it('claves raras del entorno no contaminan el resultado de redactEnv', () => {
    const env = JSON.parse(
      '{"__proto__":{"x":"y"},"API_KEY":"secreto-largo-1","SAFE":"ok"}',
    ) as Record<string, string>
    const out = redactEnv(env)
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(out).toEqual({ API_KEY: '[REDACTED]', SAFE: 'ok' })
  })

  it('muchas credenciales en el entorno se tachan todas', () => {
    const env: Record<string, string> = {}
    for (let i = 0; i < 300; i++) env[`SVC_${i}_TOKEN`] = `secreto-${i}-${'z'.repeat(10)}`
    const r = createSecretRedactor(env)
    const text = Object.values(env).join(' ')
    expect(r.scrub(text)).not.toMatch(/secreto-\d+-z/)
  })
})
