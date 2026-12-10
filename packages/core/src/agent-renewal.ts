import { type AgentSessionId, type Block, ProviderSessionToken } from '@nexo/contracts'
import type { Entry, SessionOps } from './agent-entry.ts'
import { mapProviderError } from './agent-text.ts'
import { DomainError } from './errors.ts'
import { blocksContextTokens } from './memory-select.ts'
import { estimateTokens } from './memory-tokens.ts'
import type { AgentProviderPort, AgentProviderSession } from './ports/agent.ts'
import type { ClockPort, LoggerPort } from './ports/misc.ts'
import type { Unsubscribe } from './ports/pty.ts'

/** Lo que `AgentService` necesita de la memoria: el bloque (ya armado y escapado) o `null` si no hay o está apagada. */
export type AgentMemorySource = {
  /** Bloque para una sesión nueva en `cwd`. */
  newSession(cwd: string): Promise<string | null>
  /** Bloque para renovar una sesión: memoria del proyecto más sus últimos turnos tal cual. */
  renewal(cwd: string, sessionId: AgentSessionId, blocks: readonly Block[]): Promise<string | null>
  /** Umbral vigente de renovación automática (puede cambiar en caliente); sin él vale `config.renewAtTokens`. */
  renewAtTokens?(): number | undefined
}

export type RenewalDeps = {
  providers: ReadonlyMap<string, AgentProviderPort>
  memory: AgentMemorySource | undefined
  clock: ClockPort
  logger: LoggerPort | undefined
  /** Umbral de `AgentServiceConfig.renewAtTokens` (0 = apagada) cuando la memoria no da uno vigente. */
  renewAtTokens: number
  publishSession: SessionOps['publishSession']
  /** Conecta los eventos de la sesión nueva del proveedor al servicio. */
  listen(e: Entry, session: AgentProviderSession): Unsubscribe
}

/**
 * Memoria al abrir y renovación de sesiones de `AgentService` (F3.5.3, ADR 0007 punto 5). Al abrir se siembra la
 * memoria del proyecto; al terminar un turno, si el contexto estimado pasa del umbral, la sesión del proveedor se
 * reabre sembrada con la memoria y los últimos turnos (también a mano con `agent.renew`). El documento, el id de
 * sesión y el panel no cambian.
 */
export class AgentRenewal {
  readonly #deps: RenewalDeps

  constructor(deps: RenewalDeps) {
    this.#deps = deps
  }

  /** Bloque de memoria ya preparado para el proveedor, o `undefined` si no hay que inyectar nada. */
  async memoryFor(port: AgentProviderPort, cwd: string): Promise<string | undefined> {
    const injection = port.memoryInjection
    const source = this.#deps.memory
    if (injection === undefined || source === undefined) return undefined
    try {
      const block = await source.newSession(cwd)
      return block === null ? undefined : injection.prepare(block)
    } catch (error) {
      this.#deps.logger?.warn('no se pudo preparar la memoria para la sesión nueva', { error })
      return undefined
    }
  }

  /** Contexto estimado de la sesión actual del proveedor: la siembra más lo dicho desde entonces. */
  contextTokens(e: Entry): number {
    return e.seedTokens + blocksContextTokens(e.blocks, e.renewBase) + e.compactedTokens
  }

  #renewLimit(): number {
    const source = this.#deps.memory
    const live =
      source?.renewAtTokens === undefined ? this.#deps.renewAtTokens : source.renewAtTokens()
    return live !== undefined && live > 0 ? live : 0
  }

  #supports(e: Entry): boolean {
    return (
      this.#deps.memory !== undefined &&
      this.#deps.providers.get(e.providerId)?.memoryInjection !== undefined
    )
  }

  /**
   * Renovación manual (`agent.renew`): la misma que la automática, a petición y sin esperar al umbral. Solo con la
   * memoria encendida (sin ella no hay nada que sembrar) y entre turnos.
   */
  async renew(e: Entry): Promise<void> {
    if (e.dead || e.closing) throw new DomainError('CONFLICT', 'la sesión está cerrada o en error')
    if (e.active) throw new DomainError('CONFLICT', 'hay un turno en curso')
    if (e.renewing) throw new DomainError('CONFLICT', 'la sesión ya se está renovando')
    if (e.status === 'needs-input')
      throw new DomainError('CONFLICT', 'la sesión espera una respuesta')
    if (!this.#supports(e)) {
      throw new DomainError('PROVIDER_UNAVAILABLE', 'el proveedor no admite memoria')
    }
    e.renewing = true
    this.#deps.publishSession(e)
    let done: boolean
    try {
      done = await this.#renew(e, false)
    } catch (error) {
      throw mapProviderError(error)
    } finally {
      e.renewing = false
      this.#deps.publishSession(e)
    }
    if (!done) {
      throw new DomainError('CONFLICT', 'no hay memoria que sembrar (¿está apagada o vacía?)')
    }
  }

  /** Al terminar un turno: renueva en segundo plano si el contexto pasó del umbral. */
  maybeRenew(e: Entry): void {
    const renewAt = this.#renewLimit()
    if (renewAt === 0 || e.renewing || e.renewOff || e.status === 'error') return
    if (!this.#supports(e)) return
    // Si la siembra ya pesa casi como el umbral, renovar en cada turno no serviría de nada.
    const limit = Math.max(renewAt, e.seedTokens * 2)
    if (this.contextTokens(e) < limit) return
    e.renewing = true
    this.#deps.publishSession(e)
    void this.#renew(e, true)
      .catch((error: unknown) => {
        e.renewOff = true
        this.#deps.logger?.warn('no se pudo renovar la sesión; sigue la actual', { error })
      })
      .finally(() => {
        e.renewing = false
        this.#deps.publishSession(e)
      })
  }

  /**
   * Abre una sesión nueva del proveedor sembrada con la memoria y los últimos turnos, y cierra la anterior. El
   * documento, el id de sesión y el panel no cambian (se ve como la misma pestaña). Si algo falla, la sesión
   * actual queda como estaba.
   */
  async #renew(e: Entry, auto: boolean): Promise<boolean> {
    const port = this.#deps.providers.get(e.providerId)
    const injection = port?.memoryInjection
    const source = this.#deps.memory
    if (port === undefined || injection === undefined || source === undefined) return false
    const block = await source.renewal(e.cwd, e.id, e.blocks)
    if (block === null) {
      if (auto) e.renewOff = true
      return false
    }
    const prepared = injection.prepare(block)
    const next = await port.open({
      cwd: e.cwd,
      ...(e.model === undefined ? {} : { model: e.model }),
      ...(e.effort === undefined ? {} : { effort: e.effort }),
      permissionMode: e.permissionMode,
      memory: prepared,
    })
    if (e.dead || e.closing || e.active) {
      await next.close().catch(() => undefined)
      return false
    }
    const old = e.provider
    e.offEvents?.()
    e.provider = next
    e.offEvents = this.#deps.listen(e, next)
    const token = ProviderSessionToken.safeParse(next.providerSessionId)
    if (token.success) e.providerSessionId = token.data
    else delete e.providerSessionId
    e.renewBase = e.blocks.reduce((max, b) => Math.max(max, b.index), -1)
    e.compactedTokens = 0
    e.seedTokens = estimateTokens(prepared)
    e.seeded = true
    e.renewals++
    e.updatedAt = this.#deps.clock.now()
    this.#deps.publishSession(e)
    await old.close().catch((error: unknown) => {
      this.#deps.logger?.warn('no se pudo cerrar la sesión anterior del proveedor', { error })
    })
    return true
  }
}
