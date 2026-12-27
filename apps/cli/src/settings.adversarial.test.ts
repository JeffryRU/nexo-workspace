import { NexoClientError } from '@nexo/client'
import { describe, expect, it } from 'vitest'
import { runCli } from './cli.ts'
import { MAX_SECRET_STDIN_BYTES } from './commands/settings.ts'
import { makeEnv } from './test-helpers.ts'

const stdinOf = (...chunks: (string | Uint8Array)[]) =>
  async function* () {
    for (const c of chunks) yield c
  }

describe('nexo settings (adversarial)', () => {
  it('un secreto escrito como argumento se rechaza sin repetirlo ni llamar al daemon', async () => {
    const env = makeEnv()
    const code = await runCli(
      ['settings', 'credential', 'anthropic-api-key', 'sk-ant-api03-SECRETO-arg-1234'],
      env.deps,
    )
    expect(code).toBe(1)
    expect(env.cap.err).toContain('--stdin')
    expect(env.cap.out + env.cap.err).not.toContain('SECRETO')
    expect(env.client.calls).toEqual([])
  })

  it('rechaza entradas vacías, con espacios, no ASCII o de control sin repetirlas', async () => {
    for (const input of [
      '',
      '\n',
      'corto',
      'con espacio-SECRETO',
      'ñandú-SECRETO-123',
      'a\u0007SECRETO-x',
    ]) {
      const env = makeEnv({ stdin: stdinOf(input) })
      const code = await runCli(
        ['settings', 'credential', 'anthropic-api-key', '--stdin'],
        env.deps,
      )
      expect(code, JSON.stringify(input)).toBe(1)
      expect(env.cap.out + env.cap.err).not.toContain('SECRETO')
      expect(env.client.calls).toEqual([])
    }
  })

  it('no recibe tokens de suscripción: ni con el nombre antiguo ni haciéndolos pasar por una clave de API', async () => {
    for (const name of ['claude-oauth-token', 'anthropic-api-key']) {
      const env = makeEnv({ stdin: stdinOf('sk-ant-oat01-SECRETO-suscripcion\n') })
      expect(await runCli(['settings', 'credential', name, '--stdin'], env.deps), name).toBe(1)
      expect(env.cap.err).toContain('inicia sesión con `claude`')
      expect(env.cap.out + env.cap.err).not.toContain('SECRETO')
      expect(env.client.calls).toEqual([])
    }
  })

  it('corta una entrada enorme antes de leerla entera', async () => {
    let produced = 0
    const env = makeEnv({
      stdin: async function* () {
        for (let i = 0; i < 1000; i++) {
          produced++
          yield 'x'.repeat(1024)
        }
      },
    })
    const code = await runCli(['settings', 'credential', 'anthropic-api-key', '--stdin'], env.deps)
    expect(code).toBe(1)
    expect(produced).toBeLessThanOrEqual(MAX_SECRET_STDIN_BYTES / 1024 + 1)
    expect(env.client.calls).toEqual([])
  })

  it('un error del daemon sale con su mensaje y sin el secreto', async () => {
    const env = makeEnv({ stdin: stdinOf('sk-ant-api03-SECRETO-daemon-1\n') })
    env.client.handlers.set('settings.configure', () => {
      throw new NexoClientError(
        'PROVIDER_UNAVAILABLE',
        'este daemon no admite credenciales en memoria',
      )
    })
    expect(
      await runCli(['settings', 'credential', 'anthropic-api-key', '--stdin'], env.deps),
    ).not.toBe(0)
    expect(env.cap.err).toContain('no admite credenciales')
    expect(env.cap.out + env.cap.err).not.toContain('SECRETO')
  })

  it('una carpeta con caracteres de control se manda tal cual y el daemon la rechaza', async () => {
    const env = makeEnv()
    env.client.handlers.set('settings.configure', () => {
      throw new NexoClientError('INVALID_PARAMS', '\u001b[31mparámetros inválidos')
    })
    expect(await runCli(['settings', 'default-cwd', '/tmp/\u001b[31mx'], env.deps)).not.toBe(0)
    // El mensaje sale saneado: ningún ESC llega a la terminal.
    expect(env.cap.err).not.toContain('\u001b')
  })
})
