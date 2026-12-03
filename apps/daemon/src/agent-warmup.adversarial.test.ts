import type { AgentProviderPort, LoggerPort } from '@nexo/core'
import { describe, expect, it } from 'vitest'
import {
  createWorkspaceWarmer,
  MAX_LOAD_WARM,
  WarmingSnapshotService,
  type WorkspaceSource,
} from './agent-warmup.ts'

const logs: string[] = []
const logger: LoggerPort = {
  debug: (m: string) => logs.push(m),
  info: () => {},
  warn: () => {},
  error: () => {},
}

type Pane = { kind: string; agentSessionId?: unknown }
function layoutOf(
  workspaces: { cwd?: string; active?: string; tabs: Record<string, Pane[]> }[],
): WorkspaceSource {
  return {
    snapshot: () =>
      workspaces.map((w) => ({
        ...(w.cwd === undefined ? {} : { cwd: w.cwd }),
        ...(w.active === undefined ? {} : { activeTabId: w.active }),
        tabs: Object.entries(w.tabs).map(([id, panes]) => ({ id, panes })),
      })),
  }
}
const agent: Pane = { kind: 'agent' }
const providerOf = (warmed: string[]): AgentProviderPort =>
  ({ id: 'p', warmUp: async ({ cwd }: { cwd: string }) => void warmed.push(cwd) }) as never

describe('createWorkspaceWarmer', () => {
  it('precalienta por carpeta los espacios con un panel de agente sin sesión, la pestaña activa primero', () => {
    const warmed: string[] = []
    const warm = createWorkspaceWarmer({
      layout: layoutOf([
        { cwd: '/b', active: 't2', tabs: { t1: [agent], t2: [{ kind: 'terminal' }] } },
        { cwd: '/a', active: 't1', tabs: { t1: [agent] } },
        { cwd: '/c', tabs: { t1: [{ kind: 'agent', agentSessionId: 'agent-1' }] } },
        { tabs: { t1: [agent] } },
      ]),
      provider: providerOf(warmed),
      logger,
    })
    warm()
    expect(warmed).toEqual(['/a', '/b'])
  })

  it('una carpeta con varias pestañas de agente se precalienta una vez', () => {
    const warmed: string[] = []
    createWorkspaceWarmer({
      layout: layoutOf([
        { cwd: '/a', active: 't1', tabs: { t1: [agent], t2: [agent], t3: [agent] } },
      ]),
      provider: providerOf(warmed),
      logger,
    })()
    expect(warmed).toEqual(['/a'])
  })

  it('respeta el tope de carpetas por apertura aunque haya cientos de espacios', () => {
    const warmed: string[] = []
    const many = Array.from({ length: 500 }, (_, i) => ({
      cwd: `/w${i}`,
      active: 't',
      tabs: { t: [agent] },
    }))
    createWorkspaceWarmer({ layout: layoutOf(many), provider: providerOf(warmed), logger })()
    expect(warmed).toHaveLength(MAX_LOAD_WARM)
  })

  it('no hace nada sin proveedor, sin warmUp o sin espacios', () => {
    const l = layoutOf([{ cwd: '/a', active: 't', tabs: { t: [agent] } }])
    expect(() => createWorkspaceWarmer({ layout: l, provider: undefined, logger })()).not.toThrow()
    expect(() =>
      createWorkspaceWarmer({ layout: l, provider: { id: 'p' } as never, logger })(),
    ).not.toThrow()
    const warmed: string[] = []
    createWorkspaceWarmer({ layout: layoutOf([]), provider: providerOf(warmed), logger })()
    expect(warmed).toEqual([])
  })

  it('un proveedor que falla solo se registra y no corta al resto', async () => {
    logs.length = 0
    const warmed: string[] = []
    const provider = {
      id: 'p',
      warmUp: async ({ cwd }: { cwd: string }) => {
        if (cwd === '/a') throw new Error('sin cuenta')
        warmed.push(cwd)
      },
    } as never
    createWorkspaceWarmer({
      layout: layoutOf([
        { cwd: '/a', active: 't', tabs: { t: [agent] } },
        { cwd: '/b', active: 't', tabs: { t: [agent] } },
      ]),
      provider,
      logger,
    })()
    await new Promise((r) => setTimeout(r, 5))
    expect(warmed).toEqual(['/b'])
    expect(logs).toEqual(['precalentamiento del agente fallido'])
  })
})

describe('WarmingSnapshotService', () => {
  const deps = {
    layout: { snapshot: () => [] },
    identity: { version: '1', pid: 1, startedAt: 'x' },
    currentSeq: () => 7,
  }

  it('precalienta al leer el estado y devuelve el mismo resultado', () => {
    let calls = 0
    const s = new WarmingSnapshotService(deps as never, () => {
      calls++
    })
    expect(s.snapshot()).toEqual({ seq: 7, workspaces: [] })
    expect(s.snapshot()).toEqual({ seq: 7, workspaces: [] })
    expect(calls).toBe(2)
    expect(s.daemonInfo()).toMatchObject({ version: '1', protocol: 1 })
  })

  it('si el precalentamiento lanza, el snapshot sale igual', () => {
    const s = new WarmingSnapshotService(deps as never, () => {
      throw new Error('boom')
    })
    expect(s.snapshot()).toEqual({ seq: 7, workspaces: [] })
  })
})
