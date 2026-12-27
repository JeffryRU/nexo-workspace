import { z } from 'zod'
import { LIMITS } from './limits.ts'

/**
 * Ajustes en caliente del daemon: se cambian sin reiniciarlo y avisan a todos los clientes con `settings.changed`.
 * La carpeta predeterminada se guarda en el estado del daemon; las credenciales viven solo en su memoria y nunca
 * se devuelven: la vista solo dice si hay una. `methods.ts` suma `settingsMethods` al registro del protocolo.
 */

function hasControl(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true
  }
  return false
}

/** Ruta absoluta de Linux (`/…`), Windows con unidad (`C:\…`, `C:/…`) o UNC (`\\servidor\…`), sin NUL ni controles. */
export const AbsolutePath = z
  .string()
  .min(1)
  .max(LIMITS.maxPathLength)
  .refine((p) => !hasControl(p), { message: 'caracteres de control en la ruta' })
  .refine((p) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\/]/.test(p), {
    message: 'la ruta debe ser absoluta',
  })
export type AbsolutePath = z.infer<typeof AbsolutePath>

/**
 * Motivos (con código `INVALID_PARAMS`) con que el daemon rechaza la carpeta de los ajustes, de un espacio o de un
 * agente. Viven aquí para que la interfaz los reconozca y los muestre junto al campo de la carpeta.
 */
export const FOLDER_ERRORS = {
  notAbsolute: 'la ruta debe ser absoluta',
  missing: 'la carpeta no existe o no es un directorio',
} as const

/** ¿Es este error un rechazo de la carpeta? (código `INVALID_PARAMS` y uno de los motivos de `FOLDER_ERRORS`). */
export function isFolderError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { code, message } = error as { code?: unknown; message?: unknown }
  return (
    code === 'INVALID_PARAMS' &&
    (message === FOLDER_ERRORS.notAbsolute || message === FOLDER_ERRORS.missing)
  )
}

export const SETTINGS_PLATFORMS = ['linux', 'win32', 'darwin', 'other'] as const
export const SettingsPlatform = z.enum(SETTINGS_PLATFORMS)
export type SettingsPlatform = z.infer<typeof SettingsPlatform>

/** De dónde sale la carpeta predeterminada: la carpeta personal del sistema o una elegida por el usuario. */
export const DefaultCwdSource = z.enum(['system', 'user'])
export type DefaultCwdSource = z.infer<typeof DefaultCwdSource>

/** Credencial de un proveedor: ASCII imprimible sin espacios (como las claves y tokens reales), con tope. */
export const CredentialSecret = z
  .string()
  .min(8)
  .max(LIMITS.maxCredentialLength)
  .regex(/^[\x21-\x7e]+$/, { message: 'la credencial solo admite ASCII imprimible sin espacios' })

/**
 * Clave de API de Anthropic. Los tokens de suscripción (`sk-ant-oat…`, de `claude setup-token`) se rechazan: las
 * condiciones de Anthropic no permiten que otra aplicación los reciba. La suscripción se usa con la sesión propia de
 * Claude Code, que Nexo no toca.
 */
export const AnthropicApiKey = CredentialSecret.refine((v) => !/^sk-ant-oat/i.test(v), {
  message:
    'es un token de suscripción, no una clave de API: Nexo no los recibe; inicia sesión con `claude`',
})

export const CREDENTIAL_NAMES = ['anthropicApiKey'] as const
export const CredentialName = z.enum(CREDENTIAL_NAMES)
export type CredentialName = z.infer<typeof CredentialName>

/** Qué credenciales en memoria hay (nunca su valor). */
export const CredentialFlags = z.strictObject({
  anthropicApiKey: z.boolean(),
})
export type CredentialFlags = z.infer<typeof CredentialFlags>

export const SettingsView = z.strictObject({
  /** Carpeta que usan los agentes y terminales nuevos cuando ni la petición ni el espacio traen una. */
  defaultCwd: AbsolutePath,
  defaultCwdSource: DefaultCwdSource,
  /** La carpeta personal del usuario según el sistema (`/home/<u>`, `C:\Users\<u>`). */
  systemDefaultCwd: AbsolutePath,
  platform: SettingsPlatform,
  credentials: CredentialFlags,
})
export type SettingsView = z.infer<typeof SettingsView>

/** `null` quita la credencial en memoria (vuelve a mandar el entorno con el que arrancó el daemon). */
export const CredentialsUpdate = z
  .strictObject({
    anthropicApiKey: AnthropicApiKey.nullable().optional(),
  })
  .refine((c) => Object.values(c).some((v) => v !== undefined), {
    message: 'indica al menos una credencial',
  })
export type CredentialsUpdate = z.infer<typeof CredentialsUpdate>

export const settingsMethods = {
  'settings.get': { params: z.strictObject({}), result: SettingsView },
  /**
   * Cambia los ajustes en caliente. `defaultCwd`: carpeta absoluta que exista (el daemon lo comprueba; `null`
   * vuelve a la del sistema). Las credenciales solo valen para las sesiones de Claude que se abran después.
   */
  'settings.configure': {
    params: z
      .strictObject({
        defaultCwd: AbsolutePath.nullable().optional(),
        credentials: CredentialsUpdate.optional(),
      })
      .refine((p) => p.defaultCwd !== undefined || p.credentials !== undefined, {
        message: 'indica defaultCwd o credentials',
      }),
    result: SettingsView,
  },
} as const

export type SettingsMethodName = keyof typeof settingsMethods
export const SETTINGS_METHOD_NAMES = Object.keys(settingsMethods) as SettingsMethodName[]
