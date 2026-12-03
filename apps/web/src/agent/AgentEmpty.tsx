import type { ProviderInfo } from '@nexo/contracts'
import { For, Show } from 'solid-js'
import { es } from '../i18n/es.ts'
import { EmptyState } from '../ui/EmptyState.tsx'
import { Icon } from '../ui/Icon.tsx'
import type { ProvidersState } from './Composer.tsx'

/** Lista de proveedores no disponibles con lo que falta y cómo resolverlo (el motivo lo da cada adaptador). */
function UnavailableList(props: { providers: readonly ProviderInfo[] }) {
  return (
    <div class="empty-list">
      <For each={props.providers}>
        {(p) => (
          <p role="note" data-provider={p.id}>
            <strong class="empty-note-name">{p.name}</strong>
            <span class="empty-note-reason">
              {p.reason ?? es.agent.providerUnavailableNoReason}
            </span>
          </p>
        )}
      </For>
    </div>
  )
}

/**
 * Panel de agente sin sesión: invita a escribir el primer mensaje. Si ningún proveedor está listo lo dice, explica
 * qué falta en cada uno y ofrece volver a comprobar (Nexo nunca inicia sesión por el usuario).
 */
export function AgentEmpty(props: { providers: ProvidersState }) {
  const unavailable = () => props.providers.providers.filter((p) => !p.available)
  const none = () =>
    !props.providers.loading &&
    props.providers.error === undefined &&
    props.providers.providers.every((p) => !p.available)
  return (
    <Show
      when={none()}
      fallback={
        <EmptyState
          class="agent-empty"
          icon="sparkle"
          title={es.agent.emptyTitle}
          hint={es.agent.emptyHint}
          extra={
            <Show when={unavailable().length > 0}>
              <UnavailableList providers={unavailable()} />
            </Show>
          }
        />
      }
    >
      <EmptyState
        class="agent-empty"
        icon="alert"
        tone="warn"
        title={es.agent.noneAvailableTitle}
        hint={es.agent.noneAvailableHint}
        detail={
          <Show when={unavailable().length > 0}>
            <UnavailableList providers={unavailable()} />
          </Show>
        }
      >
        <button type="button" class="text-button" onClick={props.providers.retry}>
          <Icon name="refresh-cw" />
          {es.agent.recheck}
        </button>
      </EmptyState>
    </Show>
  )
}
