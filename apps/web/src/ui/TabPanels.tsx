import { For, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import type { Zone } from '../window/tabs.ts'
import { LayoutView } from './PaneTree.tsx'
import { useCurrentWorkspaceId } from './parts.tsx'
import { panelDomId, tabDomId } from './tab-ids.ts'
import { VisibilityContext } from './visibility.ts'

/**
 * Las pestañas de una zona, de todos los espacios: se montan todas y se ocultan con `hidden` (display: none); no se
 * desmontan al cambiar, así las terminales conservan su estado y el cambio de pestaña es solo CSS.
 */
export function TabPanels(props: { zone: Zone; shown: boolean }) {
  const { store, window: view } = useModel()
  const current = useCurrentWorkspaceId()
  return (
    <For each={store.state.workspaces}>
      {(w) => (
        <For each={view.tabsIn(w, props.zone)}>
          {(t) => {
            const selected = () => current() === w.id && view.tabIn(w, props.zone)?.id === t.id
            return (
              <div
                class="tab-panel"
                role="tabpanel"
                id={panelDomId(t.id)}
                aria-labelledby={tabDomId(t.id)}
                hidden={!selected()}
              >
                <VisibilityContext.Provider value={() => props.shown && selected()}>
                  <Show when={t.layout}>
                    {(layout) => <LayoutView node={layout()} tabId={t.id} path={[]} />}
                  </Show>
                </VisibilityContext.Provider>
              </div>
            )
          }}
        </For>
      )}
    </For>
  )
}
