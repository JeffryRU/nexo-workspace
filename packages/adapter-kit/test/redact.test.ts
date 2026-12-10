import { describe, expect, it } from 'vitest'
import { createSecretRedactor, redactEnv } from '../src/redact.ts'

describe('redact', () => {
  const KEY = 'sk-ant-api03-abcdefghij1234567890'
  const OTHER = 'valor-secreto-largo-1'

  it('tacha valores literales de variables sensibles y patrones conocidos', () => {
    const r = createSecretRedactor({
      ANTHROPIC_API_KEY: KEY,
      CLAUDE_CODE_OAUTH_TOKEN: OTHER,
      PATH: '/usr/bin',
      CORTO: 'x',
      VACIA: undefined,
    })
    const out = r.redact(
      `k=${KEY} t=${OTHER} ruta=/usr/bin Authorization: Bearer abcdefgh12345 sk-proj-abcdefgh12 ghp_${'a'.repeat(30)} token=zzz`,
    )
    expect(out).not.toContain(KEY)
    expect(out).not.toContain(OTHER)
    expect(out).not.toContain('abcdefgh12345')
    expect(out).not.toContain('sk-proj')
    expect(out).not.toContain('ghp_')
    expect(out).not.toContain('zzz')
    expect(out).toContain('/usr/bin')
    expect(r.scrub(`a ${KEY} b`)).toBe('a [REDACTED] b')
    expect(r.scrub('sk-proj-abcdefgh12')).toBe('sk-proj-abcdefgh12')
  })

  it('tacha tokens de Slack, JWT y claves con nombre aunque no vengan del entorno', () => {
    const r = createSecretRedactor({})
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJh'
    const out = r.redact(`xoxb-1234567890-abc ${jwt} api_key: "abc123" password=hunter2`)
    expect(out).not.toContain('xoxb-1234567890')
    expect(out).not.toContain(jwt)
    expect(out).not.toContain('abc123')
    expect(out).not.toContain('hunter2')
  })

  it('acota textos enormes y redactEnv enmascara lo sensible', () => {
    const r = createSecretRedactor({})
    expect(r.redact('x'.repeat(100_000)).length).toBeLessThan(9000)
    const env = redactEnv({
      ANTHROPIC_API_KEY: KEY,
      CLAUDE_CODE_OAUTH_TOKEN: OTHER,
      HOME: '/home/u',
      MY_PASSWORD: 'p',
      VACIA: undefined,
    })
    expect(env).toEqual({
      ANTHROPIC_API_KEY: '[REDACTED]',
      CLAUDE_CODE_OAUTH_TOKEN: '[REDACTED]',
      HOME: '/home/u',
      MY_PASSWORD: '[REDACTED]',
    })
    expect(JSON.stringify(env)).not.toContain(KEY)
  })

  it('un secreto con caracteres de regex no rompe el redactor', () => {
    const secret = 'a.b*c+d?e(f)g[h]i{j}k|l^m$n\\o'
    const r = createSecretRedactor({ MI_TOKEN: secret })
    expect(r.scrub(`antes ${secret} después`)).toBe('antes [REDACTED] después')
  })

  it('aprende las credenciales en caliente y no olvida las del entorno', () => {
    let live: Readonly<Record<string, string | undefined>> = {}
    const r = createSecretRedactor({ ANTHROPIC_API_KEY: KEY }, () => live)
    const fresh = 'token-nuevo-en-caliente-123'
    expect(r.scrub(`x ${fresh}`)).toBe(`x ${fresh}`)
    live = { CLAUDE_CODE_OAUTH_TOKEN: fresh }
    expect(r.scrub(`x ${fresh} ${KEY}`)).toBe('x [REDACTED] [REDACTED]')
    live = {}
    expect(r.scrub(`x ${KEY}`)).toBe('x [REDACTED]')
  })
})
