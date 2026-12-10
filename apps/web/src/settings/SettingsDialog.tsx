import { agentApi, settingsApi } from '@nexo/client'
import type { SettingsView } from '@nexo/contracts'
import { useMutation, useQuery, useQueryClient } from '@tanstack/solid-query'
import { createEffect, createSignal, createUniqueId, For, on, Show } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es, format } from '../i18n/es.ts'
import { Dialog } from '../ui/Dialog.tsx'
import { SETTINGS_KEY, useSettings } from './queries.ts'
import './settings.css'

const PROVIDERS_TIMEOUT_MS = 60_000
/** «la de tu sistema (Windows)»: el nombre del sistema, nunca su id (`win32`); uno desconocido no se nombra. */
export function systemSourceText(platform: SettingsView['platform']): string {
  if (platform === 'other') return es.settings.sourceSystemOther
  return format(es.settings.sourceSystem, { platform: es.settings.platformNames[platform] })
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * Ajustes en caliente: la carpeta predeterminada de agentes y terminales (editar o volver a la del sistema), volver a
 * detectar los proveedores y qué credenciales hay en la memoria del daemon (solo si hay: nunca su valor). Todo se
 * aplica sin reiniciar; las demás ventanas se enteran por `settings.changed`.
 */
export function SettingsDialog() {
  const app = useModel()
  const queryClient = useQueryClient()
  const settings = useSettings()
  const [draft, setDraft] = createSignal('')
  const [saved, setSaved] = createSignal<string | undefined>()
  const inputId = createUniqueId()
  const hintId = createUniqueId()

  // El campo empieza con la carpeta actual y se rellena de nuevo cuando cambia (aquí, en otra ventana o en la CLI).
  createEffect(
    on(
      () => settings.data?.defaultCwd,
      (cwd) => {
        if (cwd !== undefined) setDraft(cwd)
      },
    ),
  )

  const configure = useMutation(() => ({
    mutationFn: async (defaultCwd: string | null): Promise<SettingsView> => {
      const client = app.agentClient()
      if (client === undefined) throw new Error(es.status.offline)
      return settingsApi(client).configure({ defaultCwd })
    },
    onMutate: () => setSaved(undefined),
    onSuccess: (view) => {
      queryClient.setQueryData(SETTINGS_KEY, view)
      setSaved(view.defaultCwd)
    },
  }))

  const providers = useQuery(() => ({
    queryKey: ['agent.providers'],
    queryFn: async () => {
      const client = app.agentClient()
      if (client === undefined) throw new Error(es.status.offline)
      return (await agentApi(client).providers({ timeoutMs: PROVIDERS_TIMEOUT_MS })).providers
    },
    enabled: app.status() === 'open',
    staleTime: 5 * 60_000,
  }))
  // Refresca la consulta compartida: los paneles de agente sin sesión ven enseguida lo detectado.
  const redetect = () => void providers.refetch()

  const trimmed = () => draft().trim()
  const canSave = () =>
    settings.data !== undefined &&
    !configure.isPending &&
    trimmed() !== '' &&
    trimmed() !== settings.data.defaultCwd
  const save = () => {
    if (canSave()) configure.mutate(trimmed())
  }
  const sourceText = (s: SettingsView) =>
    s.defaultCwdSource === 'system' ? systemSourceText(s.platform) : es.settings.sourceUser
  const credential = (on: boolean) => (on ? es.settings.credentialSet : es.settings.credentialUnset)

  return (
    <Show when={app.ui.settingsOpen()}>
      <Dialog
        label={es.settings.title}
        closeLabel={es.settings.close}
        class="settings-dialog"
        onClose={() => app.ui.setSettingsOpen(false)}
      >
        <Show when={settings.isError}>
          <p class="settings-error" role="alert">
            {format(es.settings.loadFailed, { message: errorText(settings.error) })}
          </p>
        </Show>
        <Show when={settings.data} fallback={<p class="muted">{es.settings.loading}</p>}>
          {(s) => (
            <>
              <section class="settings-section" aria-labelledby={`${inputId}-h`}>
                <h3 id={`${inputId}-h`}>{es.settings.folderSection}</h3>
                <p class="muted" id={hintId}>
                  {format(es.settings.folderHint, { system: s().systemDefaultCwd })}
                </p>
                <p
                  class="settings-current ellipsis"
                  title={s().defaultCwd}
                  data-testid="settings-current"
                >
                  {format(es.settings.folderCurrent, { cwd: s().defaultCwd })} · {sourceText(s())}
                </p>
                <form
                  class="settings-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    save()
                  }}
                >
                  <label class="sr-only" for={inputId}>
                    {es.settings.folderLabel}
                  </label>
                  <input
                    id={inputId}
                    class="settings-input"
                    type="text"
                    spellcheck={false}
                    autocomplete="off"
                    maxLength={4096}
                    aria-describedby={hintId}
                    value={draft()}
                    disabled={configure.isPending}
                    onInput={(e) => setDraft(e.currentTarget.value)}
                  />
                  <button type="submit" class="text-button" disabled={!canSave()}>
                    {es.settings.save}
                  </button>
                  <button
                    type="button"
                    class="text-button"
                    disabled={configure.isPending || s().defaultCwdSource === 'system'}
                    onClick={() => configure.mutate(null)}
                  >
                    {es.settings.useSystem}
                  </button>
                </form>
                <Show when={configure.isError}>
                  <p class="settings-error" role="alert">
                    {format(es.settings.saveFailed, { message: errorText(configure.error) })}
                  </p>
                </Show>
                <Show when={saved()}>
                  {(cwd) => (
                    <p class="muted" role="status">
                      {format(es.settings.saved, { cwd: cwd() })}
                    </p>
                  )}
                </Show>
              </section>

              <section class="settings-section" aria-label={es.settings.providersSection}>
                <h3>{es.settings.providersSection}</h3>
                <p class="muted">{es.settings.providersHint}</p>
                <div class="settings-row">
                  <button
                    type="button"
                    class="text-button"
                    disabled={providers.isFetching}
                    aria-busy={providers.isFetching}
                    onClick={redetect}
                  >
                    {providers.isFetching ? es.settings.redetecting : es.settings.redetect}
                  </button>
                </div>
                <Show when={providers.data}>
                  {(list) => (
                    <ul class="settings-providers" aria-live="polite">
                      <For each={list()}>
                        {(p) => (
                          <li data-available={p.available ? 'yes' : 'no'}>
                            {format(
                              p.available
                                ? es.settings.providerAvailable
                                : es.settings.providerUnavailable,
                              { name: p.name },
                            )}
                          </li>
                        )}
                      </For>
                    </ul>
                  )}
                </Show>
              </section>

              <section class="settings-section" aria-label={es.settings.credentials}>
                <h3>{es.settings.credentials}</h3>
                <p class="muted">{es.settings.credentialsHint}</p>
                <p data-testid="settings-credentials">
                  {format(es.settings.credentialClaude, {
                    state: credential(s().credentials.claudeOAuthToken),
                  })}
                  <br />
                  {format(es.settings.credentialAnthropic, {
                    state: credential(s().credentials.anthropicApiKey),
                  })}
                </p>
              </section>
            </>
          )}
        </Show>
      </Dialog>
    </Show>
  )
}
