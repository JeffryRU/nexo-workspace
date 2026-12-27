import type { Attention } from '@nexo/contracts'
import { createMemo, Show, Suspense } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { formatAgo } from '../roster/describe.ts'
import { PendingCard } from '../ui/lazy-panels.tsx'
import { ProviderMark } from '../ui/ProviderMark.tsx'
import { AttentionDot } from '../ui/parts.tsx'
import { useNow } from './now.ts'
import './window.css'

/** Qué se ofrece hacer con un agente según su estado (abrirlo, dicho con lo que toca). */
const OPEN_LABEL = {
  'needs-input': es.window.open,
  error: es.window.open,
  working: undefined,
  done: es.window.review,
  idle: es.window.giveTask,
} as const satisfies Record<Attention, string | undefined>

/** Un agente como tarjeta: quién es, qué hace y lo que se le puede responder sin abrirlo. */
export function AgentCard(props: { paneId: string; providerName: (id: string) => string }) {
  const { agents, roster, window: view } = useModel()
  const now = useNow()
  const entry = createMemo(() => roster.entry(props.paneId))
  const agent = () => agents.ensure(props.paneId)
  const failed = () => agent().docState() === 'failed'
  const pendingId = () => entry()?.pending?.id
  return (
    <Show when={entry()}>
      {(e) => (
        <article class="agent-card" data-attention={e().attention} aria-label={e().title}>
          <header class="agent-card-head">
            <ProviderMark provider={e().provider} />
            <span class="ellipsis" title={e().workspace.name}>
              {[
                e().provider === undefined ? '' : props.providerName(e().provider as string),
                e().workspace.name,
              ]
                .filter((part) => part !== '')
                .join(' · ')}
            </span>
            <Show when={e().updatedAt}>
              {(at) => <span class="agent-card-time">{formatAgo(at(), now())}</span>}
            </Show>
          </header>
          <h3 class="agent-card-title">
            <button type="button" onClick={() => void view.reveal(e().paneId)}>
              <AttentionDot attention={e().attention} />
              <span class="agent-card-name">{e().title}</span>
            </button>
          </h3>
          {/* El estado ya lo dicen el icono y la columna, y lo pendiente se ve entero debajo: no se repiten. */}
          <Show when={pendingId() === undefined && e().detail !== es.attention[e().attention]}>
            <p class="agent-card-detail">{e().detail}</p>
          </Show>
          {/* `keyed`: al llegar otro permiso se monta de nuevo, sin heredar lo elegido ni el envío del anterior. */}
          <Show when={pendingId()} keyed>
            {(id) => (
              <Suspense>
                <PendingCard agent={agent()} blockId={id} />
              </Suspense>
            )}
          </Show>
          <Show when={failed()}>
            <button type="button" class="text-button" onClick={() => agent().retry()}>
              {es.status.retry}
            </button>
          </Show>
          <Show when={pendingId() === undefined && !failed() && OPEN_LABEL[e().attention]}>
            {(label) => (
              <button
                type="button"
                class="text-button"
                onClick={() => void view.reveal(e().paneId)}
              >
                {label()}
              </button>
            )}
          </Show>
        </article>
      )}
    </Show>
  )
}
