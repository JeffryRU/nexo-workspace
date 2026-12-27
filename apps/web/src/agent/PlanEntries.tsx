import type { Block } from '@nexo/contracts'
import { For } from 'solid-js'
import { es } from '../i18n/es.ts'
import { Icon, type IconName } from '../ui/Icon.tsx'
import './plan.css'

const PLAN_ICON = {
  pending: 'state-idle',
  'in-progress': 'state-working',
  completed: 'check',
} as const satisfies Record<string, IconName>

/** Pasos de un plan con su estado (en la conversación y en el panel de detalles). */
export function PlanEntries(props: { entries: Extract<Block, { type: 'plan' }>['entries'] }) {
  return (
    <ol class="plan-entries">
      <For each={props.entries}>
        {(e) => (
          <li data-status={e.status}>
            <span
              class="status-icon"
              role="img"
              aria-label={es.agent.planStatus[e.status]}
              title={es.agent.planStatus[e.status]}
            >
              <Icon name={PLAN_ICON[e.status]} size="sm" />
            </span>
            <span class="plan-text">{e.text}</span>
          </li>
        )}
      </For>
    </ol>
  )
}
