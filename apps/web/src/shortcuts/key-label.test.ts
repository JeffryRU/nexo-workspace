import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { keyLabel, keyName, keyRangeLabel } from './key-label.ts'
import { DEFAULT_KEYMAP } from './keymap.ts'

describe('keyLabel: teclas en español', () => {
  it('rotula modificadores y teclas especiales como un teclado español', () => {
    expect(keyLabel('Alt+Shift+T')).toBe('Alt+Mayús+T')
    expect(keyLabel('Alt+ArrowLeft')).toBe('Alt+←')
    expect(keyLabel('Alt+ArrowRight')).toBe('Alt+→')
    expect(keyLabel('Alt+Shift+ArrowDown')).toBe('Alt+Mayús+↓')
    expect(keyLabel('Alt+Shift+ArrowUp')).toBe('Alt+Mayús+↑')
    expect(keyLabel('Ctrl+PageDown')).toBe('Ctrl+AvPág')
    expect(keyLabel('Alt+PageUp')).toBe('Alt+RePág')
    expect(keyLabel('Escape')).toBe('Esc')
    expect(keyLabel('F2')).toBe('F2')
    expect(keyLabel('?')).toBe('?')
    expect(keyLabel('ctrl+shift+p')).toBe('Ctrl+Mayús+P')
  })

  it('ningún atajo predeterminado se muestra con nombres en inglés', () => {
    for (const combos of Object.values(DEFAULT_KEYMAP)) {
      for (const combo of combos) {
        expect(keyLabel(combo)).not.toMatch(/Shift|Arrow|Page|Escape/)
      }
    }
  })

  it('la serie Alt+1…9 se rotula junta y una serie rota cae a la primera', () => {
    expect(keyRangeLabel('Alt+1', 'Alt+9')).toBe('Alt+1…9')
    expect(keyRangeLabel('Alt+1', 'Ctrl+9')).toBe('Alt+1')
    expect(keyRangeLabel('Alt+1', undefined)).toBe('Alt+1')
    expect(keyRangeLabel(undefined, 'Alt+9')).toBe('')
    expect(keyRangeLabel('Alt+ArrowLeft', 'Alt+ArrowRight')).toBe('Alt+←')
  })

  it('adversarial: «+» como tecla, combinaciones vacías o raras no rompen', () => {
    expect(keyLabel('Ctrl++')).toBe('Ctrl++')
    expect(keyLabel('+')).toBe('+')
    expect(keyLabel('')).toBe('')
    expect(keyLabel('Shift+')).toBe('Mayús+')
    expect(keyName(' ')).toBe('Espacio')
  })

  it('con cualquier texto devuelve un texto y conserva la tecla de un carácter', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (combo) => {
        expect(typeof keyLabel(combo)).toBe('string')
      }),
    )
    fc.assert(
      fc.property(
        fc.subarray(['Ctrl', 'Alt', 'Shift', 'Meta']),
        fc.stringMatching(/^[a-z0-9]$/),
        (mods, key) => {
          const label = keyLabel([...mods, key].join('+'))
          expect(label.endsWith(key.toUpperCase())).toBe(true)
          expect(label.split('+')).toHaveLength(mods.length + 1)
        },
      ),
    )
  })
})
