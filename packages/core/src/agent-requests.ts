import { type BlockDraft, blockIssues, type MethodParams, validateAnswers } from '@nexo/contracts'
import { type Entry, remember, type SessionOps } from './agent-entry.ts'
import { mapProviderError } from './agent-text.ts'
import { DomainError } from './errors.ts'
import { AgentProviderError } from './ports/agent.ts'

const MAX_TOMBSTONES = 256

export type RequestOps = Pick<
  SessionOps,
  'add' | 'replace' | 'blockOf' | 'refreshStatus' | 'reject'
>

/**
 * Permisos y preguntas de las sesiones de `AgentService`. Cada solicitud del proveedor se muestra como un bloque
 * `permission` o `question` en `pending` (la sesión pasa a `needs-input`) y se resuelve con `agent.respond`; una
 * interrupción, `request-cancelled`, el fin del turno o el cierre la dejan `cancelled`. Las solicitudes canceladas
 * desde aquí dejan una lápida acotada para aceptar el `request-cancelled` que el proveedor pueda mandar después.
 */
export class AgentRequests {
  readonly #ops: RequestOps

  constructor(ops: RequestOps) {
    this.#ops = ops
  }

  /** `permission-request` o `question-request`: crea el bloque `pending`. Devuelve `false` si lo descartó. */
  open(e: Entry, requestId: string, draft: BlockDraft): boolean {
    if (e.requests.has(requestId)) return this.#ops.reject(e, `solicitud repetida: ${requestId}`)
    const issues = blockIssues(draft)
    if (issues.length > 0) return this.#ops.reject(e, issues.join('; '))
    e.cancelledRequests.delete(requestId)
    const block = this.#ops.add(e, draft)
    if (block === undefined) return false
    e.requests.set(requestId, {
      blockId: block.id,
      kind: draft.type === 'permission' ? 'permission' : 'question',
    })
    this.#ops.refreshStatus(e)
    return true
  }

  /** `request-cancelled` del proveedor: cancela la solicitud pendiente o consume su lápida. */
  cancelled(e: Entry, requestId: string): boolean {
    if (e.requests.has(requestId)) {
      this.#resolve(e, requestId, 'cancelled')
      return true
    }
    if (e.cancelledRequests.delete(requestId)) return true
    return this.#ops.reject(e, 'solicitud desconocida')
  }

  /** Permisos y preguntas pendientes pasan a `cancelled`. */
  cancelAll(e: Entry): void {
    for (const requestId of [...e.requests.keys()]) {
      this.#resolve(e, requestId, 'cancelled')
      remember(e.cancelledRequests, requestId, MAX_TOMBSTONES)
    }
  }

  /** `agent.respond`: valida la respuesta, la pasa al proveedor y, si la acepta, resuelve el bloque. */
  async respond(e: Entry, params: MethodParams<'agent.respond'>): Promise<void> {
    const block = this.#ops.blockOf(e, params.blockId)
    if (block === undefined)
      throw new DomainError('NOT_FOUND', `bloque inexistente: ${params.blockId}`)
    if (block.type !== params.type) {
      throw new DomainError('INVALID_PARAMS', `el bloque no es de tipo ${params.type}`)
    }
    if (block.type !== 'permission' && block.type !== 'question') {
      throw new DomainError('INVALID_PARAMS', 'el bloque no admite respuesta')
    }
    if (block.state !== 'pending') {
      throw new DomainError('CONFLICT', `la solicitud ya se resolvió (${block.state})`)
    }
    if (e.dead || e.closing) throw new DomainError('CONFLICT', 'la sesión está cerrada o en error')
    const entry = [...e.requests.entries()].find(([, r]) => r.blockId === block.id)
    if (entry === undefined || e.responding.has(block.id)) {
      throw new DomainError('CONFLICT', 'la solicitud ya no está pendiente')
    }
    const requestId = entry[0]

    let chosen: { kind: string } | undefined
    if (params.type === 'permission' && block.type === 'permission') {
      chosen = block.options.find((o) => o.id === params.optionId)
      if (chosen === undefined) throw new DomainError('INVALID_PARAMS', 'opción desconocida')
    } else if (params.type === 'question' && block.type === 'question') {
      const problem = validateAnswers(block.questions, params.answers)
      if (problem !== null) throw new DomainError('INVALID_PARAMS', problem)
    }

    e.responding.add(block.id)
    try {
      await e.provider.respond(
        params.type === 'permission'
          ? { type: 'permission', requestId, optionId: params.optionId }
          : { type: 'question', requestId, answers: params.answers },
      )
    } catch (error) {
      if (error instanceof AgentProviderError && error.code === 'UNKNOWN_REQUEST') {
        this.#resolve(e, requestId, 'cancelled')
      }
      throw mapProviderError(error)
    } finally {
      e.responding.delete(block.id)
    }
    if (e.requests.get(requestId) === undefined) return
    this.#resolve(e, requestId, 'answered', params, chosen?.kind)
  }

  #resolve(
    e: Entry,
    requestId: string,
    outcome: 'answered' | 'cancelled',
    params?: MethodParams<'agent.respond'>,
    optionKind?: string,
  ): void {
    const request = e.requests.get(requestId)
    if (request === undefined) return
    e.requests.delete(requestId)
    const block = this.#ops.blockOf(e, request.blockId)
    if (block?.type === 'permission' && block.state === 'pending') {
      if (outcome === 'cancelled' || params?.type !== 'permission') {
        this.#ops.replace(e, { ...block, state: 'cancelled' })
      } else {
        const accepted = optionKind?.startsWith('allow') === true
        this.#ops.replace(e, {
          ...block,
          state: accepted ? 'accepted' : 'rejected',
          selectedOptionId: params.optionId,
        })
      }
    } else if (block?.type === 'question' && block.state === 'pending') {
      if (outcome === 'cancelled' || params?.type !== 'question') {
        this.#ops.replace(e, { ...block, state: 'cancelled' })
      } else {
        this.#ops.replace(e, { ...block, state: 'answered', answers: params.answers })
      }
    }
    this.#ops.refreshStatus(e)
  }
}
