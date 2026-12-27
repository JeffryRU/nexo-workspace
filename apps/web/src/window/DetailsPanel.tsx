import type { Block, PaneId } from '@nexo/contracts'
import { createMemo, For, mapArray, Show } from 'solid-js'
import { PlanEntries } from '../agent/PlanEntries.tsx'
import type { AgentPaneModel } from '../agent/pane-model.ts'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { changedFiles, diffOf, sessionAge } from '../roster/describe.ts'
import { Icon } from '../ui/Icon.tsx'
import './window.css'

type Plan = Extract<Block, { type: 'plan' }>

/** Panel derecho: el plan, los archivos cambiados y la sesión del agente que se tiene delante. */
export function DetailsPanel() {
  const { agents, window: view } = useModel()
  const paneId = createMemo(() => {
    const tab = view.stageTab()
    const pane = tab?.panes.find((p) => p.id === tab.focusedPaneId)
    return pane?.kind === 'agent' && pane.agentSessionId !== undefined ? pane.id : undefined
  })
  return (
    <Show when={paneId()} keyed>
      {(id) => <Details paneId={id} agent={agents.ensure(id)} />}
    </Show>
  )
}

function Details(props: { paneId: PaneId; agent: AgentPaneModel }) {
  const { actions } = useModel()
  // Un memo por bloque: el texto que va llegando no obliga a volver a contar los cambios de toda la conversación.
  const parts = mapArray(
    () => props.agent.ids(),
    (id) => {
      const block = props.agent.block(id)
      return {
        diff: createMemo(() => diffOf(block())),
        plan: createMemo((): Plan | undefined => {
          const b = block()
          return b?.type === 'plan' ? b : undefined
        }),
      }
    },
  )
  const files = createMemo(() => changedFiles(parts().map((p) => p.diff())))
  const plan = createMemo(() => {
    const all = parts()
    for (let i = all.length - 1; i >= 0; i--) {
      const found = all[i]?.plan()
      if (found !== undefined) return found
    }
    return undefined
  })
  return (
    <aside class="details-panel" aria-label={es.window.details}>
      <Show when={plan()}>
        {(p) => (
          <section aria-label={es.agent.plan}>
            <h2 class="side-head">{es.agent.plan}</h2>
            <PlanEntries entries={p().entries} />
          </section>
        )}
      </Show>
      <section aria-label={es.window.changedFiles}>
        <h2 class="side-head">{es.window.changedFiles}</h2>
        <Show
          when={files().length > 0}
          fallback={<p class="muted details-none">{es.window.noChanges}</p>}
        >
          <ul class="details-files">
            <For each={files()}>
              {(f) => (
                <li>
                  <button
                    type="button"
                    title={f.path}
                    onClick={() => void actions.openInViewer(props.paneId, f.path)}
                  >
                    <Icon name="file" size="sm" />
                    <span class="ellipsis">{f.path}</span>
                    <span class="add">+{f.added}</span>
                    <span class="del">−{f.removed}</span>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
      <Show when={props.agent.session()}>
        {(s) => (
          <section aria-label={es.window.session}>
            <h2 class="side-head">{es.window.session}</h2>
            <dl class="details-session">
              <Show when={s().permissionMode}>
                {(mode) => (
                  <>
                    <dt>{es.window.permissions}</dt>
                    <dd>{es.agent.permissionMode[mode()]}</dd>
                  </>
                )}
              </Show>
              <dt>{es.window.folder}</dt>
              <dd class="ellipsis" title={s().cwd}>
                {s().cwd}
              </dd>
              <dt>{es.window.duration}</dt>
              <dd>{sessionAge(s())}</dd>
            </dl>
          </section>
        )}
      </Show>
    </aside>
  )
}
