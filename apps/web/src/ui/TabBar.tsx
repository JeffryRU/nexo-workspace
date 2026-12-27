import type { TabId } from '@nexo/contracts'
import { createEffect, createSignal, createUniqueId, For, onCleanup, onMount, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es, format } from '../i18n/es.ts'
import { keyLabel } from '../shortcuts/key-label.ts'
import { findWorkspace } from '../state/store.ts'
import { watchUserFocus } from '../state/ui.ts'
import { Icon } from './Icon.tsx'
import {
  AttentionLabel,
  attentionDescribedBy,
  InlineEdit,
  isPlainKey,
  useCurrentWorkspaceId,
} from './parts.tsx'
import './TabBar.css'

export const tabDomId = (tabId: string) => `tab-${tabId}`
export const panelDomId = (tabId: string) => `tabpanel-${tabId}`
export const SIDE_COLUMN_ID = 'side-column'

export function TabBar() {
  const { store, ui, actions, attention, settings } = useModel()
  const currentId = useCurrentWorkspaceId()
  const workspace = () => findWorkspace(store.state, currentId())
  const selectedId = () => {
    const w = workspace()
    return w === undefined ? undefined : (w.activeTabId ?? w.tabs[0]?.id)
  }

  // La pestaña activa siempre queda a la vista, aunque haya cientos y la barra se desplace.
  createEffect(() => {
    const id = selectedId()
    if (id === undefined) return
    // Tras el pintado: una pestaña recién creada todavía no está en el DOM en este instante.
    const later = globalThis.requestAnimationFrame ?? queueMicrotask
    later(() => {
      // Se desplaza la pestaña entera (con su botón de cerrar), no solo el botón del título.
      document
        .getElementById(tabDomId(id))
        ?.closest('.tab-wrap')
        ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    })
  })

  // Fundidos en los bordes: avisan de que hay pestañas ocultas a ese lado.
  let list: HTMLDivElement | undefined
  const [more, setMore] = createSignal('')
  const measure = () => {
    if (list === undefined) return
    const hidden = list.scrollWidth - list.clientWidth
    const sides = []
    if (hidden > 1 && list.scrollLeft > 1) sides.push('start')
    if (hidden > 1 && list.scrollLeft < hidden - 1) sides.push('end')
    setMore(sides.join(' '))
  }
  onMount(() => {
    measure()
    if (list === undefined || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    onCleanup(() => observer.disconnect())
  })
  createEffect(() => {
    workspace()?.tabs.map((t) => t.title)
    queueMicrotask(measure)
  })
  // La rueda vertical desplaza la lista en horizontal (solo si desborda).
  const onWheel = (e: WheelEvent) => {
    if (list === undefined || list.scrollWidth <= list.clientWidth) return
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
    e.preventDefault()
    list.scrollLeft += e.deltaY
  }

  const sidebarOpen = () => (ui.narrow() ? ui.drawerOpen() : !settings.sidebarCollapsed())
  const toggleSidebar = () => {
    if (ui.narrow()) ui.setDrawerOpen(!ui.drawerOpen())
    else settings.setSidebarCollapsed(!settings.sidebarCollapsed())
  }

  const move = (e: KeyboardEvent, index: number) => {
    const w = workspace()
    if (w === undefined || w.tabs.length === 0) return
    let next = index
    if (e.key === 'ArrowRight') next = (index + 1) % w.tabs.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + w.tabs.length) % w.tabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = w.tabs.length - 1
    else return
    e.preventDefault()
    const tab = w.tabs[next]
    if (tab === undefined) return
    void actions.selectTab(w.id, tab.id)
    queueMicrotask(() => document.getElementById(tabDomId(tab.id))?.focus())
  }

  /**
   * `Supr` sobre una pestaña la cierra (con confirmación si tiene terminales o agentes en marcha). El foco sigue en la
   * lista, en la pestaña que queda elegida, salvo que mientras tanto el usuario lo haya llevado a otro sitio. Una
   * pestaña que ya se está cerrando no se pide dos veces.
   */
  const closing = new Set<TabId>()
  const closeFromKeyboard = async (tabId: TabId) => {
    if (closing.has(tabId)) return
    closing.add(tabId)
    const focus = watchUserFocus()
    try {
      if (!(await actions.closeTab(tabId, { fromKeyboard: true }))) return
    } finally {
      closing.delete(tabId)
      focus.stop()
    }
    if (focus.moved()) return
    const next = selectedId()
    const target = next === undefined ? null : document.getElementById(tabDomId(next))
    if (target !== null && next !== tabId) target.focus()
    else ui.refocusPaneIfLost()
  }

  const label = () => (sidebarOpen() ? es.sidebar.hide : es.sidebar.show)

  return (
    <div class="tabbar">
      <button
        type="button"
        class="icon-button sidebar-toggle"
        classList={{ active: sidebarOpen() }}
        title={label()}
        aria-label={label()}
        aria-expanded={sidebarOpen()}
        aria-controls={SIDE_COLUMN_ID}
        onClick={toggleSidebar}
      >
        <Icon name="panel-left" />
      </button>
      <div class="tablist-frame" data-more={more()}>
        <div
          class="tablist"
          role="tablist"
          aria-label={es.tabs.label}
          ref={list}
          onScroll={measure}
          onWheel={onWheel}
        >
          <Show when={workspace()}>
            {(w) => (
              <For each={w().tabs}>
                {(t, i) => {
                  const selected = () => selectedId() === t.id
                  const descriptionId = createUniqueId()
                  return (
                    <div
                      class="tab-wrap"
                      classList={{ selected: selected() }}
                      data-attention={attention.tabAttention(t)}
                    >
                      <InlineEdit
                        value={t.title}
                        editing={ui.editing() === `tab:${t.id}`}
                        label={es.tabs.renameLabel}
                        onCommit={(v) => {
                          ui.setEditing(undefined)
                          void actions.renameTab(t.id, v)
                        }}
                        onCancel={() => ui.setEditing(undefined)}
                      >
                        <button
                          type="button"
                          role="tab"
                          id={tabDomId(t.id)}
                          class="tab"
                          title={t.title === '' ? es.tabs.untitled : t.title}
                          aria-selected={selected()}
                          aria-controls={panelDomId(t.id)}
                          aria-describedby={attentionDescribedBy(
                            descriptionId,
                            attention.tabAttention(t),
                            attention.tabPending(t),
                          )}
                          aria-keyshortcuts="F2 Delete"
                          tabIndex={selected() ? 0 : -1}
                          onClick={() => void actions.selectTab(w().id, t.id)}
                          onDblClick={() => ui.setEditing(`tab:${t.id}`)}
                          onKeyDown={(e) => {
                            if (e.key === 'F2') ui.setEditing(`tab:${t.id}`)
                            else if (isPlainKey(e, 'Delete')) {
                              e.preventDefault()
                              if (!e.repeat) void closeFromKeyboard(t.id)
                            } else move(e, i())
                          }}
                        >
                          <AttentionLabel
                            id={descriptionId}
                            name={t.title === '' ? es.tabs.untitled : t.title}
                            attention={attention.tabAttention(t)}
                            pending={attention.tabPending(t)}
                          />
                        </button>
                      </InlineEdit>
                      {/* Un `tablist` solo puede contener pestañas: el botón de cerrar queda fuera del árbol de
                          accesibilidad y del orden de Tab. Con teclado se cierra con Supr sobre la pestaña. */}
                      <button
                        type="button"
                        class="icon-button subtle tab-close"
                        aria-hidden="true"
                        tabIndex={-1}
                        title={format(es.tabs.closeTabHint, { key: keyLabel('Delete') })}
                        aria-label={`${es.tabs.closeTab}: ${t.title}`}
                        onClick={() => void actions.closeTab(t.id)}
                      >
                        <Icon name="x" size="sm" />
                      </button>
                    </div>
                  )
                }}
              </For>
            )}
          </Show>
        </div>
      </div>
      <div class="tabbar-actions">
        <button
          type="button"
          class="icon-button"
          title={es.tabs.newTab}
          aria-label={es.tabs.newTab}
          onClick={() => void actions.newTab()}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          class="icon-button"
          title={`${es.agent.newTab} (${keyLabel(ui.keymap['agent.new-tab'][0] ?? '')})`}
          aria-label={es.agent.newTab}
          onClick={() => void actions.newAgentTab()}
        >
          <Icon name="sparkle" />
        </button>
      </div>
    </div>
  )
}
