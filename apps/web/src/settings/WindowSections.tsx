import { createSignal, createUniqueId, For, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { useProviderNames } from '../history/queries.ts'
import { es, format } from '../i18n/es.ts'
import { WINDOW_STYLES } from '../state/settings.ts'
import { ProviderMark } from '../ui/ProviderMark.tsx'

/** Ajustes de esta ventana (se guardan aquí, no en el daemon): su estilo y la imagen de cada proveedor. */
export function WindowSections() {
  return (
    <>
      <StyleSection />
      <IconsSection />
    </>
  )
}

function StyleSection() {
  const { settings } = useModel()
  const name = createUniqueId()
  return (
    <section class="settings-section" aria-label={es.settings.windowSection}>
      <h3>{es.settings.windowSection}</h3>
      <p class="muted">{es.settings.windowHint}</p>
      <div class="settings-row" role="radiogroup" aria-label={es.settings.windowSection}>
        <For each={WINDOW_STYLES}>
          {(style) => (
            <label class="settings-choice">
              <input
                type="radio"
                name={name}
                checked={settings.windowStyle() === style}
                onChange={() => settings.setWindowStyle(style)}
              />
              {es.settings.windowStyles[style]}
            </label>
          )}
        </For>
      </div>
    </section>
  )
}

function IconsSection() {
  const { settings, rasterize } = useModel()
  const names = useProviderNames()
  const [failed, setFailed] = createSignal<string | undefined>()
  // Elegir dos veces seguidas: solo cuenta la última, aunque la primera tarde más en leerse.
  let turn = 0
  const choose = async (provider: string, input: HTMLInputElement) => {
    const file = input.files?.[0]
    // Se vacía para que volver a elegir el mismo archivo avise otra vez.
    input.value = ''
    if (file === undefined) return
    const mine = ++turn
    const icon = await rasterize(file)
    if (mine !== turn) return
    const saved = icon !== undefined && settings.setProviderIcon(provider, icon)
    setFailed(saved ? undefined : provider)
  }
  return (
    <Show when={names.providers().length > 0}>
      <section class="settings-section" aria-label={es.settings.iconsSection}>
        <h3>{es.settings.iconsSection}</h3>
        <p class="muted">{es.settings.iconsHint}</p>
        <ul class="settings-icons">
          <For each={names.providers()}>
            {(p) => (
              <li>
                <span class="settings-icon-box">
                  <ProviderMark provider={p.id} />
                </span>
                <span class="settings-icon-name">{p.name}</span>
                <IconPicker
                  label={format(es.settings.chooseIconFor, { name: p.name })}
                  onPick={(input) => void choose(p.id, input)}
                />
                <Show when={settings.providerIcon(p.id)}>
                  <button
                    type="button"
                    class="text-button"
                    aria-label={format(es.settings.removeIconFor, { name: p.name })}
                    onClick={() => settings.setProviderIcon(p.id, undefined)}
                  >
                    {es.settings.removeIcon}
                  </button>
                </Show>
                <Show when={failed() === p.id}>
                  <p class="settings-error" role="alert">
                    {es.settings.iconInvalid}
                  </p>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}

/** Botón que abre el selector de archivos del sistema (el campo de archivo no se puede dibujar como los demás). */
function IconPicker(props: { label: string; onPick: (input: HTMLInputElement) => void }) {
  let input!: HTMLInputElement
  return (
    <>
      <button
        type="button"
        class="text-button"
        aria-label={props.label}
        onClick={() => input.click()}
      >
        {es.settings.chooseIcon}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        aria-label={props.label}
        onChange={(e) => props.onPick(e.currentTarget)}
      />
    </>
  )
}
