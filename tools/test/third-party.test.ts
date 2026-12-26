import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error módulo .mjs sin tipos; tools/ no entra en ningún tsconfig
import { ENTRIES, EXTERNAL } from '../package/build-bundle.mjs'
import {
  collectNpm,
  licenseTexts,
  linkedCrates,
  renderNotices,
  renderSection,
  rustTarget,
  // @ts-expect-error módulo .mjs sin tipos
} from '../package/third-party.mjs'

type Component = { name: string; version: string; license: string; url: string; texts: string[] }

const ROOT = join(import.meta.dirname, '..', '..')
const SLOW = 60_000 * Math.max(1, Number(process.env.NEXO_TEST_TIMEOUT_SCALE ?? '1') || 1)
const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

async function tree(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'Nexo lic ñ '))
  dirs.push(root)
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(join(root, rel, '..'), { recursive: true })
    await writeFile(join(root, rel), text)
  }
  return root
}
const pkg = (name: string, dependencies = {}, extra = {}) =>
  JSON.stringify({ name, version: '1.0.0', license: 'MIT', dependencies, ...extra })
const component = (name: string, texts: string[]): Component => ({
  name,
  version: '1.0.0',
  license: 'MIT',
  url: `https://ejemplo.invalid/${name}`,
  texts,
})

describe('avisos de terceros del repositorio', () => {
  it(
    'nombran todo paquete npm que esbuild mete en el daemon, la CLI y el MCP, con su texto',
    async () => {
      const components: Component[] = await collectNpm(ROOT)
      const names = new Set(components.map((c) => c.name))
      const result = await build({
        entryPoints: ENTRIES.map(([source]: [string]) => join(ROOT, source)),
        absWorkingDir: ROOT,
        bundle: true,
        write: false,
        metafile: true,
        outdir: join(tmpdir(), 'nexo-sin-escribir'),
        platform: 'node',
        format: 'esm',
        external: EXTERNAL,
        logLevel: 'error',
      })
      const bundled = new Set(
        Object.keys(result.metafile.inputs).flatMap((path) => {
          const m = /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(path)
          return m?.[1] === undefined ? [] : [m[1]]
        }),
      )
      expect(bundled.size).toBeGreaterThan(5)
      expect([...bundled].filter((n) => !names.has(n))).toEqual([])
      for (const n of ['node-pty', 'solid-js', 'pdfjs-dist', '@xterm/xterm'])
        expect(names).toContain(n)
      expect(components.filter((c) => c.texts.length === 0).map((c) => c.name)).toEqual([])
      expect([...names].some((n) => n.startsWith('@nexo/'))).toBe(false)
    },
    SLOW,
  )

  it('node-pty lleva también winpty y ConPTY; sin Rust no se necesita cargo', async () => {
    const text: string = await renderNotices({ root: ROOT, platform: 'linux', arch: 'x64' })
    expect(text).toContain('Copyright (c) Microsoft Corporation. All rights reserved.')
    expect(text).toContain('Ryan Prichard')
    expect(text).not.toContain('Crates de Rust (')
  })
})

describe('recolección', () => {
  it('sigue dependencias transitivas y ciclos, y omite las de desarrollo', async () => {
    const root = await tree({
      'app/package.json': pkg('@nexo/app', { a: '1' }, { devDependencies: { dev: '1' } }),
      'node_modules/a/package.json': pkg('a', { b: '1' }),
      'node_modules/a/LICENSE': 'licencia a',
      'node_modules/b/package.json': pkg('b', { a: '1' }),
      'node_modules/b/licence.md': '\uFEFFlicencia b\r\nsegunda\r\n',
    })
    const found: Component[] = await collectNpm(root, ['app'])
    expect(found.map((c) => c.name).sort()).toEqual(['a', 'b'])
    expect(found.find((c) => c.name === 'b')?.texts).toEqual(['licencia b\nsegunda'])
  })

  it('una dependencia que falta detiene la construcción', async () => {
    const root = await tree({ 'app/package.json': pkg('@nexo/app', { fantasma: '1' }) })
    await expect(collectNpm(root, ['app'])).rejects.toThrow(/no se encuentra fantasma/)
  })

  it('solo lee archivos de licencia: ni código, ni carpetas, ni enlaces', async () => {
    const root = await tree({
      LICENSE: 'buena',
      'license.js': 'codigo()',
      'LICENSES/otra': 'en carpeta',
      'NOTICE.txt': '  ',
      secreto: 'secreto',
    })
    if (process.platform !== 'win32')
      await symlink(join(root, 'secreto'), join(root, 'LICENSE-enlace'))
    expect(await licenseTexts(root)).toEqual(['buena'])
  })

  it('de cargo toma lo enlazado, no lo de pruebas ni lo de compilación', () => {
    const dep = (id: string, kind: string | null) => ({ pkg: id, dep_kinds: [{ kind }] })
    const metadata = {
      packages: ['raiz', 'a', 'b', 'dev', 'build'].map((id) => ({ id, name: id })),
      resolve: {
        root: 'raiz',
        nodes: [
          { id: 'raiz', deps: [dep('a', null), dep('dev', 'dev'), dep('build', 'build')] },
          { id: 'a', deps: [dep('b', null)] },
          { id: 'b', deps: [dep('a', null)] },
          { id: 'dev', deps: [] },
          { id: 'build', deps: [] },
        ],
      },
    }
    expect(linkedCrates(metadata).map((c: { name: string }) => c.name)).toEqual(['a', 'b'])
  })

  it('rustTarget traduce las plataformas admitidas y rechaza el resto', () => {
    expect(rustTarget('linux', 'x64')).toBe('x86_64-unknown-linux-gnu')
    expect(rustTarget('win32', 'arm64')).toBe('aarch64-pc-windows-msvc')
    expect(() => rustTarget('darwin', 'x64')).toThrow(/no admitida/)
    expect(() => rustTarget('linux', '--config=x')).toThrow(/no admitida/)
  })
})

describe('renderSection', () => {
  it('escribe una vez cada texto, avisa del que falta y rechaza una sección vacía', () => {
    const text: string = renderSection('T', [
      component('b', ['IGUAL']),
      component('a', ['IGUAL']),
      component('c', []),
    ])
    expect(text.split('IGUAL')).toHaveLength(2)
    expect(text).toContain('Se aplica a: a 1.0.0, b 1.0.0')
    expect(text).toContain('no publica el texto')
    expect(() => renderSection('T', [])).toThrow(/no hay componentes/)
  })

  it('propiedad: no pierde ningún componente ni texto y no depende del orden', () => {
    const list = fc.uniqueArray(
      fc.record({
        name: fc.stringMatching(/^[a-z]{1,8}$/),
        text: fc.stringMatching(/^[A-Z]{1,12}$/),
      }),
      { selector: (c) => c.name, minLength: 1, maxLength: 20 },
    )
    fc.assert(
      fc.property(list, (items) => {
        const components = items.map((c) => component(c.name, [c.text]))
        const out: string = renderSection('T', components)
        for (const c of items) {
          expect(out).toContain(`- ${c.name} 1.0.0 `)
          expect(out.split('\n')).toContain(c.text)
        }
        expect(renderSection('T', [...components].reverse())).toBe(out)
      }),
    )
  })
})
