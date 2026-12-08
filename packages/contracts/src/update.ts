import { z } from 'zod'
import { LIMITS } from './limits.ts'
import { bodyText, lineText } from './text.ts'

/**
 * Actualizaciones automáticas: `update.check`, `update.apply` y los eventos `update.available` y `update.progress`.
 * La fuente son las releases **publicadas** de GitHub del repositorio; la respuesta de la API también se valida aquí
 * (`GithubRelease`), porque es entrada ajena. Los métodos viven en `updateMethods`; `methods.ts` los suma al registro.
 */

/** `x.y.z` con prerelease opcional (el mismo formato que `tools/package/collect-installers.mjs`). */
export const UPDATE_VERSION_PATTERN =
  /^\d{1,9}\.\d{1,9}\.\d{1,9}(-[0-9A-Za-z][0-9A-Za-z.-]{0,63})?$/
export const UpdateVersion = z.string().max(96).regex(UPDATE_VERSION_PATTERN)
export type UpdateVersion = z.infer<typeof UpdateVersion>

/** `owner/nombre` de GitHub. */
export const UPDATE_REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/
export const UpdateRepo = z
  .string()
  .regex(UPDATE_REPO_PATTERN)
  .refine((r) => !['.', '..'].includes(r.split('/')[1] ?? ''), { message: 'repositorio no válido' })

/** Cómo está instalada la copia que corre (la decide el daemon). */
export const INSTALL_KINDS = ['appimage', 'nsis', 'deb', 'msi', 'dev', 'unknown'] as const
export const InstallKind = z.enum(INSTALL_KINDS)
export type InstallKind = z.infer<typeof InstallKind>

/**
 * `replace`: el daemon sustituye el archivo (AppImage) y el escritorio relanza la app; `installer`: el daemon deja el
 * instalador verificado y el escritorio lo ejecuta (NSIS); `manual`: solo se avisa con el enlace a la release.
 */
export const UPDATE_APPLY_MODES = ['replace', 'installer', 'manual'] as const
export const UpdateApplyMode = z.enum(UPDATE_APPLY_MODES)
export type UpdateApplyMode = z.infer<typeof UpdateApplyMode>

export const UPDATE_PHASES = [
  'idle',
  'checking',
  'downloading',
  'verifying',
  'installing',
  /** Lista: falta relanzar la app (o ejecutar el instalador). */
  'ready',
  'error',
] as const
export const UpdatePhase = z.enum(UPDATE_PHASES)
export type UpdatePhase = z.infer<typeof UpdatePhase>

/** Qué hace el escritorio cuando la actualización está lista. */
export const UPDATE_READY_ACTIONS = ['relaunch', 'run-installer'] as const
export const UpdateReadyAction = z.enum(UPDATE_READY_ACTIONS)
export type UpdateReadyAction = z.infer<typeof UpdateReadyAction>

/** Página de una release del repositorio (nunca otra cosa: se abre en el navegador del sistema). */
export const UpdateReleaseUrl = z
  .string()
  .max(2048)
  .regex(/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/releases(\/[A-Za-z0-9._%/-]*)?$/)

const Millis = z.int().nonnegative()

export const UpdateProgress = z.strictObject({
  phase: UpdatePhase,
  receivedBytes: z.int().nonnegative().max(LIMITS.maxUpdateAssetBytes),
  totalBytes: z.int().positive().max(LIMITS.maxUpdateAssetBytes).optional(),
})
export type UpdateProgress = z.infer<typeof UpdateProgress>

export const UpdateStatus = z.strictObject({
  /** `false` con `NEXO_UPDATE_CHECK=0` (o en desarrollo sin forzarlo): no se consulta nada. */
  enabled: z.boolean(),
  current: UpdateVersion,
  /** Última versión publicada conocida (puede ser igual o menor que la actual). */
  latest: UpdateVersion.optional(),
  /** Hay una versión publicada mayor que la actual. Nunca se baja de versión. */
  available: z.boolean(),
  install: InstallKind,
  apply: UpdateApplyMode,
  releaseUrl: UpdateReleaseUrl.optional(),
  publishedAt: z.string().max(40).optional(),
  /** Notas de la release, saneadas y truncadas. Texto plano. */
  notes: bodyText(LIMITS.maxUpdateNotesBytes).optional(),
  checkedAt: Millis.optional(),
  phase: UpdatePhase,
  progress: UpdateProgress.optional(),
  /** Con `phase: 'ready'`, lo que tiene que hacer el escritorio. */
  ready: UpdateReadyAction.optional(),
  /** Último fallo (consulta o aplicación), legible. */
  reason: lineText(512).optional(),
})
export type UpdateStatus = z.infer<typeof UpdateStatus>

// ---- Respuesta de la API de GitHub (`GET /repos/{repo}/releases/latest`): entrada ajena, validación laxa ----

export const GithubReleaseAsset = z.looseObject({
  name: z.string().min(1).max(256),
  browser_download_url: z.string().max(2048),
  size: z.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
})
export type GithubReleaseAsset = z.infer<typeof GithubReleaseAsset>

export const GithubRelease = z.looseObject({
  tag_name: z.string().min(1).max(128),
  html_url: z.string().max(2048),
  draft: z.boolean(),
  prerelease: z.boolean(),
  published_at: z.string().max(40).nullable().optional(),
  body: z.string().nullable().optional(),
  assets: z.array(GithubReleaseAsset).max(LIMITS.maxUpdateAssets),
})
export type GithubRelease = z.infer<typeof GithubRelease>

export const updateMethods = {
  /**
   * Estado de las actualizaciones. Sin `refresh` puede devolver lo de la última consulta (caché corta); con él consulta
   * a GitHub ahora (si están activadas). Un fallo de red no rompe la respuesta: sale en `reason`.
   */
  'update.check': {
    params: z.strictObject({ refresh: z.boolean().optional() }),
    result: UpdateStatus,
  },
  /**
   * Descarga la versión disponible, comprueba su SHA-256 contra `SHA256SUMS` de la misma release y la deja lista. Con
   * `apply: 'manual'` o sin versión nueva responde `CONFLICT`; si la suma falta o no coincide no instala nada.
   */
  'update.apply': {
    params: z.strictObject({}),
    result: z.strictObject({ ready: UpdateReadyAction, version: UpdateVersion }),
  },
} as const

export type UpdateMethodName = keyof typeof updateMethods
export const UPDATE_METHOD_NAMES = Object.keys(updateMethods) as UpdateMethodName[]
