import { updateApi } from '@nexo/client'
import type { UpdateProgress, UpdateStatus } from '@nexo/contracts'
import { useQuery, useQueryClient } from '@tanstack/solid-query'
import { createEffect, createSignal, Match, onCleanup, Show, Switch } from 'solid-js'
import { useModel } from '../app/model.tsx'
import { es, format } from '../i18n/es.ts'
import { Dialog } from '../ui/Dialog.tsx'
import { Icon } from '../ui/Icon.tsx'
import './update.css'
import {
  detectInvoke,
  errorMessage,
  formatDate,
  formatMegabytes,
  hasUpdate,
  progressPercent,
  RELAUNCH_COMMAND,
} from './view.ts'

const KEY = ['update'] as const
/** El daemon corta la instalación a los 15 min; se espera un poco más para recibir su error. */
const APPLY_TIMEOUT_MS = 16 * 60_000

type Step = 'info' | 'confirm' | 'applying' | 'restarting'

/** Estado de las actualizaciones; `update.available` lo sustituye y `update.progress` informa la descarga. */
export function useUpdate() {
  const app = useModel()
  const queryClient = useQueryClient()
  const [progress, setProgress] = createSignal<UpdateProgress | undefined>()
  const query = useQuery(() => ({
    queryKey: KEY,
    queryFn: async (): Promise<UpdateStatus> => {
      const client = app.agentClient()
      if (client === undefined) throw new Error(es.status.offline)
      return updateApi(client).check(false, { timeoutMs: 30_000 })
    },
    enabled: app.status() === 'open',
    staleTime: 10 * 60_000,
    retry: false,
  }))
  createEffect(() => {
    const client = app.status() === 'open' ? app.agentClient() : undefined
    if (client === undefined) return
    const api = updateApi(client)
    const offA = api.onAvailable((status) => queryClient.setQueryData<UpdateStatus>(KEY, status))
    const offP = api.onProgress((p) => setProgress(p))
    onCleanup(() => {
      offA()
      offP()
    })
  })
  return { query, progress, setProgress, client: () => app.agentClient() }
}

/** Aviso discreto en la barra de estado («Actualización disponible vX.Y.Z») y su diálogo. */
export function UpdateIndicator() {
  const { query, progress, setProgress, client } = useUpdate()
  const [open, setOpen] = createSignal(false)
  const [step, setStep] = createSignal<Step>('info')
  const [error, setError] = createSignal<string | undefined>()
  const status = () => query.data
  const invoke = () => detectInvoke(window as { __TAURI__?: unknown })

  const close = () => {
    setOpen(false)
    if (step() === 'confirm') setStep('info')
  }

  const relaunch = async () => {
    const run = invoke()
    if (run === undefined) return
    setStep('restarting')
    try {
      await run(RELAUNCH_COMMAND)
    } catch (e) {
      setStep('info')
      setError(format(es.update.failed, { message: errorMessage(e) }))
    }
  }

  const apply = async () => {
    const c = client()
    if (c === undefined) {
      setError(format(es.update.failed, { message: es.status.offline }))
      return
    }
    setError(undefined)
    setProgress(undefined)
    setStep('applying')
    try {
      await updateApi(c).apply({ timeoutMs: APPLY_TIMEOUT_MS })
    } catch (e) {
      setStep('info')
      setError(format(es.update.failed, { message: errorMessage(e) }))
      void query.refetch()
      return
    }
    await relaunch()
  }

  return (
    <Show when={hasUpdate(status())}>
      <button
        type="button"
        class="status-toggle update-toggle"
        data-phase={status()?.phase}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Icon name="arrow-down" />
        <span>
          {status()?.ready === undefined
            ? format(es.update.available, { version: status()?.latest ?? '' })
            : es.update.readyShort}
        </span>
      </button>
      <Show when={open() && status()}>
        {(s) => (
          <UpdateDialog
            status={s()}
            step={step()}
            error={error()}
            progress={progress()}
            desktop={invoke() !== undefined}
            onClose={close}
            onUpdate={() => setStep('confirm')}
            onCancel={() => setStep('info')}
            onConfirm={() => void apply()}
            onRelaunch={() => void relaunch()}
          />
        )}
      </Show>
    </Show>
  )
}

function UpdateDialog(props: {
  status: UpdateStatus
  step: Step
  error: string | undefined
  progress: UpdateProgress | undefined
  desktop: boolean
  onClose: () => void
  onUpdate: () => void
  onCancel: () => void
  onConfirm: () => void
  onRelaunch: () => void
}) {
  const s = () => props.status
  const published = () => formatDate(s().publishedAt)
  const automatic = () => props.desktop && s().apply !== 'manual'
  const pct = () => progressPercent(props.progress)
  return (
    <Dialog
      label={es.update.title}
      closeLabel={es.update.close}
      onClose={props.onClose}
      onEscape={props.step === 'confirm' ? props.onCancel : props.onClose}
      refocus={() => props.step}
      class="update-dialog"
    >
      <p class="update-versions">
        {format(es.update.versions, { current: s().current, latest: s().latest ?? s().current })}
        <Show when={published()}>
          {(d) => <span class="muted"> · {format(es.update.published, { date: d() })}</span>}
        </Show>
      </p>
      <h3 class="update-notes-title">{es.update.notes}</h3>
      <Show
        when={(s().notes ?? '').trim().length > 0}
        fallback={<p class="muted">{es.update.noNotes}</p>}
      >
        {/* Texto plano: las notas vienen de GitHub y nunca se interpretan como HTML. */}
        <pre class="update-notes">{s().notes}</pre>
      </Show>
      <Show when={props.error}>
        {(message) => (
          <p class="update-error" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <Show when={props.error === undefined && s().phase === 'error' && s().reason}>
        {(reason) => (
          <p class="update-error" role="alert">
            {format(es.update.failed, { message: reason() })}
          </p>
        )}
      </Show>
      <Switch>
        <Match when={!automatic()}>
          <p class="update-hint">{props.desktop ? es.update.manual : es.update.browser}</p>
          <Show when={s().releaseUrl}>
            {(url) => (
              <div class="update-actions">
                <a class="update-link" href={url()} target="_blank" rel="noopener noreferrer">
                  {es.update.openRelease}
                </a>
              </div>
            )}
          </Show>
        </Match>
        <Match when={props.step === 'confirm'}>
          <p class="update-warning" role="note">
            {s().apply === 'installer' ? es.update.warningInstaller : es.update.warning}
          </p>
          <div class="update-actions">
            <button type="button" onClick={() => props.onCancel()}>
              {es.update.cancel}
            </button>
            <button type="button" class="primary" onClick={() => props.onConfirm()}>
              {es.update.confirm}
            </button>
          </div>
        </Match>
        <Match when={props.step === 'applying'}>
          <div class="update-progress">
            <p role="status">{es.update.phases[props.progress?.phase ?? 'downloading']}</p>
            <div
              class="update-bar"
              role="progressbar"
              aria-label={es.update.progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct()}
              aria-valuetext={
                props.progress === undefined
                  ? undefined
                  : props.progress.totalBytes === undefined
                    ? formatMegabytes(props.progress.receivedBytes)
                    : format(es.update.bytes, {
                        received: formatMegabytes(props.progress.receivedBytes),
                        total: formatMegabytes(props.progress.totalBytes),
                      })
              }
            >
              <span class="update-bar-fill" style={{ width: `${pct() ?? 0}%` }} />
            </div>
          </div>
        </Match>
        <Match when={props.step === 'restarting'}>
          <p role="status">{es.update.restarting}</p>
        </Match>
        <Match when={s().ready !== undefined}>
          <p class="update-hint">{es.update.readyHint}</p>
          <div class="update-actions">
            <button type="button" class="primary" onClick={() => props.onRelaunch()}>
              {es.update.restart}
            </button>
          </div>
        </Match>
        <Match when={true}>
          <div class="update-actions">
            <Show when={s().releaseUrl}>
              {(url) => (
                <a class="update-link" href={url()} target="_blank" rel="noopener noreferrer">
                  {es.update.openRelease}
                </a>
              )}
            </Show>
            <button type="button" class="primary" onClick={() => props.onUpdate()}>
              {es.update.update}
            </button>
          </div>
        </Match>
      </Switch>
    </Dialog>
  )
}
