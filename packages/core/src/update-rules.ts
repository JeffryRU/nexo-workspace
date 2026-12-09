import {
  GithubRelease,
  type InstallKind,
  LIMITS,
  sanitizeBodyText,
  truncateUtf8,
  UPDATE_VERSION_PATTERN,
  type UpdateApplyMode,
  UpdateReleaseUrl,
} from '@nexo/contracts'

/** Reglas puras de las actualizaciones automáticas: versiones, recursos, sumas y URLs. Sin E/S. */

type Identifier = number | string
export type ParsedVersion = {
  major: number
  minor: number
  patch: number
  prerelease: Identifier[]
}

/** `x.y.z[-pre]` según SemVer 2.0 (sin metadatos de compilación); `undefined` si no lo es. */
export function parseVersion(value: string): ParsedVersion | undefined {
  if (typeof value !== 'string' || !UPDATE_VERSION_PATTERN.test(value)) return undefined
  const dash = value.indexOf('-')
  const core = dash === -1 ? value : value.slice(0, dash)
  const pre = dash === -1 ? undefined : value.slice(dash + 1)
  const [major, minor, patch] = core.split('.').map(Number) as [number, number, number]
  const prerelease: Identifier[] = []
  if (pre !== undefined) {
    for (const part of pre.split('.')) {
      if (part === '') return undefined
      if (/^\d+$/.test(part)) {
        // SemVer: un identificador numérico no lleva ceros a la izquierda.
        if (part.length > 1 && part.startsWith('0')) return undefined
        prerelease.push(Number(part))
      } else prerelease.push(part)
    }
  }
  return { major, minor, patch, prerelease }
}

function compareIdentifiers(a: Identifier, b: Identifier): number {
  if (typeof a === 'number' && typeof b === 'number') return Math.sign(a - b)
  if (typeof a === 'number') return -1
  if (typeof b === 'number') return 1
  return a < b ? -1 : a > b ? 1 : 0
}

/** Precedencia SemVer: -1, 0 o 1. Lanza si alguna no es una versión válida. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (x === undefined || y === undefined) throw new Error('versión no válida')
  for (const k of ['major', 'minor', 'patch'] as const) {
    if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1
  }
  // Una versión con prerelease es menor que la misma sin él.
  if (x.prerelease.length === 0 || y.prerelease.length === 0) {
    if (x.prerelease.length === y.prerelease.length) return 0
    return x.prerelease.length === 0 ? 1 : -1
  }
  const n = Math.min(x.prerelease.length, y.prerelease.length)
  for (let i = 0; i < n; i++) {
    const c = compareIdentifiers(x.prerelease[i] as Identifier, y.prerelease[i] as Identifier)
    if (c !== 0) return c < 0 ? -1 : 1
  }
  if (x.prerelease.length === y.prerelease.length) return 0
  return x.prerelease.length < y.prerelease.length ? -1 : 1
}

/** `true` solo si `candidate` es estrictamente mayor que `current` (nunca se baja de versión). */
export function isNewerVersion(candidate: string, current: string): boolean {
  if (parseVersion(candidate) === undefined || parseVersion(current) === undefined) return false
  return compareVersions(candidate, current) > 0
}

/** Versión de una etiqueta `v1.2.3` (o `1.2.3`); `undefined` si no lo es. */
export function versionFromTag(tag: string): string | undefined {
  const value = tag.startsWith('v') ? tag.slice(1) : tag
  return parseVersion(value) === undefined ? undefined : value
}

/** Cómo se aplica una actualización según la instalación. */
export function applyModeFor(install: InstallKind): UpdateApplyMode {
  if (install === 'appimage') return 'replace'
  if (install === 'nsis') return 'installer'
  return 'manual'
}

/** Nombre del recurso de la release para esta instalación (los de `collect-installers.mjs`). */
export function assetNameFor(version: string, install: InstallKind): string | undefined {
  if (parseVersion(version) === undefined) return undefined
  const stem = `nexo-workspace_${version}`
  if (install === 'appimage') return `${stem}_linux_x64.AppImage`
  if (install === 'nsis') return `${stem}_windows_x64-setup.exe`
  return undefined
}

export const SUMS_ASSET_NAME = 'SHA256SUMS'

/**
 * Lee un `SHA256SUMS` (`<hash hex>  <nombre>` o `<hash> *<nombre>`). Lanza si una línea está mal formada, si el
 * texto pasa del tope o si un nombre tiene dos sumas distintas: un archivo de sumas dudoso no se usa.
 */
export function parseSha256Sums(text: string): Map<string, string> {
  if (typeof text !== 'string') throw new Error('sumas no válidas')
  if (text.length > LIMITS.maxUpdateSumsBytes)
    throw new Error('el archivo de sumas es demasiado grande')
  const sums = new Map<string, string>()
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '') continue
    const match = /^([0-9a-fA-F]{64}) [ *]([^\s/\\]{1,256})$/.exec(raw)
    if (match === null) throw new Error('línea de sumas mal formada')
    const hash = (match[1] as string).toLowerCase()
    const name = match[2] as string
    const known = sums.get(name)
    if (known !== undefined && known !== hash) throw new Error(`dos sumas distintas para ${name}`)
    sums.set(name, hash)
  }
  return sums
}

/** Hosts a los que se permite ir (API, páginas y descargas de releases con sus redirecciones). */
export const GITHUB_HOSTS: readonly string[] = [
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]

type HttpsParts = { host: string; path: string; query: string; fragment: string }

/**
 * Descompone una URL `https:` sin depender de `URL` (core no tiene DOM ni Node). Estricta a propósito: rechaza
 * usuario/contraseña, puertos distintos de 443, barras invertidas, espacios y controles, que un parser WHATWG
 * interpretaría de otra forma.
 */
function parseHttpsUrl(value: string): HttpsParts | undefined {
  if (typeof value !== 'string' || value.length > 8192) return undefined
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    // Espacios, controles, `\` y todo lo que no es ASCII imprimible.
    if (c <= 0x20 || c === 0x5c || c >= 0x7f) return undefined
  }
  const m = /^https:\/\/([A-Za-z0-9.-]+)(?::(\d{1,5}))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(value)
  if (m === null) return undefined
  if (m[2] !== undefined && m[2] !== '443') return undefined
  return {
    host: (m[1] as string).toLowerCase(),
    path: m[3] ?? '/',
    query: m[4] ?? '',
    fragment: m[5] ?? '',
  }
}

/** `https:` a un host de GitHub, sin usuario, contraseña ni puerto distinto del 443. */
export function isAllowedGithubUrl(value: string): boolean {
  const url = parseHttpsUrl(value)
  return url !== undefined && GITHUB_HOSTS.includes(url.host)
}

/** URL de descarga de un recurso de una release de `repo` (y solo de ese repositorio). */
export function isReleaseDownloadUrl(value: string, repo: string, fileName: string): boolean {
  const url = parseHttpsUrl(value)
  if (url === undefined || url.host !== 'github.com' || url.query !== '' || url.fragment !== '')
    return false
  const parts = url.path.split('/')
  // ['', owner, repo, 'releases', 'download', tag, name]
  if (parts.length !== 7) return false
  const [, owner = '', name = '', releases, download, tag = '', file] = parts
  if (`${owner}/${name}`.toLowerCase() !== repo.toLowerCase()) return false
  if (releases !== 'releases' || download !== 'download') return false
  if (tag === '' || tag === '.' || tag === '..' || tag.includes('%')) return false
  return file === fileName
}

export type ReleaseAsset = { name: string; url: string; size: number }

export type ReleaseView = {
  version: string
  releaseUrl: string
  publishedAt?: string
  notes?: string
  /** El instalador de esta instalación, si la release lo trae. */
  asset?: ReleaseAsset
  sums?: ReleaseAsset
}

export type ReleaseInterpretation =
  | { ok: true; release: ReleaseView }
  | { ok: false; reason: string }

/**
 * Valida la respuesta de `/releases/latest` y la reduce a lo que importa. Rechaza borradores, prereleases, etiquetas
 * que no son versiones, páginas de otro repositorio y recursos con URLs fuera de la release.
 */
export function interpretRelease(
  raw: unknown,
  options: { repo: string; install: InstallKind },
): ReleaseInterpretation {
  const parsed = GithubRelease.safeParse(raw)
  if (!parsed.success) return { ok: false, reason: 'respuesta de GitHub no válida' }
  const r = parsed.data
  if (r.draft || r.prerelease)
    return { ok: false, reason: 'la release no está publicada como estable' }
  const version = versionFromTag(r.tag_name)
  if (version === undefined)
    return { ok: false, reason: 'la etiqueta de la release no es una versión' }
  const prefix = `https://github.com/${options.repo}/releases`.toLowerCase()
  if (
    !UpdateReleaseUrl.safeParse(r.html_url).success ||
    !r.html_url.toLowerCase().startsWith(prefix)
  ) {
    return { ok: false, reason: 'la release no es de este repositorio' }
  }
  const release: ReleaseView = { version, releaseUrl: r.html_url }
  if (typeof r.published_at === 'string' && r.published_at !== '')
    release.publishedAt = r.published_at
  if (typeof r.body === 'string' && r.body.trim() !== '') {
    const notes = truncateUtf8(sanitizeBodyText(r.body), LIMITS.maxUpdateNotesBytes)
    if (notes.trim() !== '') release.notes = notes
  }
  const find = (name: string | undefined): ReleaseAsset | undefined => {
    if (name === undefined) return undefined
    const matches = r.assets.filter((a) => a.name === name)
    if (matches.length !== 1) return undefined
    const a = matches[0] as (typeof r.assets)[number]
    if (!isReleaseDownloadUrl(a.browser_download_url, options.repo, name)) return undefined
    return { name, url: a.browser_download_url, size: a.size }
  }
  const asset = find(assetNameFor(version, options.install))
  const sums = find(SUMS_ASSET_NAME)
  if (asset !== undefined) release.asset = asset
  if (sums !== undefined) release.sums = sums
  return { ok: true, release }
}
