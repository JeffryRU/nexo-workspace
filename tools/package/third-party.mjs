// Avisos de licencias de terceros del paquete y los instaladores: `THIRD-PARTY-NOTICES.txt`.
//
// - npm: el cierre de `dependencies` de lo que se empaqueta (daemon, pty host, CLI, MCP y web). Puede nombrar algún
//   paquete que esbuild o Vite descartan: sobrar un aviso no hace daño, faltar sí.
// - Rust: los crates enlazados en el ejecutable de escritorio, según `cargo metadata` (solo para los instaladores).
// - Node lleva su propio `node/LICENSE`, sacado del archivo oficial (node-runtime.mjs).
import { execFile } from 'node:child_process'
import { readdir, readFile, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const NOTICES = 'THIRD-PARTY-NOTICES.txt'
export const RUST_TITLE = 'Crates de Rust (ejecutable de escritorio)'
const NPM_TITLE = 'Paquetes npm (daemon, CLI, MCP e interfaz web)'
const LICENSE_FILE = /^(licen[cs]e|notice|copying|copyright|unlicense)/i
const NOT_TEXT = /\.(js|mjs|cjs|ts|json|rs|html)$/i

/** Lo que entra en el paquete: [carpeta del espacio de trabajo]. */
export const SHIPPED = [
  'apps/daemon',
  'apps/cli',
  'apps/mcp',
  'apps/web',
  'packages/adapters/pty-host',
]

/** Textos de licencia de la raíz de un paquete, ordenados por nombre. */
export async function licenseTexts(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const names = entries
    .filter((e) => e.isFile() && LICENSE_FILE.test(e.name) && !NOT_TEXT.test(e.name))
    .map((e) => e.name)
    .sort()
  const texts = await Promise.all(names.map((n) => readFile(join(dir, n), 'utf8')))
  return texts.map(normalize).filter((t) => t !== '')
}

const normalize = (text) =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .trim()

/** Carpeta real de `name` tal como la resolvería Node desde `from` (sin pasar por `exports`). */
async function findPackage(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, 'node_modules', name)
    try {
      await readFile(join(candidate, 'package.json'))
      return await realpath(candidate)
    } catch {
      if (dirname(dir) === dir) throw new Error(`no se encuentra ${name} desde ${from}`)
    }
  }
}

function npmLicense(pkg) {
  const value = pkg.license ?? pkg.licenses
  if (typeof value === 'string') return value
  const list = (Array.isArray(value) ? value : [value]).map((v) => v?.type).filter(Boolean)
  return list.length > 0 ? list.join(' OR ') : 'sin declarar'
}

/** Cierre de `dependencies` a partir de `roots`; los paquetes `@nexo/*` se recorren pero no se listan. */
export async function collectNpm(root, roots = SHIPPED) {
  const found = new Map()
  const seen = new Set()
  const queue = await Promise.all(roots.map((r) => realpath(join(root, r))))
  while (queue.length > 0) {
    const dir = queue.pop()
    if (seen.has(dir)) continue
    seen.add(dir)
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    for (const name of Object.keys(pkg.dependencies ?? {})) queue.push(await findPackage(name, dir))
    if (pkg.name.startsWith('@nexo/')) continue
    const texts = await licenseTexts(dir)
    if (pkg.name === 'node-pty') texts.push(...(await nodePtyExtras(root, dir)))
    found.set(`${pkg.name}@${pkg.version}`, {
      name: pkg.name,
      version: pkg.version,
      license: npmLicense(pkg),
      url: `https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}`,
      texts,
    })
  }
  return [...found.values()]
}

/** node-pty lleva dentro winpty y la ConPTY de Windows Terminal; esta última sin su licencia. */
async function nodePtyExtras(root, dir) {
  return [
    ...(await licenseTexts(join(dir, 'deps/winpty'))),
    normalize(await readFile(join(root, 'tools/package/licenses/windows-terminal.txt'), 'utf8')),
  ]
}

export function rustTarget(platform, arch) {
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[arch]
  const os = { linux: 'unknown-linux-gnu', win32: 'pc-windows-msvc' }[platform]
  if (cpu === undefined || os === undefined) {
    throw new Error(`plataforma no admitida: ${platform}-${arch}`)
  }
  return `${cpu}-${os}`
}

/** Paquetes alcanzables desde la raíz por dependencias normales (ni `dev` ni `build`), sin la propia raíz. */
export function linkedCrates(metadata) {
  const packages = new Map(metadata.packages.map((p) => [p.id, p]))
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]))
  const rootId = metadata.resolve.root
  const seen = new Set([rootId])
  const queue = [rootId]
  while (queue.length > 0) {
    for (const dep of nodes.get(queue.pop()).deps) {
      if (seen.has(dep.pkg) || !dep.dep_kinds.some((k) => k.kind === null)) continue
      seen.add(dep.pkg)
      queue.push(dep.pkg)
    }
  }
  seen.delete(rootId)
  return [...seen].map((id) => packages.get(id))
}

export async function collectRust(root, { platform, arch }) {
  const { stdout } = await execFileAsync(
    'cargo',
    [
      'metadata',
      '--format-version',
      '1',
      '--locked',
      '--filter-platform',
      rustTarget(platform, arch),
    ],
    { cwd: join(root, 'apps/desktop/src-tauri'), maxBuffer: 256 * 1024 * 1024 },
  )
  return Promise.all(
    linkedCrates(JSON.parse(stdout)).map(async (crate) => ({
      name: crate.name,
      version: crate.version,
      license: crate.license ?? 'sin declarar',
      url: `https://crates.io/crates/${crate.name}/${crate.version}`,
      authors: crate.authors,
      texts: await licenseTexts(dirname(crate.manifest_path)),
    })),
  )
}

const byName = (a, b) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1

/** Una sección: lista de componentes y, después, cada texto distinto una sola vez con quién lo usa. */
export function renderSection(title, components) {
  if (components.length === 0) throw new Error(`no hay componentes en «${title}»`)
  const sorted = [...components].sort(byName)
  const users = new Map()
  const lines = [`${'='.repeat(100)}`, title, `${'='.repeat(100)}`, '']
  for (const c of sorted) {
    lines.push(`- ${c.name} ${c.version} · ${c.license} · ${c.url}`)
    if (c.texts.length === 0) {
      const authors = (c.authors ?? []).join(', ')
      lines.push(
        `  (no publica el texto de su licencia${authors === '' ? '' : `; autores: ${authors}`})`,
      )
    }
    for (const text of new Set(c.texts)) {
      users.set(text, [...(users.get(text) ?? []), `${c.name} ${c.version}`])
    }
  }
  for (const [text, names] of users) {
    lines.push('', '-'.repeat(100), `Se aplica a: ${names.join(', ')}`, '', text)
  }
  return `${lines.join('\n')}\n`
}

const HEADER = `Avisos de terceros de Nexo Workspace

Este paquete incluye software de terceros. Cada componente conserva su propia licencia, que se reproduce abajo. La
dirección de cada uno lleva a su código fuente publicado (también el de los componentes con licencia MPL-2.0, que se
usan sin modificar). Node.js lleva la suya en node/LICENSE y los iconos de Lucide, en NOTICE.
`

export async function renderNotices({ root, platform, arch, withRust }) {
  const sections = [HEADER, renderSection(NPM_TITLE, await collectNpm(root))]
  if (withRust)
    sections.push(renderSection(RUST_TITLE, await collectRust(root, { platform, arch })))
  return sections.join('\n')
}
