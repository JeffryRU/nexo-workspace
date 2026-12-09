import { createEffect, createSignal, onCleanup, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import type { InfoFailure } from '../daemon/info.ts'
import { es, format } from '../i18n/es.ts'
import { SEARCH_HIGHLIGHT_LIMIT, type SearchResults } from '../terminal/search.ts'
import { Icon } from './Icon.tsx'
import { useCurrentTab } from './parts.tsx'
import './EmptyState.css'
import './Overlays.css'

const NO_INFO_TEXT: Record<InfoFailure, string> = {
  'missing-token': es.status.noInfo.missingToken,
  'invalid-port': es.status.noInfo.invalidPort,
  'invalid-token': es.status.noInfo.invalidToken,
  'tauri-error': es.status.noInfo.tauri,
}

/** Pantalla completa cuando no hay datos del daemon. */
export function NoDaemonScreen(props: { reason: InfoFailure; onRetry: () => void }) {
  return (
    <main class="status-screen" role="alert">
      <span class="empty-icon" data-tone="warn" aria-hidden="true">
        <Icon name="alert" size="lg" />
      </span>
      <h1>{es.status.noInfo.title}</h1>
      <p>{NO_INFO_TEXT[props.reason]}</p>
      <button type="button" class="text-button primary" onClick={props.onRetry}>
        <Icon name="refresh-cw" />
        {es.status.retry}
      </button>
    </main>
  )
}

function offlineMessage(failure: string | undefined): string {
  if (failure === 'closed') return es.status.closed
  if (failure === 'restarted') return es.status.restarted
  return es.status.unreachable
}

/** Pantalla de estado mientras se conecta o si no hay conexión; con reconexión automática. */
export function ConnectionScreen() {
  const { status, failure, retry, slow } = useModel()
  const offline = () => status() === 'offline'
  return (
    <main class="status-screen" role="status" aria-live="polite" data-status={status()}>
      <span class="empty-icon" data-tone={offline() ? 'warn' : undefined} aria-hidden="true">
        <Icon name={offline() ? 'alert' : 'refresh-cw'} size="lg" class={offline() ? '' : 'spin'} />
      </span>
      <h1>{es.appName}</h1>
      <p>
        {status() === 'connecting'
          ? es.status.connecting
          : status() === 'reconnecting'
            ? es.status.reconnecting
            : es.status.offline}
      </p>
      <Show when={status() === 'connecting' && slow()}>
        <p class="muted">{es.status.slowStart}</p>
      </Show>
      <Show when={offline()}>
        <p class="muted">{offlineMessage(failure())}</p>
        <p class="muted status-help">{es.status.offlineHelp}</p>
        <button type="button" class="text-button primary" onClick={() => void retry()}>
          <Icon name="refresh-cw" />
          {es.status.retry}
        </button>
      </Show>
    </main>
  )
}

/** Franja sobre la interfaz cuando se pierde la conexión pero ya había estado. */
export function ReconnectBanner() {
  const { status, failure, retry } = useModel()
  return (
    <Show when={status() === 'reconnecting' || status() === 'offline'}>
      <div class="banner" role="status" aria-live="polite">
        <Icon name={status() === 'reconnecting' ? 'refresh-cw' : 'alert'} class="banner-icon" />
        <span>
          {status() === 'reconnecting'
            ? es.status.reconnecting
            : failure() === 'restarted'
              ? es.status.restarted
              : es.status.offline}
        </span>
        <Show when={status() === 'offline'}>
          <button type="button" class="text-button" onClick={() => void retry()}>
            <Icon name="refresh-cw" />
            {es.status.retry}
          </button>
        </Show>
      </div>
    </Show>
  )
}

export function Toast() {
  const { ui } = useModel()
  return (
    <Show when={ui.error()}>
      {(message) => (
        <div class="toast" role="alert">
          <span>{message()}</span>
          <button type="button" class="text-button" onClick={() => ui.dismissError()}>
            {es.errors.dismiss}
          </button>
        </div>
      )}
    </Show>
  )
}

export function SearchBar() {
  const { ui, sessions } = useModel()
  const tab = useCurrentTab()
  let input!: HTMLInputElement
  createEffect(() => {
    if (ui.searchOpen()) input?.focus()
  })
  const session = () => {
    const id = tab()?.focusedPaneId
    return id === null || id === undefined ? undefined : sessions.get(id)
  }
  // Estado de la búsqueda: sin texto, sin coincidencias o el recuento que da xterm (si lo da).
  const [status, setStatus] = createSignal<'idle' | 'none' | SearchResults>('idle')
  createEffect(() => {
    if (!ui.searchOpen()) return
    const s = session()
    if (s === undefined) return
    const off = s.onSearchResults((r) => {
      if (!(r.count > 0)) return setStatus('none')
      // Una posición fuera de rango no se muestra: solo el total.
      const valid = Number.isInteger(r.index) && r.index >= 0 && r.index < r.count
      setStatus({ index: valid ? r.index : -1, count: r.count })
    })
    onCleanup(off)
  })
  const find = (query: string, direction: 'next' | 'prev') => {
    const s = session()
    if (query === '' || s === undefined) {
      s?.clearSearch()
      setStatus('idle')
      return
    }
    const found = s.find(query, direction)
    if (!found) setStatus('none')
    else setStatus((prev) => (prev === 'none' || prev === 'idle' ? { index: -1, count: 0 } : prev))
  }
  const statusText = (): string => {
    const st = status()
    if (st === 'idle') return ''
    if (st === 'none') return es.search.noMatches
    if (st.count >= SEARCH_HIGHLIGHT_LIMIT) {
      return format(es.search.many, { count: SEARCH_HIGHLIGHT_LIMIT.toLocaleString('es') })
    }
    if (st.count === 0) return ''
    if (st.index < 0) return format(es.search.count, { count: st.count.toLocaleString('es') })
    return format(es.search.position, {
      index: (st.index + 1).toLocaleString('es'),
      count: st.count.toLocaleString('es'),
    })
  }
  const close = () => {
    session()?.clearSearch()
    setStatus('idle')
    ui.setSearchOpen(false)
    session()?.focus()
  }
  return (
    <Show when={ui.searchOpen()}>
      <search class="searchbar" aria-label={es.search.label}>
        <input
          ref={input}
          type="search"
          placeholder={es.search.placeholder}
          aria-label={es.search.label}
          aria-invalid={status() === 'none' ? 'true' : undefined}
          onInput={(e) => find(e.currentTarget.value, 'next')}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Escape') close()
            else if (e.key === 'Enter') {
              find(e.currentTarget.value, e.shiftKey ? 'prev' : 'next')
            }
          }}
        />
        <output
          class="searchbar-status"
          classList={{ none: status() === 'none' }}
          aria-live="polite"
        >
          {statusText()}
        </output>
        <button
          type="button"
          class="icon-button subtle"
          aria-label={es.search.previous}
          title={es.search.previous}
          onClick={() => find(input.value, 'prev')}
        >
          <Icon name="arrow-up" />
        </button>
        <button
          type="button"
          class="icon-button subtle"
          aria-label={es.search.next}
          title={es.search.next}
          onClick={() => find(input.value, 'next')}
        >
          <Icon name="arrow-down" />
        </button>
        <button
          type="button"
          class="icon-button subtle"
          aria-label={es.search.close}
          title={es.search.close}
          onClick={close}
        >
          <Icon name="x" />
        </button>
      </search>
    </Show>
  )
}
