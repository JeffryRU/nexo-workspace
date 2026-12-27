import { resolve } from 'node:path'
import {
  AnthropicApiKey,
  type CredentialName,
  CredentialSecret,
  type SettingsView,
} from '@nexo/contracts'
import { flag, parseArgv } from '../args.ts'
import type { Ctx } from '../context.ts'
import { usageError } from '../errors.ts'
import { SettingsOutput } from '../schemas.ts'
import { sanitize } from '../text.ts'

const SUBCOMMANDS = ['show', 'default-cwd', 'credential'] as const

/** Nombre de cada credencial en la línea de órdenes. */
const CREDENTIALS: Readonly<Record<string, CredentialName>> = {
  'anthropic-api-key': 'anthropicApiKey',
}
const CREDENTIAL_ARGS = Object.keys(CREDENTIALS).join('|')

/** Tope de lo que se lee de la entrada estándar para una credencial. */
export const MAX_SECRET_STDIN_BYTES = 16 * 1024

export async function settingsCommand(ctx: Ctx, args: string[]): Promise<void> {
  // Las opciones globales pueden ir antes del subcomando (`nexo settings --json show`).
  const at = args.findIndex((a) => !a.startsWith('-'))
  const sub = at === -1 ? 'show' : args[at]
  const rest = at === -1 ? args : [...args.slice(0, at), ...args.slice(at + 1)]
  switch (sub) {
    case 'show':
      return settingsShow(ctx, rest)
    case 'default-cwd':
      return settingsDefaultCwd(ctx, rest)
    case 'credential':
      return settingsCredential(ctx, rest)
    default:
      throw usageError(
        `uso: nexo settings [${SUBCOMMANDS.join('|')}] (mira \`nexo settings --help\`)`,
      )
  }
}

function render(view: SettingsView): string {
  const source = view.defaultCwdSource === 'system' ? 'la del sistema' : 'elegida'
  const has = (b: boolean) => (b ? 'en memoria' : 'no')
  return [
    `Carpeta predeterminada: ${sanitize(view.defaultCwd, 4096)} (${source})`,
    `Carpeta del sistema: ${sanitize(view.systemDefaultCwd, 4096)} · plataforma: ${view.platform}`,
    `Credenciales: clave de API de Anthropic ${has(view.credentials.anthropicApiKey)}`,
  ].join('\n')
}

async function settingsShow(ctx: Ctx, args: string[]): Promise<void> {
  const parsed = parseArgv(args)
  if (parsed.positionals.length > 0) throw usageError('uso: nexo settings [show]')
  const client = await ctx.client()
  const view = await client.call('settings.get', {})
  ctx.emit(SettingsOutput, view, () => render(view))
}

const CWD_USAGE = 'nexo settings default-cwd <ruta> | --system'

async function settingsDefaultCwd(ctx: Ctx, args: string[]): Promise<void> {
  const parsed = parseArgv(args, { system: { type: 'boolean' } })
  const system = flag(parsed, 'system')
  const [raw, ...extra] = parsed.positionals
  if (extra.length > 0 || system === (raw !== undefined)) throw usageError(`uso: ${CWD_USAGE}`)
  // Una ruta relativa se resuelve contra la carpeta actual; el daemon comprueba que exista.
  const defaultCwd = raw === undefined ? null : resolve(ctx.deps.cwd(), raw)
  const client = await ctx.client()
  const view = await client.call('settings.configure', { defaultCwd })
  ctx.emit(SettingsOutput, view, () => render(view))
}

const CREDENTIAL_USAGE = `nexo settings credential ${CREDENTIAL_ARGS} --stdin | --clear`

const SUBSCRIPTION_TOKEN =
  'Nexo no recibe tokens de suscripción de Claude: inicia sesión con `claude` en una terminal y Nexo usará esa sesión'

async function settingsCredential(ctx: Ctx, args: string[]): Promise<void> {
  const parsed = parseArgv(args, { stdin: { type: 'boolean' }, clear: { type: 'boolean' } })
  const [name, ...extra] = parsed.positionals
  if (extra.length > 0) {
    // Nunca se repite lo sobrante: podría ser el secreto escrito por error como argumento.
    throw usageError(
      `la credencial no se acepta como argumento (quedaría en el historial y en la lista de procesos); usa --stdin. Uso: ${CREDENTIAL_USAGE}`,
    )
  }
  if (name === 'claude-oauth-token') throw usageError(SUBSCRIPTION_TOKEN)
  const key = name === undefined ? undefined : CREDENTIALS[name]
  if (key === undefined) throw usageError(`uso: ${CREDENTIAL_USAGE}`)
  const fromStdin = flag(parsed, 'stdin')
  if (fromStdin === flag(parsed, 'clear')) throw usageError(`uso: ${CREDENTIAL_USAGE}`)
  let value: string | null = null
  if (fromStdin) {
    const text = (await readSecret(ctx)).trim()
    if (!CredentialSecret.safeParse(text).success) {
      throw usageError(
        'la credencial leída no es válida: debe ser ASCII imprimible sin espacios, de 8 a 4096 caracteres',
      )
    }
    if (!AnthropicApiKey.safeParse(text).success) throw usageError(SUBSCRIPTION_TOKEN)
    value = text
  }
  const client = await ctx.client()
  const view = await client.call('settings.configure', { credentials: { [key]: value } })
  ctx.emit(SettingsOutput, view, () => render(view))
}

async function readSecret(ctx: Ctx): Promise<string> {
  const decoder = new TextDecoder('utf-8')
  let text = ''
  let bytes = 0
  for await (const chunk of ctx.io.stdin()) {
    if (ctx.signal.aborted) break
    bytes += typeof chunk === 'string' ? Buffer.byteLength(chunk, 'utf8') : chunk.byteLength
    if (bytes > MAX_SECRET_STDIN_BYTES) {
      throw usageError(`la entrada estándar supera ${MAX_SECRET_STDIN_BYTES / 1024} KiB`)
    }
    text += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
  }
  return text + decoder.decode()
}
