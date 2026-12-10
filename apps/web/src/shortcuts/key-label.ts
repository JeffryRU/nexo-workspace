/**
 * Nombres en español de las teclas, como los rotula un teclado español: el mapa de atajos guarda nombres de
 * `KeyboardEvent.key` (`Shift`, `ArrowLeft`, `PageDown`…) y aquí se convierten para mostrarlos en la ayuda, en los
 * títulos de los botones y en los avisos.
 */
const MODIFIER_LABELS: Readonly<Record<string, string>> = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  shift: 'Mayús',
  meta: 'Meta',
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'RePág',
  PageDown: 'AvPág',
  Escape: 'Esc',
  Esc: 'Esc',
  Enter: 'Intro',
  Backspace: 'Retroceso',
  Delete: 'Supr',
  Insert: 'Insert',
  Home: 'Inicio',
  End: 'Fin',
  Tab: 'Tab',
  ' ': 'Espacio',
  Space: 'Espacio',
}

/** Partes de una combinación (`Alt+Shift+T`); la tecla `+` se admite al final (`Ctrl++`). */
function splitCombo(combo: string): { mods: string[]; key: string } {
  if (combo === '+') return { mods: [], key: '+' }
  if (combo.endsWith('++')) {
    return { mods: combo.slice(0, -2).split('+').filter(Boolean), key: '+' }
  }
  const parts = combo.split('+')
  const key = parts.pop() ?? ''
  return { mods: parts.filter(Boolean), key }
}

/** Nombre de una tecla suelta: `ArrowLeft` → `←`, `t` → `T`, `F2` → `F2`. */
export function keyName(key: string): string {
  const known = KEY_LABELS[key]
  if (known !== undefined) return known
  return key.length === 1 ? key.toUpperCase() : key
}

/** `Alt+Shift+ArrowDown` → `Alt+Mayús+↓`; `Ctrl+PageDown` → `Ctrl+AvPág`. */
export function keyLabel(combo: string): string {
  const { mods, key } = splitCombo(combo)
  const named = mods.map((m) => MODIFIER_LABELS[m.toLowerCase()] ?? m)
  return [...named, keyName(key)].join('+')
}

/**
 * Rótulo de una serie de combinaciones que solo cambian en la última tecla, p. ej. `Alt+1`…`Alt+9` → `Alt+1…9`.
 * Si no forman una serie así, se rotula solo la primera.
 */
export function keyRangeLabel(first: string | undefined, last: string | undefined): string {
  if (first === undefined) return ''
  if (last === undefined || last === first) return keyLabel(first)
  const a = splitCombo(first)
  const b = splitCombo(last)
  const sameMods = a.mods.join('+').toLowerCase() === b.mods.join('+').toLowerCase()
  if (!sameMods || a.key.length !== 1 || b.key.length !== 1) return keyLabel(first)
  return `${keyLabel(first)}…${keyName(b.key)}`
}
