import type {
  CredentialFlags,
  CredentialName,
  MethodParams,
  MethodResult,
  SettingsMethodName,
  SettingsPlatform,
  SettingsView,
} from '@nexo/contracts'
import { DomainError } from './errors.ts'
import type { EventBusPort, LoggerPort } from './ports/misc.ts'

/** Los métodos `settings.*`; los implementa `SettingsService`. */
export type SettingsHandlers = {
  [M in SettingsMethodName]: (params: MethodParams<M>) => MethodResult<M> | Promise<MethodResult<M>>
}

/** Credenciales que cambian: el valor nuevo o `null` para quitarla. Solo viajan del servicio al daemon. */
export type CredentialChanges = Partial<Record<CredentialName, string | null>>

export type SettingsServiceDeps = {
  bus: EventBusPort
  platform: SettingsPlatform
  /** La carpeta personal del usuario según el sistema; la pone la raíz de composición. */
  systemDefaultCwd: string
  /** Carpeta elegida por el usuario en otra ejecución (el daemon ya comprobó que exista). */
  savedDefaultCwd?: string
  /** Comprueba que la ruta sea un directorio existente. Un fallo cuenta como «no». */
  isDirectory: (path: string) => Promise<boolean>
  /** Guarda la carpeta elegida (`undefined`: la del sistema). Si lanza, no se aplica nada y el método falla. */
  onSaveDefaultCwd?: (defaultCwd: string | undefined) => Promise<void>
  /** Aplica las credenciales en la memoria del daemon. Nunca se guardan ni se registran. */
  onCredentials?: (changes: CredentialChanges) => void
  logger?: LoggerPort
}

/**
 * Ajustes en caliente (`settings.*`): la carpeta predeterminada de agentes y terminales y las credenciales en
 * memoria. Las llamadas a `configure` se encolan (una a la vez): se valida, se guarda y luego se aplica todo junto,
 * así que un fallo no deja nada a medias. Cada cambio avisa con `settings.changed`.
 */
export class SettingsService {
  readonly #d: SettingsServiceDeps
  #userDefaultCwd: string | undefined
  readonly #credentials: CredentialFlags = { claudeOAuthToken: false, anthropicApiKey: false }
  #configuring: Promise<unknown> = Promise.resolve()

  constructor(deps: SettingsServiceDeps) {
    this.#d = deps
    this.#userDefaultCwd = deps.savedDefaultCwd
  }

  /** Carpeta efectiva: la del usuario si la eligió; si no, la del sistema. */
  defaultCwd(): string {
    return this.#userDefaultCwd ?? this.#d.systemDefaultCwd
  }

  get handlers(): SettingsHandlers {
    return {
      'settings.get': () => this.view(),
      'settings.configure': (p) => this.configure(p),
    }
  }

  view(): SettingsView {
    return {
      defaultCwd: this.defaultCwd(),
      defaultCwdSource: this.#userDefaultCwd === undefined ? 'system' : 'user',
      systemDefaultCwd: this.#d.systemDefaultCwd,
      platform: this.#d.platform,
      credentials: { ...this.#credentials },
    }
  }

  configure(
    params: MethodParams<'settings.configure'>,
  ): Promise<MethodResult<'settings.configure'>> {
    const run = this.#configuring.then(() => this.#configure(params))
    this.#configuring = run.catch(() => undefined)
    return run
  }

  async #configure(params: MethodParams<'settings.configure'>): Promise<SettingsView> {
    const changes = credentialChanges(params.credentials)
    const apply = this.#d.onCredentials
    if (Object.keys(changes).length > 0 && apply === undefined) {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'este daemon no admite credenciales en memoria')
    }
    let nextCwd = this.#userDefaultCwd
    if (params.defaultCwd !== undefined) {
      nextCwd = params.defaultCwd ?? undefined
      if (nextCwd !== undefined) {
        const ok = await this.#d.isDirectory(nextCwd).catch(() => false)
        if (!ok) {
          throw new DomainError('INVALID_PARAMS', 'la carpeta no existe o no es un directorio')
        }
      }
      if (nextCwd !== this.#userDefaultCwd && this.#d.onSaveDefaultCwd !== undefined) {
        try {
          await this.#d.onSaveDefaultCwd(nextCwd)
        } catch (error) {
          this.#d.logger?.error('ajustes: no se pudo guardar la carpeta predeterminada', { error })
          throw new DomainError('INTERNAL', 'no se pudieron guardar los ajustes')
        }
      }
    }
    if (apply !== undefined && Object.keys(changes).length > 0) {
      apply(changes)
      for (const [name, value] of Object.entries(changes) as [CredentialName, string | null][]) {
        this.#credentials[name] = value !== null
      }
    }
    this.#userDefaultCwd = nextCwd
    const view = this.view()
    this.#d.bus.publish({ event: 'settings.changed', data: view })
    return view
  }
}

function credentialChanges(
  update: MethodParams<'settings.configure'>['credentials'],
): CredentialChanges {
  const changes: CredentialChanges = {}
  if (update === undefined) return changes
  if (update.claudeOAuthToken !== undefined) changes.claudeOAuthToken = update.claudeOAuthToken
  if (update.anthropicApiKey !== undefined) changes.anthropicApiKey = update.anthropicApiKey
  return changes
}
