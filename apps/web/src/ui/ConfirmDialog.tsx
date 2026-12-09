import { createUniqueId, onMount, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es } from '../i18n/es.ts'
import { Dialog } from './Dialog.tsx'
import './Overlays.css'

/**
 * Pregunta de confirmación (la pide `ui.confirm`). Esc, la «×» y «Cancelar» responden que no; el foco empieza en
 * «Cancelar», así que Intro por inercia no cierra nada.
 */
export function ConfirmDialog() {
  const { ui } = useModel()
  return (
    <Show when={ui.confirming()} keyed>
      {(request) => <ConfirmBody request={request} />}
    </Show>
  )
}

function ConfirmBody(props: {
  request: NonNullable<ReturnType<ReturnType<typeof useModel>['ui']['confirming']>>
}) {
  let cancel!: HTMLButtonElement
  const messageId = createUniqueId()
  onMount(() => queueMicrotask(() => cancel.focus()))
  const no = () => props.request.answer(false)
  return (
    <Dialog
      label={props.request.title}
      closeLabel={es.closeConfirm.dismiss}
      onClose={no}
      class="confirm-dialog"
    >
      <p id={messageId} class="confirm-message">
        {props.request.message}
      </p>
      <div class="confirm-actions">
        <button ref={cancel} type="button" class="text-button" onClick={no}>
          {es.closeConfirm.cancel}
        </button>
        <button
          type="button"
          class="text-button danger"
          aria-describedby={messageId}
          onClick={() => props.request.answer(true)}
        >
          {props.request.confirmLabel}
        </button>
      </div>
    </Dialog>
  )
}
