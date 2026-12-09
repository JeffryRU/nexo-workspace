import type { PaneId } from '@nexo/contracts'
import { createHarness, RecordingEventBus } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { createDispatcher } from './dispatcher.ts'
import { DomainError } from './errors.ts'
import {
  type CredentialChanges,
  SettingsService,
  type SettingsServiceDeps,
} from './settings-service.ts'

async function codeOf(run: () => unknown): Promise<string> {
  try {
    await run()
  } catch (error) {
    if (error instanceof DomainError) return error.code
    throw error
  }
  return 'OK'
}

function make(
  overrides: Partial<SettingsServiceDeps> = {},
  opts: { withoutCredentials?: boolean } = {},
) {
  const bus = new RecordingEventBus()
  const dirs = new Set(['/home/ana', '/home/ana/proyecto', 'C:\\Users\\ana'])
  const saved: (string | undefined)[] = []
  const applied: CredentialChanges[] = []
  const service = new SettingsService({
    bus,
    platform: 'linux',
    systemDefaultCwd: '/home/ana',
    isDirectory: async (p) => dirs.has(p),
    onSaveDefaultCwd: async (cwd) => {
      saved.push(cwd)
    },
    ...(opts.withoutCredentials === true
      ? {}
      : {
          onCredentials: (c: CredentialChanges) => {
            applied.push(c)
          },
        }),
    ...overrides,
  })
  return { service, bus, saved, applied, dirs }
}

describe('SettingsService', () => {
  it('por omisión usa la carpeta personal del sistema', () => {
    const { service } = make()
    expect(service.defaultCwd()).toBe('/home/ana')
    expect(service.view()).toEqual({
      defaultCwd: '/home/ana',
      defaultCwdSource: 'system',
      systemDefaultCwd: '/home/ana',
      platform: 'linux',
      credentials: { claudeOAuthToken: false, anthropicApiKey: false },
    })
  })

  it('respeta la carpeta guardada en otra ejecución', () => {
    const { service } = make({ savedDefaultCwd: '/home/ana/proyecto' })
    expect(service.view()).toMatchObject({
      defaultCwd: '/home/ana/proyecto',
      defaultCwdSource: 'user',
    })
  })

  it('cambia la carpeta en caliente, la guarda y avisa', async () => {
    const { service, bus, saved } = make()
    const view = await service.configure({ defaultCwd: '/home/ana/proyecto' })
    expect(view.defaultCwd).toBe('/home/ana/proyecto')
    expect(view.defaultCwdSource).toBe('user')
    expect(service.defaultCwd()).toBe('/home/ana/proyecto')
    expect(saved).toEqual(['/home/ana/proyecto'])
    expect(bus.events.at(-1)).toEqual({ event: 'settings.changed', data: view })
  })

  it('null vuelve a la carpeta del sistema', async () => {
    const { service, saved } = make({ savedDefaultCwd: '/home/ana/proyecto' })
    const view = await service.configure({ defaultCwd: null })
    expect(view).toMatchObject({ defaultCwd: '/home/ana', defaultCwdSource: 'system' })
    expect(saved).toEqual([undefined])
  })

  it('no guarda si la carpeta no cambia', async () => {
    const { service, saved, bus } = make({ savedDefaultCwd: '/home/ana/proyecto' })
    await service.configure({ defaultCwd: '/home/ana/proyecto' })
    expect(saved).toEqual([])
    expect(bus.events).toHaveLength(1)
  })

  it('rechaza una carpeta que no existe sin cambiar nada', async () => {
    const { service, saved, bus } = make()
    expect(await codeOf(() => service.configure({ defaultCwd: '/no/existe' }))).toBe(
      'INVALID_PARAMS',
    )
    expect(service.defaultCwd()).toBe('/home/ana')
    expect(saved).toEqual([])
    expect(bus.events).toEqual([])
  })

  it('aplica credenciales solo en memoria y la vista dice solo si hay', async () => {
    const { service, applied, saved } = make()
    const view = await service.configure({
      credentials: { claudeOAuthToken: 'sk-ant-oat01-abcdefgh' },
    })
    expect(applied).toEqual([{ claudeOAuthToken: 'sk-ant-oat01-abcdefgh' }])
    expect(view.credentials).toEqual({ claudeOAuthToken: true, anthropicApiKey: false })
    expect(JSON.stringify(view)).not.toContain('sk-ant')
    expect(saved).toEqual([])
    const cleared = await service.configure({ credentials: { claudeOAuthToken: null } })
    expect(applied.at(-1)).toEqual({ claudeOAuthToken: null })
    expect(cleared.credentials.claudeOAuthToken).toBe(false)
  })

  it('sin aplicador de credenciales responde PROVIDER_UNAVAILABLE y no guarda la carpeta', async () => {
    const saved: (string | undefined)[] = []
    const { service } = make(
      {
        onSaveDefaultCwd: async (c) => {
          saved.push(c)
        },
      },
      { withoutCredentials: true },
    )
    expect(
      await codeOf(() =>
        service.configure({
          defaultCwd: '/home/ana/proyecto',
          credentials: { anthropicApiKey: 'sk-ant-api03-abcdefgh' },
        }),
      ),
    ).toBe('PROVIDER_UNAVAILABLE')
    expect(saved).toEqual([])
    expect(service.defaultCwd()).toBe('/home/ana')
  })

  it('un fallo al guardar no aplica nada', async () => {
    const { service, applied } = make({
      onSaveDefaultCwd: async () => {
        throw new Error('disco lleno')
      },
    })
    expect(
      await codeOf(() =>
        service.configure({
          defaultCwd: '/home/ana/proyecto',
          credentials: { claudeOAuthToken: 'sk-ant-oat01-abcdefgh' },
        }),
      ),
    ).toBe('INTERNAL')
    expect(service.defaultCwd()).toBe('/home/ana')
    expect(applied).toEqual([])
    expect(service.view().credentials.claudeOAuthToken).toBe(false)
  })

  it('el despachador expone settings.* y sin servicio responde PROVIDER_UNAVAILABLE', async () => {
    const h = createHarness()
    const { service } = make()
    const base = {
      workspaces: h.workspaces,
      terminals: h.terminals,
      snapshot: h.snapshot,
      subscribe: () => ({ seq: 0 }),
      shutdown: () => {},
    }
    const withSettings = createDispatcher({ ...base, settings: service.handlers })
    const got = await withSettings({ method: 'settings.get', params: {} })
    expect(got.ok && got.result.defaultCwd).toBe('/home/ana')
    const configured = await withSettings({
      method: 'settings.configure',
      params: { defaultCwd: '/home/ana/proyecto' },
    })
    expect(configured.ok && configured.result.defaultCwdSource).toBe('user')
    const without = createDispatcher(base)
    const missing = await without({ method: 'settings.get', params: {} })
    expect(missing.ok ? 'OK' : missing.error.code).toBe('PROVIDER_UNAVAILABLE')
  })
})

describe('carpeta predeterminada en agentes y terminales', () => {
  async function bootNoCwd(defaultCwd?: () => string | undefined) {
    const h = createHarness({ agents: {}, ...(defaultCwd === undefined ? {} : { defaultCwd }) })
    const { workspace } = await h.workspaces.create({ name: 'sin carpeta' })
    const { tab } = h.workspaces.createTab({ workspaceId: workspace.id })
    const first = tab.panes[0]?.id as PaneId
    const agentPane = h.workspaces.split({ paneId: first, direction: 'row', kind: 'agent' }).pane.id
    return { h, first, agentPane }
  }

  it('el agente usa la carpeta predeterminada si ni la petición ni el espacio traen una', async () => {
    let current = '/home/ana'
    const { h, agentPane } = await bootNoCwd(() => current)
    const agents = h.agents
    if (agents === undefined) throw new Error('sin agentes')
    const { session } = await agents.create({ paneId: agentPane, provider: 'fake' })
    expect(session.cwd).toBe('/home/ana')
    expect(h.provider.opened.at(-1)?.cwd).toBe('/home/ana')
    current = '/home/ana/otra'
    await agents.close({ sessionId: session.id })
    const second = await agents.create({ paneId: agentPane, provider: 'fake' })
    expect(second.session.cwd).toBe('/home/ana/otra')
  })

  it('la carpeta de la petición y la del espacio mandan sobre la predeterminada', async () => {
    const { h, agentPane } = await bootNoCwd(() => '/home/ana')
    const agents = h.agents
    if (agents === undefined) throw new Error('sin agentes')
    const { session } = await agents.create({ paneId: agentPane, provider: 'fake', cwd: '/x' })
    expect(session.cwd).toBe('/x')
  })

  it('sin carpeta predeterminada sigue fallando con INVALID_PARAMS', async () => {
    const { h, agentPane } = await bootNoCwd()
    const agents = h.agents
    if (agents === undefined) throw new Error('sin agentes')
    expect(await codeOf(() => agents.create({ paneId: agentPane, provider: 'fake' }))).toBe(
      'INVALID_PARAMS',
    )
  })

  it('la terminal nueva arranca en la carpeta predeterminada', async () => {
    const { h, first } = await bootNoCwd(() => '/home/ana')
    await h.terminals.spawn({ paneId: first, cols: 80, rows: 24 })
    expect(h.pty.processes.at(-1)?.options.cwd).toBe('/home/ana')
  })
})
