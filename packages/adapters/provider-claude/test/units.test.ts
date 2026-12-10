import { LIMITS } from '@nexo/contracts'
import { describe, expect, it } from 'vitest'
import { describeApiError, looksLikeAuthFailure } from '../src/errors.ts'
import { describeTool, editPatch, inferKind, parseExitCode } from '../src/tools.ts'

describe('tools', () => {
  it('inferKind: las conocidas y todo lo demás como other', () => {
    expect(
      [
        'Read',
        'Edit',
        'Write',
        'MultiEdit',
        'Bash',
        'Grep',
        'Glob',
        'WebFetch',
        'mcp__a__b',
        'toString',
      ].map(inferKind),
    ).toEqual([
      'read',
      'edit',
      'edit',
      'edit',
      'exec',
      'search',
      'search',
      'other',
      'other',
      'other',
    ])
  })

  it('describeTool: títulos, rutas y diffs', () => {
    expect(describeTool('Read', { file_path: '/a/b.ts' })).toMatchObject({
      title: 'Leer /a/b.ts',
      path: '/a/b.ts',
    })
    expect(describeTool('Write', { file_path: '/n.md', content: 'x\ny' }).diff?.patch).toContain(
      '+y',
    )
    const multi = describeTool('MultiEdit', {
      file_path: '/m.ts',
      edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }, 7],
    })
    expect(multi.diff?.patch.match(/^@@/gm)).toHaveLength(2)
    expect(describeTool('Edit', { old_string: 'a' }).diff).toBeUndefined()
    expect(describeTool('Bash', { command: 'ls -la' }).title).toBe('ls -la')
    expect(describeTool('Bash', {}).title).toBe('Ejecutar un comando')
    expect(describeTool('Grep', { pattern: 'foo' }).title).toBe('Buscar foo')
    expect(describeTool('Glob', { pattern: '*.ts' }).title).toBe('Buscar archivos *.ts')
    expect(describeTool('mcp__x__y', 'texto').title).toBe('mcp__x__y')
    expect(describeTool('Read', null).title).toBe('Leer archivo')
    const circular: Record<string, unknown> = {}
    circular.self = circular
    expect(describeTool('Bash', circular).input).toBeUndefined()
    expect(
      describeTool('Bash', { command: 'x'.repeat(100_000) }).input?.length,
    ).toBeLessThanOrEqual(LIMITS.maxBlockInputBytes)
  })

  it('editPatch y parseExitCode', () => {
    expect(editPatch('/a', [{ old: '', next: 'n' }])).toBe('--- a//a\n+++ b//a\n@@ 1 -> 1 @@\n+n')
    expect(parseExitCode('Exit code 127\nno')).toBe(127)
    expect(parseExitCode('nada')).toBeUndefined()
    expect(parseExitCode('Exit code 123456')).toBeUndefined()
  })
})

describe('errors', () => {
  it('detecta fallos de credenciales por texto', () => {
    expect(looksLikeAuthFailure('Invalid API key · Please run /login')).toBe(true)
    expect(looksLikeAuthFailure('OAuth token has expired')).toBe(true)
    expect(looksLikeAuthFailure('Not logged in')).toBe(true)
    expect(looksLikeAuthFailure('todo bien')).toBe(false)
  })

  it('cada código de la API da un error legible; los de reintento lo marcan', () => {
    const codes = [
      'authentication_failed',
      'oauth_org_not_allowed',
      'cloud_credential_error',
      'billing_error',
      'account_on_hold',
      'verification_required',
      'rate_limit',
      'overloaded',
      'server_error',
      'invalid_request',
      'model_not_found',
      'max_output_tokens',
      'unknown',
      'algo\u0000nuevo',
    ]
    for (const c of codes) {
      const e = describeApiError(c)
      expect(e.message.length).toBeGreaterThan(10)
      expect(e.message).not.toContain('\u0000')
    }
    expect(describeApiError('rate_limit').retryable).toBe(true)
    expect(describeApiError('authentication_failed')).toMatchObject({
      code: 'AUTH_REQUIRED',
      fatal: true,
    })
  })
})
