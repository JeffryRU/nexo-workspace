import { Show } from 'solid-js'
import { useModel } from '../app/model.tsx'

/**
 * Imagen que el usuario eligió para un proveedor. Nexo no incluye logos de terceros: sin imagen no pinta nada y quien
 * la usa muestra siempre el nombre al lado, así que es decorativa.
 */
export function ProviderMark(props: { provider: string | undefined }) {
  const { settings } = useModel()
  const icon = () =>
    props.provider === undefined ? undefined : settings.providerIcon(props.provider)
  return (
    <Show when={icon()}>
      {(src) => <img class="provider-mark" src={src()} alt="" draggable={false} />}
    </Show>
  )
}
