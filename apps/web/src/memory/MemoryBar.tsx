import { createSignal, Show } from 'solid-js'
import type { AgentPaneModel } from '../agent/pane-model.ts'
import { es, format } from '../i18n/es.ts'
import { Icon } from '../ui/Icon.tsx'
import { useMemoryStatus } from './queries.ts'
import { formatTokens } from './view.ts'
import './memory.css'

/**
 * Franja del panel de agente (F3.5.4): avisa de que la sesión recibió memoria del proyecto y ofrece renovarla a
 * mano. No ocupa sitio si la sesión no recibió memoria y la memoria está apagada.
 * Con `inline` (modo compacto del panel) no pinta franja: el aviso y el botón son iconos que se integran en la fila
 * de fichas del redactor, con el mismo texto accesible.
 */
export function MemoryBar(props: { model: AgentPaneModel; inline?: boolean }) {
  const m = props.model
  const status = useMemoryStatus(() => undefined)
  const [renewing, setRenewing] = createSignal(false)
  const info = () => m.session()?.memory
  const enabled = () => status.data?.enabled === true
  const busy = () => renewing() || info()?.renewing === true
  // Solo entre turnos y con la sesión viva (el daemon lo vuelve a comprobar).
  const canRenew = () => enabled() && m.sessionId !== undefined && m.canSend && !busy()

  const renew = async () => {
    if (!canRenew()) return
    setRenewing(true)
    try {
      await m.renew()
    } finally {
      setRenewing(false)
    }
  }
  const badgeText = (i: { renewals: number }) =>
    i.renewals > 0
      ? `${es.memory.badge} · ${format(es.memory.badgeRenewals, { count: i.renewals })}`
      : es.memory.badge

  const content = () => (
    <>
      <Show when={info()}>
        {(i) => (
          <span
            class="memory-badge"
            classList={{ 'chip-icon': props.inline === true }}
            data-testid="memory-badge"
            title={format(es.memory.badgeTitle, { tokens: formatTokens(i().seedTokens) })}
          >
            <Show when={props.inline === true} fallback={badgeText(i())}>
              <Icon name="layers" />
              <span class="sr-only">{badgeText(i())}</span>
            </Show>
          </span>
        )}
      </Show>
      <Show when={enabled() && m.sessionId !== undefined}>
        <Show
          when={props.inline === true}
          fallback={
            <button
              type="button"
              class="text-button"
              title={es.memory.renewTitle}
              disabled={!canRenew()}
              aria-busy={busy()}
              onClick={() => void renew()}
            >
              {busy() ? es.memory.renewing : es.memory.renew}
            </button>
          }
        >
          <button
            type="button"
            class="icon-button memory-renew-button"
            title={es.memory.renewTitle}
            aria-label={busy() ? es.memory.renewing : es.memory.renew}
            disabled={!canRenew()}
            aria-busy={busy()}
            onClick={() => void renew()}
          >
            <Icon name="refresh-cw" />
          </button>
        </Show>
      </Show>
    </>
  )

  return (
    <Show when={info() !== undefined || (enabled() && m.sessionId !== undefined)}>
      <Show when={props.inline !== true} fallback={content()}>
        <div class="memory-bar">{content()}</div>
      </Show>
    </Show>
  )
}
