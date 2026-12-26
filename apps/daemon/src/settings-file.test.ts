import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CREDENTIAL_ENV,
  createCredentialStore,
  isDirectory,
  loadSettings,
  saveSettings,
  settingsPath,
  settingsPlatform,
  systemDefaultCwd,
} from './settings-file.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})
const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), 'nexo-settings-'))
  dirs.push(d)
  return d
}

describe('settings.json', () => {
  it('sin archivo no hay ajustes', async () => {
    expect(await loadSettings(await tmp())).toBeUndefined()
  })

  it('guarda y lee la carpeta; sin carpeta no la escribe', async () => {
    const dir = await tmp()
    await saveSettings(dir, { defaultCwd: '/home/ana/proyecto' })
    expect(await loadSettings(dir)).toEqual({ version: 1, defaultCwd: '/home/ana/proyecto' })
    await saveSettings(dir, { defaultCwd: undefined })
    expect(JSON.parse(await readFile(settingsPath(dir), 'utf8'))).toEqual({ version: 1 })
  })

  it.skipIf(process.platform === 'win32')('solo el usuario puede leerlo', async () => {
    const dir = await tmp()
    await saveSettings(dir, { defaultCwd: '/x' })
    expect((await stat(settingsPath(dir))).mode & 0o777).toBe(0o600)
  })

  it('propiedad: cualquier carpeta absoluta válida sobrevive al viaje de ida y vuelta', async () => {
    const dir = await tmp()
    const segment = fc.stringMatching(/^[A-Za-z0-9 ._ñ-]{1,16}$/)
    await fc.assert(
      fc.asyncProperty(fc.array(segment, { maxLength: 6 }), fc.boolean(), async (parts, win) => {
        const cwd = win ? `D:\\${parts.join('\\')}` : `/${parts.join('/')}`
        await saveSettings(dir, { defaultCwd: cwd })
        expect((await loadSettings(dir))?.defaultCwd).toBe(cwd)
      }),
      { numRuns: 25 },
    )
  })

  it('isDirectory distingue carpetas, archivos y rutas inexistentes', async () => {
    const dir = await tmp()
    const file = join(dir, 'f.txt')
    await writeFile(file, 'x')
    expect(await isDirectory(dir)).toBe(true)
    expect(await isDirectory(file)).toBe(false)
    expect(await isDirectory(join(dir, 'no'))).toBe(false)
  })
})

describe('carpeta del sistema y plataforma', () => {
  it('usa la carpeta personal del usuario si es absoluta', () => {
    expect(systemDefaultCwd(() => '/home/ana')).toBe('/home/ana')
    expect(systemDefaultCwd(() => 'C:\\Users\\ana')).toBe('C:\\Users\\ana')
  })

  it('con una carpeta personal rota cae a la de trabajo del daemon', () => {
    const cwd = () => '/srv'
    expect(systemDefaultCwd(() => '', cwd)).toBe('/srv')
    expect(systemDefaultCwd(() => 'relativa', cwd)).toBe('/srv')
    expect(
      systemDefaultCwd(() => {
        throw new Error('sin HOME')
      }, cwd),
    ).toBe('/srv')
  })

  it('cuenta las plataformas conocidas y el resto como other', () => {
    expect(settingsPlatform('linux')).toBe('linux')
    expect(settingsPlatform('win32')).toBe('win32')
    expect(settingsPlatform('darwin')).toBe('darwin')
    expect(settingsPlatform('freebsd')).toBe('other')
  })
})

describe('credenciales en memoria', () => {
  it('cada cambio da un objeto nuevo y congelado; null quita y el redactor aprende los valores', () => {
    const learned: string[] = []
    const store = createCredentialStore((s) => learned.push(s))
    const empty = store.current()
    store.apply({ anthropicApiKey: 'sk-ant-api03-aaaaaaaa' })
    const first = store.current()
    expect(first).not.toBe(empty)
    expect(Object.isFrozen(first)).toBe(true)
    expect(first).toEqual({ [CREDENTIAL_ENV.anthropicApiKey]: 'sk-ant-api03-aaaaaaaa' })
    store.apply({ anthropicApiKey: 'sk-ant-api03-bbbbbbbb' })
    expect(store.current()).toEqual({ ANTHROPIC_API_KEY: 'sk-ant-api03-bbbbbbbb' })
    store.apply({ anthropicApiKey: null })
    expect(store.current()).toEqual({})
    expect(learned).toEqual(['sk-ant-api03-aaaaaaaa', 'sk-ant-api03-bbbbbbbb'])
  })
})
