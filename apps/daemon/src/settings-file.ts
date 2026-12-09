import { randomBytes } from 'node:crypto'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AbsolutePath, type CredentialName, type SettingsPlatform } from '@nexo/contracts'
import { z } from 'zod'

/**
 * Ajustes en caliente guardados (`settings.configure`): `<estado>/settings.json`. Solo la carpeta predeterminada;
 * las credenciales nunca llegan a disco. Un archivo ilegible, enorme o con otra forma se ignora (se vuelve a la
 * carpeta del sistema) sin impedir arrancar.
 */
const SettingsFile = z.strictObject({
  version: z.literal(1),
  defaultCwd: AbsolutePath.optional(),
})
export type SettingsFile = z.infer<typeof SettingsFile>

const MAX_BYTES = 16 * 1024

export const settingsPath = (stateDir: string): string => join(stateDir, 'settings.json')

export async function loadSettings(
  stateDir: string,
  onInvalid?: (reason: string) => void,
): Promise<SettingsFile | undefined> {
  let raw: string
  try {
    raw = await readFile(settingsPath(stateDir), 'utf8')
  } catch {
    return undefined
  }
  try {
    if (raw.length > MAX_BYTES) throw new Error('demasiado grande')
    return SettingsFile.parse(JSON.parse(raw))
  } catch (error) {
    onInvalid?.(error instanceof Error ? error.message.slice(0, 200) : 'inválido')
    return undefined
  }
}

/** Escrituras pendientes por archivo: en Windows dos `rename` a la vez sobre el mismo destino fallan con EPERM. */
const writing = new Map<string, Promise<void>>()

/**
 * Escritura atómica (archivo temporal y `rename`), con permisos solo del usuario. Las escrituras al mismo archivo se
 * encadenan en el orden de llamada, así que gana la última.
 */
export function saveSettings(
  stateDir: string,
  settings: { defaultCwd: string | undefined },
): Promise<void> {
  const target = settingsPath(stateDir)
  const previous = writing.get(target) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(() => writeSettings(target, settings))
  const tracked = next.catch(() => {})
  writing.set(target, tracked)
  void tracked.then(() => {
    if (writing.get(target) === tracked) writing.delete(target)
  })
  return next
}

async function writeSettings(
  target: string,
  settings: { defaultCwd: string | undefined },
): Promise<void> {
  const file: SettingsFile = {
    version: 1,
    ...(settings.defaultCwd === undefined ? {} : { defaultCwd: settings.defaultCwd }),
  }
  const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`
  try {
    await writeFile(tmp, `${JSON.stringify(file)}\n`, { mode: 0o600 })
    await rename(tmp, target)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {})
    throw error
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Plataforma tal como la cuentan los ajustes. */
export function settingsPlatform(platform: NodeJS.Platform = process.platform): SettingsPlatform {
  return platform === 'linux' || platform === 'win32' || platform === 'darwin' ? platform : 'other'
}

/**
 * Carpeta predeterminada del sistema: la personal del usuario (`/home/<u>` en Linux, `C:\Users\<u>` en Windows,
 * lo que da `os.homedir()`). Si no es una ruta absoluta válida (entorno roto), la carpeta de trabajo del daemon.
 */
export function systemDefaultCwd(
  home: () => string = homedir,
  cwd: () => string = process.cwd,
): string {
  let candidate: string
  try {
    candidate = home()
  } catch {
    candidate = ''
  }
  return AbsolutePath.safeParse(candidate).success ? candidate : cwd()
}

/** Variable de entorno de cada credencial en memoria. */
export const CREDENTIAL_ENV: Readonly<Record<CredentialName, string>> = {
  claudeOAuthToken: 'CLAUDE_CODE_OAUTH_TOKEN',
  anthropicApiKey: 'ANTHROPIC_API_KEY',
}

/**
 * Credenciales en memoria del daemon. `current()` devuelve un objeto congelado nuevo tras cada cambio (el proveedor
 * descarta así sus procesos precalentados con las viejas). `onSecret` recibe cada valor nuevo para el redactor.
 */
export function createCredentialStore(onSecret: (secret: string) => void) {
  let current: Readonly<Record<string, string>> = Object.freeze({})
  return {
    current: (): Readonly<Record<string, string>> => current,
    apply(changes: Partial<Record<CredentialName, string | null>>): void {
      const next: Record<string, string> = { ...current }
      for (const [name, value] of Object.entries(changes) as [CredentialName, string | null][]) {
        const key = CREDENTIAL_ENV[name]
        if (value === null) delete next[key]
        else {
          onSecret(value)
          next[key] = value
        }
      }
      current = Object.freeze(next)
    },
  }
}
