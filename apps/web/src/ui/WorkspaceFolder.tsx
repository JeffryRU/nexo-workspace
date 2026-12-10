import { createSignal, createUniqueId, onMount, Show } from 'solid-js'
import { es } from '../i18n/es.ts'

/**
 * Campo de carpeta de un espacio (al crearlo desde la barra lateral o al cambiarla). Intro guarda y Esc cancela; el
 * daemon valida la carpeta y su motivo se muestra aquí mismo (`role="alert"`), sin cerrar el campo ni perder lo escrito.
 */
export function FolderField(props: {
  label: string
  initial?: string
  submitLabel: string
  /** Guarda; devuelve el motivo del fallo o `undefined`. Vacío = sin carpeta. */
  onSubmit: (cwd: string | undefined) => Promise<string | undefined>
  onCancel: () => void
  /** Botón extra para quitar la carpeta (solo si el espacio tiene una). */
  onClear?: () => Promise<string | undefined>
}) {
  let input!: HTMLInputElement
  const [error, setError] = createSignal<string | undefined>()
  const [busy, setBusy] = createSignal(false)
  const errorId = createUniqueId()
  const hintId = createUniqueId()

  onMount(() => {
    input.focus()
    input.select()
  })

  const finish = async (save: () => Promise<string | undefined>) => {
    if (busy()) return
    setBusy(true)
    setError(undefined)
    const failure = await save()
    setBusy(false)
    if (failure === undefined) return
    setError(failure)
    input.focus()
  }
  const submit = () => {
    const value = input.value.trim()
    void finish(() => props.onSubmit(value === '' ? undefined : value))
  }

  return (
    <form
      class="folder-field"
      aria-label={props.label}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          props.onCancel()
        }
      }}
    >
      <input
        ref={input}
        class="folder-input"
        value={props.initial ?? ''}
        aria-label={props.label}
        aria-invalid={error() === undefined ? undefined : 'true'}
        aria-describedby={error() === undefined ? hintId : `${errorId} ${hintId}`}
        placeholder={es.sidebar.folderPlaceholder}
        maxLength={4096}
        spellcheck={false}
        disabled={busy()}
      />
      <span id={hintId} class="sr-only">
        {es.sidebar.folderHint}
      </span>
      <Show when={error()}>
        {(text) => (
          <p id={errorId} class="folder-error" role="alert">
            {text()}
          </p>
        )}
      </Show>
      <div class="folder-actions">
        <button type="submit" class="text-button" disabled={busy()}>
          {props.submitLabel}
        </button>
        <Show when={props.onClear}>
          {(clear) => (
            <button
              type="button"
              class="text-button"
              disabled={busy()}
              onClick={() => void finish(() => clear()())}
            >
              {es.sidebar.folderClear}
            </button>
          )}
        </Show>
        <button
          type="button"
          class="text-button"
          disabled={busy()}
          onClick={() => props.onCancel()}
        >
          {es.sidebar.folderCancel}
        </button>
      </div>
    </form>
  )
}
