import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { loadSettings, saveSettings, settingsPath } from './settings-file.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), 'nexo-settings-adv-'))
  dirs.push(d)
  return d
}

describe('settings.json (adversarial)', () => {
  it('ignora y avisa de archivos corruptos, hostiles o enormes', async () => {
    const dir = await tmp()
    for (const content of [
      '{',
      'null',
      '[]',
      '{"version":2}',
      '{"version":1,"defaultCwd":"relativa"}',
      '{"version":1,"defaultCwd":"/x\\u0000y"}',
      '{"version":1,"defaultCwd":"/x","claudeOAuthToken":"sk-ant-x"}',
      '{"version":1,"__proto__":{"defaultCwd":"/x"}}',
      `{"version":1,"defaultCwd":"/${'a'.repeat(20_000)}"}`,
    ]) {
      await writeFile(settingsPath(dir), content)
      const reasons: string[] = []
      expect(await loadSettings(dir, (r) => reasons.push(r)), content.slice(0, 60)).toBeUndefined()
      expect(reasons).toHaveLength(1)
      expect(reasons[0]?.length).toBeLessThanOrEqual(200)
    }
  })

  it('un settings.json que es una carpeta no rompe la lectura', async () => {
    const dir = await tmp()
    await mkdir(settingsPath(dir))
    expect(await loadSettings(dir)).toBeUndefined()
  })

  it('guardar en una carpeta inexistente falla sin dejar temporales', async () => {
    const dir = await tmp()
    await expect(saveSettings(join(dir, 'no'), { defaultCwd: '/x' })).rejects.toBeDefined()
    expect(await readdir(dir)).toEqual([])
  })

  it('escrituras a la vez dejan siempre un archivo válido y ningún temporal', async () => {
    const dir = await tmp()
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => saveSettings(dir, { defaultCwd: `/carpeta/${i}` })),
    )
    // Se encadenan en orden de llamada: gana la última.
    expect((await loadSettings(dir))?.defaultCwd).toBe('/carpeta/19')
    expect(await readdir(dir)).toEqual(['settings.json'])
  })
})
