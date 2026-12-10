import type { PermissionMode, ProviderInfo } from '@nexo/contracts'
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  type JSX,
  on,
  Show,
} from 'solid-js'
import { es, format } from '../i18n/es.ts'
import { Icon } from '../ui/Icon.tsx'
import { COMPOSER_MAX_ROWS, COMPOSER_MAX_ROWS_COMPACT, useCompact, useNarrow } from './compact.ts'
import type { AgentPaneModel } from './pane-model.ts'

export type ProvidersState = {
  loading: boolean
  error: string | undefined
  providers: readonly ProviderInfo[]
  retry: () => void
}

/**
 * Nombre legible de un esfuerzo; los que no conocemos se muestran tal cual. Solo claves propias: un proveedor que
 * anuncie `constructor` o `toString` no debe sacar una función del prototipo.
 */
export const effortName = (value: string): string => {
  const names = es.agent.effortNames as Readonly<Record<string, string>>
  return Object.hasOwn(names, value) ? (names[value] ?? value) : value
}

/** Aviso de un proveedor no disponible: el motivo ya suele nombrarlo, así que no se repite el nombre. */
export function unavailableNote(p: Pick<ProviderInfo, 'name' | 'reason'>): string {
  if (p.reason === undefined) return `${p.name}: ${es.agent.providerUnavailableNoReason}`
  return p.reason.toLowerCase().includes(p.name.toLowerCase()) ? p.reason : `${p.name}: ${p.reason}`
}

/** Alto del redactor en líneas: crece con el texto hasta un tope. */
export function composerRows(text: string, max = COMPOSER_MAX_ROWS): number {
  let lines = 1
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++
  return Math.min(max, lines)
}

/** Enter envía; Shift+Enter (y la composición de un IME) no. */
export function isSubmitKey(e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing'>): boolean {
  return e.key === 'Enter' && !e.shiftKey && !e.isComposing
}

export function Composer(props: {
  model: AgentPaneModel
  providers: ProvidersState
  defaultCwd: string | undefined
  /**
   * Carpeta predeterminada de los ajustes: la que usa el daemon si ni el espacio ni el campo traen una. Solo se
   * muestra (el daemon aplica la que tenga al abrir, aunque cambie entre medias).
   */
  fallbackCwd?: string | undefined
  /** Se pinta al final de las fichas (en modo compacto, la memoria de la sesión). */
  trailing?: JSX.Element
  /**
   * El panel pasa a tener el foco (pestaña nueva, división, foco por teclado): el cursor va al redactor. Se pide una
   * vez por cambio y se aplica en cuanto se puede escribir; no se lo quita a algo que ya lo tenga dentro del panel.
   */
  autoFocus?: boolean
  /** Al cambiar, se vuelve a pedir el foco si `autoFocus` sigue activo (tras cerrar otra pestaña o panel). */
  focusTick?: number
}) {
  const m = props.model
  let area!: HTMLTextAreaElement
  const compact = useCompact()
  const narrow = useNarrow()
  /** Fichas plegadas: en un panel bajo (compacto) o estrecho. */
  const folded = () => compact() || narrow()
  const moreId = createUniqueId()

  const all = () => props.providers.providers
  const available = () => all().filter((p) => p.available)
  const unavailable = () => all().filter((p) => !p.available)
  const provider = createMemo(() => {
    const chosen = m.provider.get()
    return available().find((p) => p.id === chosen) ?? available()[0]
  })
  const caps = () => provider()?.capabilities
  const modelId = () => m.modelChoice.get() ?? caps()?.defaultModel ?? ''
  const efforts = () => {
    const info = caps()?.models.find((x) => x.id === modelId())
    return info?.efforts ?? caps()?.efforts ?? []
  }
  const mode = (): PermissionMode | undefined => {
    const modes = caps()?.permissionModes ?? []
    const chosen = m.permissionMode.get()
    if (chosen !== undefined && modes.includes(chosen)) return chosen
    return modes.includes('ask') ? 'ask' : modes[0]
  }

  const hasSession = () => m.sessionId !== undefined
  const session = m.session
  // Los chips de una sesión muestran los nombres que da el proveedor, no los ids crudos.
  const sessionProvider = () => all().find((p) => p.id === session()?.provider)
  const sessionModelLabel = (id: string) =>
    sessionProvider()?.capabilities.models.find((x) => x.id === id)?.label ?? id
  const dead = () => m.removed() || m.status() === 'error' || m.docState() === 'failed'
  const working = () => m.status() === 'working'
  const waiting = () => m.status() === 'needs-input'
  const canType = () => !dead()
  let focusRequested = false
  const applyFocus = () => {
    if (!focusRequested || !canType() || !area.isConnected) return
    focusRequested = false
    const active = document.activeElement
    const panel = area.closest('.agent-panel')
    if (active !== null && active !== document.body && panel?.contains(active) === true) return
    area.focus()
  }
  createEffect(
    on([() => props.autoFocus === true, () => props.focusTick], ([wanted]) => {
      focusRequested = wanted
      applyFocus()
    }),
  )
  createEffect(on(canType, applyFocus, { defer: true }))
  const readyToSend = () => {
    if (m.busy() || dead() || m.draft().trim() === '') return false
    if (hasSession()) return m.canSend
    return provider() !== undefined
  }

  const submit = async () => {
    if (!readyToSend()) return
    const text = m.draft().trim()
    let ok: boolean
    if (hasSession()) ok = await m.send(text)
    else {
      const p = provider()
      if (p === undefined) return
      ok = await m.create(
        {
          provider: p.id,
          model: modelId() === '' ? undefined : modelId(),
          effort: m.effort.get(),
          permissionMode: mode(),
          cwd: m.cwd.get().trim() === '' ? props.defaultCwd : m.cwd.get().trim(),
        },
        text,
      )
    }
    if (ok) m.setDraft('')
    area.focus()
  }

  const placeholder = () => {
    if (m.removed()) return es.agent.placeholderClosed
    if (m.status() === 'error' || m.docState() === 'failed') return es.agent.placeholderError
    if (working() || waiting()) return es.agent.placeholderBusy
    return es.agent.placeholder
  }

  const select = (
    label: string,
    value: () => string,
    options: () => { value: string; label: string; disabled?: boolean; title?: string }[],
    onChange: (v: string) => void,
  ) => (
    <select
      class="chip"
      aria-label={label}
      title={label}
      value={value()}
      onChange={(e) => onChange(e.currentTarget.value)}
    >
      <For each={options()}>
        {(o) => (
          <option value={o.value} disabled={o.disabled} title={o.title}>
            {o.label}
          </option>
        )}
      </For>
    </select>
  )

  const providerSelect = () =>
    select(
      es.agent.chipProvider,
      () => provider()?.id ?? '',
      () => [
        ...(provider() === undefined ? [{ value: '', label: '—', disabled: true }] : []),
        ...all().map((p) => ({
          value: p.id,
          label: p.available ? p.name : format(es.agent.providerUnavailable, { name: p.name }),
          disabled: !p.available,
          ...(p.available || p.reason === undefined ? {} : { title: p.reason }),
        })),
      ],
      (v) => {
        m.provider.set(v)
        m.modelChoice.set(undefined)
        m.effort.set(undefined)
        m.permissionMode.set(undefined)
      },
    )
  const unavailableNotes = () => (
    <For each={unavailable()}>
      {(p) => (
        <span class="chip error" role="note" title={p.reason}>
          {unavailableNote(p)}
        </span>
      )}
    </For>
  )
  const modelSelect = () => (
    <Show when={(caps()?.models.length ?? 0) > 0}>
      {select(
        es.agent.chipModel,
        modelId,
        () => [
          ...(modelId() === '' ? [{ value: '', label: es.agent.defaultOption }] : []),
          ...(caps()?.models ?? []).map((x) => ({ value: x.id, label: x.label ?? x.id })),
        ],
        (v) => {
          m.modelChoice.set(v)
          m.effort.set(undefined)
        },
      )}
    </Show>
  )
  const effortSelect = () => (
    <Show when={efforts().length > 0}>
      {select(
        es.agent.chipEffort,
        () => m.effort.get() ?? '',
        () => [
          { value: '', label: es.agent.defaultEffort },
          ...efforts().map((x) => ({ value: x, label: effortName(x) })),
        ],
        (v) => m.effort.set(v === '' ? undefined : v),
      )}
    </Show>
  )
  const modeSelect = () =>
    select(
      es.agent.chipPermissions,
      () => mode() ?? '',
      () =>
        (caps()?.permissionModes ?? []).map((x) => ({
          value: x,
          label: es.agent.permissionMode[x],
        })),
      (v) => m.permissionMode.set(v as PermissionMode),
    )
  const cwdErrorId = createUniqueId()
  const cwdInput = () => (
    <input
      type="text"
      class="chip chip-cwd"
      aria-label={es.agent.chipCwd}
      title={es.agent.chipCwd}
      aria-invalid={m.cwdError() === undefined ? undefined : 'true'}
      aria-describedby={m.cwdError() === undefined ? undefined : cwdErrorId}
      placeholder={
        props.defaultCwd ??
        (props.fallbackCwd === undefined
          ? es.agent.cwdPlaceholder
          : format(es.agent.cwdPlaceholderValue, { cwd: props.fallbackCwd }))
      }
      value={m.cwd.get()}
      maxLength={1024}
      onInput={(e) => {
        m.cwd.set(e.currentTarget.value)
        m.clearCwdError()
      }}
    />
  )
  // El motivo va justo detrás del campo (en la misma fila de fichas o en las opciones plegadas).
  const cwdError = () => (
    <Show when={m.cwdError()}>
      {(message) => (
        <span id={cwdErrorId} class="chip error chip-cwd-error" role="alert">
          {message()}
        </span>
      )}
    </Show>
  )

  // Modo compacto con sesión: una sola fila resumida; el modelo y el esfuerzo van juntos con el proveedor y la
  // carpeta es un icono con la ruta en `title` y en `aria-label`.
  const summary = () =>
    [
      sessionProvider()?.name ?? session()?.provider ?? '',
      ...(session()?.model ? [sessionModelLabel(session()?.model as string)] : []),
      ...(session()?.effort ? [effortName(session()?.effort as string)] : []),
    ]
      .filter((x) => x !== '')
      .join(' · ')
  const summaryTitle = () =>
    [
      `${es.agent.chipProvider}: ${sessionProvider()?.name ?? session()?.provider ?? ''}`,
      ...(session()?.model
        ? [`${es.agent.chipModel}: ${sessionModelLabel(session()?.model as string)}`]
        : []),
      ...(session()?.effort
        ? [`${es.agent.chipEffort}: ${effortName(session()?.effort as string)}`]
        : []),
    ].join(' · ')

  const [more, setMore] = createSignal(false)
  // Un rechazo de la carpeta abre las opciones plegadas: el motivo se ve junto al campo.
  createEffect(() => {
    if (m.cwdError() !== undefined) setMore(true)
  })
  let moreButton!: HTMLButtonElement
  const closeMore = () => {
    setMore(false)
    moreButton.focus()
  }

  const sessionChips = () =>
    folded() ? (
      <>
        <span class="chip fixed ellipsis chip-summary" title={summaryTitle()}>
          {summary()}
        </span>
        <span class="chip fixed" title={es.agent.chipPermissions}>
          {es.agent.permissionMode[session()?.permissionMode ?? 'ask']}
        </span>
        <span
          class="chip fixed chip-icon"
          role="img"
          title={session()?.cwd}
          aria-label={format(es.agent.chipCwdValue, { cwd: session()?.cwd ?? '' })}
        >
          <Icon name="folder" />
        </span>
      </>
    ) : (
      <>
        <span class="chip fixed" title={es.agent.chipProvider}>
          {sessionProvider()?.name ?? session()?.provider ?? ''}
        </span>
        <Show when={session()?.model}>
          {(x) => (
            <span class="chip fixed" title={es.agent.chipModel}>
              {sessionModelLabel(x())}
            </span>
          )}
        </Show>
        <Show when={session()?.effort}>
          {(x) => (
            <span class="chip fixed" title={es.agent.chipEffort}>
              {effortName(x())}
            </span>
          )}
        </Show>
        <span class="chip fixed" title={es.agent.chipPermissions}>
          {es.agent.permissionMode[session()?.permissionMode ?? 'ask']}
        </span>
        <span class="chip fixed ellipsis chip-path" title={session()?.cwd}>
          {session()?.cwd}
        </span>
      </>
    )

  // Panel estrecho y sin sesión: en la fila quedan el proveedor (la elección principal, con los no disponibles y su
  // motivo) y «Opciones de la sesión», que abre modelo, esfuerzo, permisos y carpeta.
  const optionsToggle = () => (
    <button
      ref={moreButton}
      type="button"
      class="text-button chip-options"
      aria-expanded={more()}
      aria-controls={moreId}
      onClick={() => setMore((v) => !v)}
    >
      <Icon name={more() ? 'chevron-down' : 'chevron-right'} />
      {es.agent.options}
    </button>
  )
  // Sin sesión en modo compacto: proveedor, modelo y permisos en la fila; esfuerzo, carpeta y avisos tras «⋯».
  const newChips = () =>
    narrow() ? (
      <>
        <Show when={all().length > 0}>{providerSelect()}</Show>
        <Show when={provider() === undefined}>
          <span class="chip error">{es.agent.noProviders}</span>
        </Show>
        <Show when={provider()}>{optionsToggle()}</Show>
      </>
    ) : compact() ? (
      <>
        <Show when={all().length > 0}>{providerSelect()}</Show>
        <Show when={provider() === undefined}>
          <span class="chip error">{es.agent.noProviders}</span>
        </Show>
        <Show when={provider()}>
          {modelSelect()}
          {modeSelect()}
          <button
            ref={moreButton}
            type="button"
            class="icon-button chip-more"
            title={es.agent.moreOptions}
            aria-label={es.agent.moreOptions}
            aria-expanded={more()}
            aria-controls={moreId}
            onClick={() => setMore((v) => !v)}
          >
            <Icon name="ellipsis" />
          </button>
        </Show>
      </>
    ) : (
      <>
        <Show when={all().length > 0}>{providerSelect()}</Show>
        {/* Lo que falta en cada proveedor lo explica el panel (AgentEmpty, completo y sin recortes): no se repite aquí. */}
        <Show when={provider() === undefined}>
          <span class="chip error">{es.agent.noProviders}</span>
        </Show>
        <Show when={provider()}>
          {modelSelect()}
          {effortSelect()}
          {modeSelect()}
          {cwdInput()}
          {cwdError()}
        </Show>
      </>
    )

  return (
    <form
      class="composer"
      aria-label={es.agent.composer}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <fieldset class="chips">
        <legend class="sr-only">{es.agent.options}</legend>
        <Show when={!hasSession()} fallback={sessionChips()}>
          <Show
            when={!props.providers.loading}
            fallback={
              <span class="chip loading" role="status" aria-busy="true">
                {es.agent.loadingProviders}
              </span>
            }
          >
            <Show
              when={props.providers.error === undefined}
              fallback={
                <span class="chip error" role="alert">
                  {es.agent.providersError}{' '}
                  <button type="button" class="text-button" onClick={props.providers.retry}>
                    {es.status.retry}
                  </button>
                </span>
              }
            >
              {newChips()}
            </Show>
          </Show>
        </Show>
        {props.trailing}
      </fieldset>
      <Show when={folded() && !hasSession() && more()}>
        <fieldset
          id={moreId}
          class="chips chips-more"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              closeMore()
            }
          }}
        >
          <legend class="sr-only">{narrow() ? es.agent.options : es.agent.moreOptions}</legend>
          <Show when={narrow() && provider() !== undefined}>
            {modelSelect()}
            {modeSelect()}
          </Show>
          <Show when={provider()}>
            {effortSelect()}
            {cwdInput()}
            {cwdError()}
          </Show>
          {unavailableNotes()}
        </fieldset>
      </Show>
      <div class="composer-row">
        <textarea
          ref={area}
          class="composer-input"
          rows={composerRows(m.draft(), compact() ? COMPOSER_MAX_ROWS_COMPACT : COMPOSER_MAX_ROWS)}
          value={m.draft()}
          disabled={!canType()}
          aria-label={es.agent.message}
          placeholder={placeholder()}
          maxLength={100_000}
          onInput={(e) => m.setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (isSubmitKey(e)) {
              e.preventDefault()
              void submit()
            } else if (e.key === 'Escape' && (working() || waiting())) {
              e.preventDefault()
              void m.interrupt()
            }
          }}
        />
        <Show when={working() || waiting()}>
          <button
            type="button"
            class="interrupt"
            title={es.agent.interrupt}
            aria-label={es.agent.interrupt}
            onClick={() => void m.interrupt()}
          >
            <Icon name="stop" />
          </button>
        </Show>
        <button
          type="submit"
          class="send"
          title={es.agent.send}
          aria-label={es.agent.send}
          disabled={!readyToSend()}
        >
          <Icon name="arrow-up" />
        </button>
      </div>
    </form>
  )
}
