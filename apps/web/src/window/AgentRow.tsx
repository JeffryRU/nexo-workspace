import { createMemo, createUniqueId, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { DEMANDING } from '../attention/urgency.ts'
import { es } from '../i18n/es.ts'
import { ProviderMark } from '../ui/ProviderMark.tsx'
import { AttentionDot } from '../ui/parts.tsx'

/** Un agente en la lista: estado, título, espacio y qué hace, y su proveedor. Pulsarlo lo abre. */
export function AgentRow(props: { paneId: string; providerName: (id: string) => string }) {
  const { roster, window: view } = useModel()
  const descriptionId = createUniqueId()
  const entry = createMemo(() => roster.entry(props.paneId))
  const current = () => view.stageTab()?.focusedPaneId === props.paneId
  return (
    <Show when={entry()}>
      {(e) => (
        <button
          type="button"
          class="agent-row"
          classList={{ demanding: DEMANDING.includes(e().attention) }}
          data-attention={e().attention}
          data-agent-pane={props.paneId}
          aria-current={current() ? 'true' : undefined}
          aria-describedby={descriptionId}
          onClick={() => void view.reveal(e().paneId)}
        >
          <AttentionDot attention={e().attention} decorative />
          <span class="agent-row-text">
            <span class="agent-row-title ellipsis" title={e().title}>
              {e().title}
            </span>
            <span
              class="agent-row-sub ellipsis"
              title={`${e().workspace.name} · ${e().detail}`}
              aria-hidden="true"
            >
              {e().workspace.name} · {e().detail}
            </span>
          </span>
          <Show when={e().provider}>
            {(id) => (
              <span class="agent-row-provider" aria-hidden="true">
                <ProviderMark provider={id()} />
                <span class="ellipsis" title={props.providerName(id())}>
                  {props.providerName(id())}
                </span>
              </span>
            )}
          </Show>
          <span id={descriptionId} hidden>
            {[
              es.attention[e().attention],
              e().workspace.name,
              e().detail,
              e().provider === undefined ? '' : props.providerName(e().provider as string),
            ]
              .filter((part) => part !== '')
              .join(', ')}
          </span>
        </button>
      )}
    </Show>
  )
}
