import type { PaneId } from '@nexo/contracts'
import { createHarness } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { DomainError } from './errors.ts'
import { FOLDER_MISSING, FOLDER_NOT_ABSOLUTE, requireFolder } from './folder-rules.ts'

const dirs = new Set(['/proyecto', 'C:\\Users\\ana', '/home/ana'])
const isDirectory = async (path: string) => dirs.has(path)

async function failure(run: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await run()
  } catch (error) {
    if (error instanceof DomainError) return { code: error.code, message: error.message }
    throw error
  }
  return { code: 'OK', message: '' }
}

describe('requireFolder', () => {
  it('acepta carpetas absolutas de Linux y Windows que existan', async () => {
    expect(await requireFolder('/proyecto', isDirectory)).toBe('/proyecto')
    expect(await requireFolder('C:\\Users\\ana', isDirectory)).toBe('C:\\Users\\ana')
  })

  it('rechaza rutas relativas sin preguntar al disco', async () => {
    let asked = 0
    const check = async () => {
      asked++
      return true
    }
    expect(await failure(() => requireFolder('proyecto', check))).toEqual({
      code: 'INVALID_PARAMS',
      message: FOLDER_NOT_ABSOLUTE,
    })
    expect(asked).toBe(0)
  })

  it('rechaza carpetas que no existen y comprobaciones que fallan', async () => {
    expect(await failure(() => requireFolder('/no/existe', isDirectory))).toEqual({
      code: 'INVALID_PARAMS',
      message: FOLDER_MISSING,
    })
    const broken = async (): Promise<boolean> => {
      throw new Error('EACCES')
    }
    expect((await failure(() => requireFolder('/proyecto', broken))).message).toBe(FOLDER_MISSING)
  })
})

describe('carpetas de espacios y agentes', () => {
  it('workspace.create y workspace.setCwd validan la carpeta con la regla común', async () => {
    const h = createHarness({ isDirectory })
    expect((await failure(() => h.workspaces.create({ name: 'x', cwd: 'rel' }))).message).toBe(
      FOLDER_NOT_ABSOLUTE,
    )
    expect(h.workspaces.list().workspaces).toEqual([])
    const { workspace } = await h.workspaces.create({ name: 'p', cwd: '/proyecto' })
    expect(workspace.cwd).toBe('/proyecto')

    expect(
      (await failure(() => h.workspaces.setCwd({ workspaceId: workspace.id, cwd: '/no' }))).message,
    ).toBe(FOLDER_MISSING)
    expect(h.workspaces.list().workspaces[0]?.cwd).toBe('/proyecto')

    await h.workspaces.setCwd({ workspaceId: workspace.id, cwd: '/home/ana' })
    expect(h.workspaces.list().workspaces[0]?.cwd).toBe('/home/ana')
    await h.workspaces.setCwd({ workspaceId: workspace.id, cwd: null })
    expect(h.workspaces.list().workspaces[0]).not.toHaveProperty('cwd')
    const changes = h.bus.events.filter((e) => e.event === 'workspace.changed')
    expect(changes.length).toBeGreaterThanOrEqual(3)
  })

  it('setCwd de un espacio inexistente da NOT_FOUND', async () => {
    const h = createHarness({ isDirectory })
    expect(
      (await failure(() => h.workspaces.setCwd({ workspaceId: 'nada' as never, cwd: '/proyecto' })))
        .code,
    ).toBe('NOT_FOUND')
  })

  it('agent.create rechaza una carpeta relativa o inexistente para cualquier proveedor y libera el panel', async () => {
    const h = createHarness({ agents: {}, isDirectory })
    const { workspace } = await h.workspaces.create({ name: 'p' })
    const { tab } = h.workspaces.createTab({ workspaceId: workspace.id })
    const first = tab.panes[0]?.id as PaneId
    const paneId = h.workspaces.split({ paneId: first, direction: 'row', kind: 'agent' }).pane.id
    const agents = h.agents
    if (agents === undefined) throw new Error('sin agentes')
    for (const [cwd, message] of [
      ['relativa', FOLDER_NOT_ABSOLUTE],
      ['/no/existe', FOLDER_MISSING],
    ] as const) {
      const result = await failure(() => agents.create({ paneId, provider: 'fake', cwd }))
      expect(result).toEqual({ code: 'INVALID_PARAMS', message })
    }
    // El panel no quedó «abriéndose»: con una carpeta válida se abre.
    const { session } = await agents.create({ paneId, provider: 'fake', cwd: '/proyecto' })
    expect(session.cwd).toBe('/proyecto')
  })

  it('la carpeta del espacio o la predeterminada también se comprueban', async () => {
    const h = createHarness({ agents: {}, isDirectory, defaultCwd: () => '/borrada' })
    const { workspace } = await h.workspaces.create({ name: 'p' })
    const { tab } = h.workspaces.createTab({ workspaceId: workspace.id })
    const first = tab.panes[0]?.id as PaneId
    const paneId = h.workspaces.split({ paneId: first, direction: 'row', kind: 'agent' }).pane.id
    const agents = h.agents
    if (agents === undefined) throw new Error('sin agentes')
    expect((await failure(() => agents.create({ paneId, provider: 'fake' }))).message).toBe(
      FOLDER_MISSING,
    )
  })
})
