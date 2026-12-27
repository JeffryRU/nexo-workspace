import type { TabId } from '@nexo/contracts'
import { createEffect, createSignal, createUniqueId, For, onCleanup, onMount } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es, format } from '../i18n/es.ts'
import { keyLabel } from '../shortcuts/key-label.ts'
import type { TabState } from '../state/model.ts'
import { watchUserFocus } from '../state/ui.ts'
import { Icon } from './Icon.tsx'
import { AttentionLabel, attentionDescribedBy, InlineEdit, isPlainKey } from './parts.tsx'
import { panelDomId, tabDomId } from './tab-ids.ts'
import './TabBar.css'

/** Lista de pestañas con desplazamiento, teclado, renombrado y cierre. La usan la barra de arriba y el cajón. */
export function TabList(props: {
  label: string
  tabs: readonly TabState[]
  selectedId: TabId | undefined
  titleOf: (tab: TabState) => string
  onSelect: (tabId: TabId) => void
}) {
  const { ui, actions, attention } = useModel()

  // La pestaña activa siempre queda a la vista, aunque haya cientos y la barra se desplace.
  createEffect(() => {
    const id = props.selectedId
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
    props.tabs.map((t) => props.titleOf(t))
    queueMicrotask(measure)
  })
  // La rueda vertical desplaza la lista en horizontal (solo si desborda).
  const onWheel = (e: WheelEvent) => {
    if (list === undefined || list.scrollWidth <= list.clientWidth) return
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
    e.preventDefault()
    list.scrollLeft += e.deltaY
  }

  const move = (e: KeyboardEvent, index: number) => {
    if (props.tabs.length === 0) return
    let next = index
    if (e.key === 'ArrowRight') next = (index + 1) % props.tabs.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + props.tabs.length) % props.tabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = props.tabs.length - 1
    else return
    e.preventDefault()
    const tab = props.tabs[next]
    if (tab === undefined) return
    props.onSelect(tab.id)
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
    const next = props.selectedId
    const target = next === undefined ? null : document.getElementById(tabDomId(next))
    if (target !== null && next !== tabId) target.focus()
    else ui.refocusPaneIfLost()
  }

  return (
    <div class="tablist-frame" data-more={more()}>
      <div
        class="tablist"
        role="tablist"
        aria-label={props.label}
        ref={list}
        onScroll={measure}
        onWheel={onWheel}
      >
        <For each={props.tabs}>
          {(t, i) => {
            const selected = () => props.selectedId === t.id
            const descriptionId = createUniqueId()
            const title = () => props.titleOf(t) || es.tabs.untitled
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
                    title={title()}
                    aria-selected={selected()}
                    aria-controls={panelDomId(t.id)}
                    aria-describedby={attentionDescribedBy(
                      descriptionId,
                      attention.tabAttention(t),
                      attention.tabPending(t),
                    )}
                    aria-keyshortcuts="F2 Delete"
                    tabIndex={selected() ? 0 : -1}
                    onClick={() => props.onSelect(t.id)}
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
                      name={title()}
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
                  aria-label={`${es.tabs.closeTab}: ${title()}`}
                  onClick={() => void actions.closeTab(t.id)}
                >
                  <Icon name="x" size="sm" />
                </button>
              </div>
            )
          }}
        </For>
      </div>
    </div>
  )
}
