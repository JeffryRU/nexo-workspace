import { useModel } from '../app/model.tsx'
import { es, format } from '../i18n/es.ts'
import { useMemoryStatus } from '../memory/queries.ts'
import { keyLabel } from '../shortcuts/key-label.ts'
import { Icon } from './Icon.tsx'
import { type DialogName, preload } from './lazy-dialogs.tsx'

/**
 * Botones de la barra de estado que abren los diálogos. Viven aparte de los diálogos para que estos sean módulos
 * diferidos: apuntar o enfocar el botón ya empieza a descargar el diálogo.
 */
const warm = (name: DialogName) => ({
  onPointerEnter: () => preload(name),
  onFocus: () => preload(name),
})

export function HistoryToggle() {
  const app = useModel()
  return (
    <button
      type="button"
      class="status-toggle history-toggle"
      title={es.history.openHint}
      aria-haspopup="dialog"
      onClick={() => app.ui.setHistoryOpen(true)}
      {...warm('history')}
    >
      <Icon name="clock" />
      <span class="status-label">{es.history.open}</span>
    </button>
  )
}

/** Botón de la barra de estado que abre la ventana de memoria; indica si está activada. */
export function MemoryToggle() {
  const app = useModel()
  const status = useMemoryStatus(() => undefined)
  return (
    <button
      type="button"
      class="status-toggle memory-toggle"
      data-state={status.data?.enabled === true ? 'on' : 'off'}
      title={es.memory.openHint}
      aria-haspopup="dialog"
      onClick={() => app.ui.setMemoryOpen(true)}
      {...warm('memory')}
    >
      <Icon name="layers" />
      <span class="status-label">
        {status.data === undefined
          ? es.memory.open
          : `${es.memory.open}: ${status.data.enabled ? es.memory.stateOn : es.memory.stateOff}`}
      </span>
    </button>
  )
}

/** Botón de la barra de estado que abre el selector de mascota. */
export function CompanionToggle() {
  const app = useModel()
  return (
    <button
      type="button"
      class="status-toggle companion-toggle"
      title={es.companion.openHint}
      aria-haspopup="dialog"
      onClick={() => app.ui.setCompanionOpen(true)}
      {...warm('companion')}
    >
      <Icon name="smile" />
      <span class="status-label">{es.companion.open}</span>
    </button>
  )
}

/** Botón de la barra de estado que abre los ajustes en caliente (carpeta predeterminada y proveedores). */
export function SettingsToggle() {
  const app = useModel()
  return (
    <button
      type="button"
      class="status-toggle settings-toggle"
      title={es.settings.openHint}
      aria-haspopup="dialog"
      onClick={() => app.ui.setSettingsOpen(true)}
      {...warm('settings')}
    >
      <Icon name="sliders" />
      <span class="status-label">{es.settings.open}</span>
    </button>
  )
}

/** Botón de la barra de estado que abre la ayuda: los atajos se descubren sin tener que adivinar «?». */
export function HelpToggle() {
  const { ui } = useModel()
  const title = () =>
    format(es.help.openHint, { key: keyLabel(ui.keymap['help.toggle'][0] ?? '?') })
  return (
    <button
      type="button"
      class="status-toggle help-toggle"
      title={title()}
      aria-label={es.help.open}
      aria-haspopup="dialog"
      onClick={() => ui.setHelpOpen(true)}
      {...warm('help')}
    >
      <Icon name="help" />
    </button>
  )
}
