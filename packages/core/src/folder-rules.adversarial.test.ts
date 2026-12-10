import { AbsolutePath } from '@nexo/contracts'
import { createHarness } from '@nexo/testkit'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DomainError } from './errors.ts'
import { requireFolder } from './folder-rules.ts'

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return 'OK'
  } catch (error) {
    if (error instanceof DomainError) return error.code
    return 'OTHER'
  }
}

describe('requireFolder (adversarial y propiedades)', () => {
  it('con cualquier texto solo acepta lo absoluto que el disco confirma, y si no da INVALID_PARAMS', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ maxLength: 300 }), fc.boolean(), async (path, exists) => {
        let asked = false
        const check = async () => {
          asked = true
          return exists
        }
        const result = await outcome(() => requireFolder(path, check))
        const absolute = AbsolutePath.safeParse(path).success
        expect(result).toBe(absolute && exists ? 'OK' : 'INVALID_PARAMS')
        expect(asked).toBe(absolute)
      }),
      { numRuns: 300 },
    )
  })

  it('rutas hostiles: NUL, controles, enormes y casi absolutas', async () => {
    const always = async () => true
    for (const path of [
      '/ok\u0000/x',
      '/tab\there',
      `/${'a'.repeat(100_000)}`,
      'C:relativa',
      '\\\\',
      '~/proyecto',
      '../..',
      '',
    ]) {
      expect(
        await outcome(() => requireFolder(path, always)),
        JSON.stringify(path.slice(0, 20)),
      ).toBe('INVALID_PARAMS')
    }
  })

  it('cambios de carpeta a la vez dejan una carpeta válida y un aviso por cambio aplicado', async () => {
    const valid = new Set(['/a', '/b', '/c'])
    const isDirectory = async (path: string) => {
      for (let i = Math.floor(Math.random() * 8); i > 0; i--) await Promise.resolve()
      return valid.has(path)
    }
    const h = createHarness({ isDirectory })
    const { workspace } = await h.workspaces.create({ name: 'p', cwd: '/a' })
    const before = h.bus.events.length
    const results = await Promise.all(
      ['/b', '/x', '/c', 'rel', '/a'].map((cwd) =>
        outcome(() => h.workspaces.setCwd({ workspaceId: workspace.id, cwd })),
      ),
    )
    expect(results).toEqual(['OK', 'INVALID_PARAMS', 'OK', 'INVALID_PARAMS', 'OK'])
    expect(valid.has(h.workspaces.list().workspaces[0]?.cwd ?? '')).toBe(true)
    expect(h.bus.events.slice(before).filter((e) => e.event === 'workspace.changed')).toHaveLength(
      3,
    )
  })

  it('cerrar el espacio mientras se comprueba la carpeta da NOT_FOUND sin resucitarlo', async () => {
    let release: (ok: boolean) => void = () => {}
    const isDirectory = () => new Promise<boolean>((r) => (release = r))
    const h = createHarness({ isDirectory })
    const { workspace } = await h.workspaces.create({ name: 'p' })
    const pending = outcome(() => h.workspaces.setCwd({ workspaceId: workspace.id, cwd: '/a' }))
    h.workspaces.close({ workspaceId: workspace.id })
    release(true)
    expect(await pending).toBe('NOT_FOUND')
    expect(h.workspaces.list().workspaces).toEqual([])
  })
})
