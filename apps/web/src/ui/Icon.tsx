import { For, type JSX } from 'solid-js'
import './icons.css'

/**
 * Iconos propios en SVG en línea: viewBox 24, trazo uniforme de 1.75 px, `currentColor`, sin dependencias.
 * Casi todos los trazos son del conjunto Lucide (https://lucide.dev, licencia ISC; ver NOTICE en la raíz del
 * repositorio); `sparkle`, `circle-half`, `cat`, `agent`, `board` y los de estado (`state-*`) son dibujos propios. Se
 * pintan siempre `aria-hidden`: el nombre accesible lo pone el botón o el elemento que los contiene (`aria-label` y
 * `title`).
 */
type Shape = string | { d: string; fill: true; stroke?: 'none' }

const DOC = 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z'

const CIRCLE = 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0'
const FRAME = 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z'

const ICONS = {
  plus: ['M5 12h14', 'M12 5v14'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  check: ['M20 6 9 17l-5-5'],
  'chevron-right': ['m9 18 6-6-6-6'],
  'chevron-down': ['m6 9 6 6 6-6'],
  'arrow-up': ['m5 12 7-7 7 7', 'M12 19V5'],
  'arrow-down': ['M12 5v14', 'm19 12-7 7-7-7'],
  'arrow-left': ['m12 19-7-7 7-7', 'M19 12H5'],
  swap: ['M8 3 4 7l4 4', 'M4 7h16', 'm16 21 4-4-4-4', 'M20 17H4'],
  'split-right': [FRAME, 'M12 3v18'],
  'split-down': [FRAME, 'M3 12h18'],
  'panel-left': [FRAME, 'M9 3v18'],
  stop: [
    { d: 'M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z', fill: true },
  ],
  sparkle: [
    'M10 3.5l1.9 5.1L17 10.5l-5.1 1.9L10 17.5l-1.9-5.1L3 10.5l5.1-1.9z',
    'M18.5 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
  ],
  circle: [CIRCLE],
  help: [CIRCLE, 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', 'M12 17h.01'],
  terminal: ['m4 17 6-6-6-6', 'M12 19h8'],
  alert: [
    'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3',
    'M12 9v4',
    'M12 17h.01',
  ],
  'circle-half': [CIRCLE, { d: 'M12 3a9 9 0 0 1 0 18z', fill: true }],
  clock: [CIRCLE, 'M12 7v5l3 2'],
  layers: ['m12 2 9 5-9 5-9-5z', 'm3 12 9 5 9-5', 'm3 17 9 5 9-5'],
  smile: [CIRCLE, 'M8 14s1.5 2 4 2 4-2 4-2', 'M9 9h.01', 'M15 9h.01'],
  bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
  'bell-off': [
    'M8.7 3A6 6 0 0 1 18 8c0 2.7.5 4.6 1 6',
    'M17 17H3s3-2 3-9a4.7 4.7 0 0 1 .3-2',
    'M10.3 21a1.94 1.94 0 0 0 3.4 0',
    'm2 2 20 20',
  ],
  gauge: ['m12 14 4-4', 'M3.3 19a10 10 0 1 1 17.4 0'],
  sliders: [
    'M21 4h-7',
    'M10 4H3',
    'M21 12h-9',
    'M8 12H3',
    'M21 20h-5',
    'M12 20H3',
    'M14 2v4',
    'M8 10v4',
    'M16 18v4',
  ],
  folder: [
    'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z',
  ],
  'refresh-cw': [
    'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
    'M21 3v5h-5',
    'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
    'M8 16H3v5',
  ],
  ellipsis: [
    { d: 'M5 10.4a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 0 0 0-3.2z', fill: true },
    { d: 'M12 10.4a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 0 0 0-3.2z', fill: true },
    { d: 'M19 10.4a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 0 0 0-3.2z', fill: true },
  ],
  agent: [
    'M7 8h10a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3z',
    'M12 8V4',
    'M9.5 13v1',
    'M14.5 13v1',
  ],
  list: ['M4 6h.01', 'M4 12h.01', 'M4 18h.01', 'M9 6h11', 'M9 12h11', 'M9 18h11'],
  board: ['M4 4h4v16H4z', 'M10 4h4v10h-4z', 'M16 4h4v13h-4z'],
  search: ['M3 11a8 8 0 1 0 16 0a8 8 0 1 0-16 0', 'm21 21-4.3-4.3'],
  expand: [
    'M8 3H5a2 2 0 0 0-2 2v3',
    'M21 8V5a2 2 0 0 0-2-2h-3',
    'M3 16v3a2 2 0 0 0 2 2h3',
    'M16 21h3a2 2 0 0 0 2-2v-3',
  ],
  'panel-right': [FRAME, 'M15 3v18'],
  file: [DOC, 'M14 3v6h6'],
  diff: [DOC, 'M14 3v6h6', 'M12 11v4', 'M10 13h4', 'M10 17h4'],
  edit: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
  cat: [
    'M4 4l5 3.2c2-.5 4-.5 6 0L20 4v9a8 7.5 0 0 1-16 0z',
    'M9 12.2v.8',
    'M15 12.2v.8',
    'M10.3 16.3l1.7.9 1.7-.9',
  ],
  gear: [
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
    'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  ],
  // Estados de un agente: cada uno tiene su silueta, así se distinguen sin mirar el color. Los rellenos llevan la
  // marca calada (`evenodd`), que deja ver el fondo.
  'state-needs-input': [
    {
      d: 'M12 1.5 22.5 12 12 22.5 1.5 12zM10.7 6.8h2.6v6.4h-2.6zM10.7 15.2h2.6v2.6h-2.6z',
      fill: true,
      stroke: 'none',
    },
  ],
  'state-working': ['M12 3a9 9 0 1 1-9 9', 'M12 8a4 4 0 1 1-4 4'],
  'state-done': [
    {
      d: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0zM7.5 10.6 6 12.1l4.5 4.5L18 9.1l-1.5-1.5-6 6z',
      fill: true,
      stroke: 'none',
    },
  ],
  'state-idle': ['M4.5 12a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0'],
  'state-error': ['M8 2.5h8L21.5 8v8L16 21.5H8L2.5 16V8z', 'm9 9 6 6', 'm15 9-6 6'],
} as const satisfies Record<string, readonly Shape[]>

export type IconName = keyof typeof ICONS
export type IconSize = 'sm' | 'md' | 'lg'

export const ICON_NAMES = Object.keys(ICONS) as IconName[]

/** Icono SVG decorativo; el tamaño sale de las variables `--icon-sm|md|lg`. */
export function Icon(props: { name: IconName; size?: IconSize; class?: string }): JSX.Element {
  const shapes = (): readonly Shape[] => (Object.hasOwn(ICONS, props.name) ? ICONS[props.name] : [])
  return (
    <svg
      class={`icon icon-${props.size ?? 'md'}${props.class === undefined ? '' : ` ${props.class}`}`}
      data-icon={props.name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <For each={shapes()}>
        {(shape) =>
          typeof shape === 'string' ? (
            <path d={shape} />
          ) : (
            <path d={shape.d} stroke={shape.stroke} fill="currentColor" fill-rule="evenodd" />
          )
        }
      </For>
    </svg>
  )
}
