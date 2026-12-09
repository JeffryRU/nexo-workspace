import { resolve } from 'node:path'
import type { SettingsView } from '@nexo/contracts'
import { describe, expect, it } from 'vitest'
import { runCli } from './cli.ts'
import { SettingsOutput } from './schemas.ts'
import { makeEnv } from './test-helpers.ts'

const view = (over: Partial<SettingsView> = {}): SettingsView => ({
  defaultCwd: '/home/ana',
  defaultCwdSource: 'system',
  systemDefaultCwd: '/home/ana',
  platform: 'linux',
  credentials: { claudeOAuthToken: false, anthropicApiKey: false },
  ...over,
})

const stdinOf = (...chunks: string[]) =>
  async function* () {
    for (const c of chunks) yield new TextEncoder().encode(c)
  }

describe('nexo settings', () => {
  it('sin subcomando muestra la carpeta, su origen, la plataforma y las credenciales', async () => {
    const env = makeEnv()
    env.client.handlers.set('settings.get', () => view())
    expect(await runCli(['settings'], env.deps)).toBe(0)
    expect(env.cap.out).toContain('Carpeta predeterminada: /home/ana (la del sistema)')
    expect(env.cap.out).toContain('plataforma: linux')
    expect(env.cap.out).toContain('token OAuth de Claude no')
  })

  it('--json emite la vista, también con la opción antes del subcomando', async () => {
    const env = makeEnv()
    env.client.handlers.set('settings.get', () => view())
    expect(await runCli(['settings', '--json', 'show'], env.deps)).toBe(0)
    expect(SettingsOutput.safeParse(JSON.parse(env.cap.out)).success).toBe(true)
  })

  it('default-cwd resuelve rutas relativas contra la carpeta actual; --system manda null', async () => {
    const env = makeEnv({ cwd: '/home/ana' })
    env.client.handlers.set('settings.configure', (p) =>
      view({
        defaultCwd: (p as { defaultCwd: string | null }).defaultCwd ?? '/home/ana',
        defaultCwdSource: 'user',
      }),
    )
    expect(await runCli(['settings', 'default-cwd', 'proyecto'], env.deps)).toBe(0)
    expect(await runCli(['settings', 'default-cwd', '/abs/otro'], env.deps)).toBe(0)
    expect(await runCli(['settings', 'default-cwd', '--system'], env.deps)).toBe(0)
    expect(env.client.callsTo('settings.configure')).toEqual([
      // `resolve` del sistema: en Windows las rutas salen con su unidad y `\\`.
      { defaultCwd: resolve('/home/ana', 'proyecto') },
      { defaultCwd: resolve('/home/ana', '/abs/otro') },
      { defaultCwd: null },
    ])
    expect(env.cap.out).toContain('(elegida)')
  })

  it('credential --stdin lee el secreto, quita el salto de línea y nunca lo imprime', async () => {
    const secret = 'sk-ant-oat01-SECRETO-cli-123456'
    const env = makeEnv({ stdin: stdinOf(`${secret.slice(0, 10)}`, `${secret.slice(10)}\n`) })
    env.client.handlers.set('settings.configure', () =>
      view({ credentials: { claudeOAuthToken: true, anthropicApiKey: false } }),
    )
    expect(
      await runCli(['settings', 'credential', 'claude-oauth-token', '--stdin'], env.deps),
    ).toBe(0)
    expect(env.client.callsTo('settings.configure')).toEqual([
      { credentials: { claudeOAuthToken: secret } },
    ])
    expect(env.cap.out).toContain('token OAuth de Claude en memoria')
    expect(env.cap.out + env.cap.err).not.toContain('SECRETO')
  })

  it('credential --clear manda null', async () => {
    const env = makeEnv()
    env.client.handlers.set('settings.configure', () => view())
    expect(await runCli(['settings', 'credential', 'anthropic-api-key', '--clear'], env.deps)).toBe(
      0,
    )
    expect(env.client.callsTo('settings.configure')).toEqual([
      { credentials: { anthropicApiKey: null } },
    ])
  })

  it('errores de uso', async () => {
    for (const args of [
      ['settings', 'borrar'],
      ['settings', 'show', 'x'],
      ['settings', 'default-cwd'],
      ['settings', 'default-cwd', '/a', '--system'],
      ['settings', 'default-cwd', '/a', '/b'],
      ['settings', 'credential'],
      ['settings', 'credential', 'otra', '--stdin'],
      ['settings', 'credential', 'claude-oauth-token'],
      ['settings', 'credential', 'claude-oauth-token', '--stdin', '--clear'],
    ]) {
      const env = makeEnv()
      expect(await runCli(args, env.deps), args.join(' ')).toBe(1)
      expect(env.cap.err).toContain('uso')
      expect(env.client.calls).toEqual([])
    }
  })
})
