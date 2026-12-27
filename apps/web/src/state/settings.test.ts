import fc from 'fast-check'
import { createRoot } from 'solid-js'
import { describe, expect, it } from 'vitest'
import {
  browserStorage,
  createSettings,
  DEFAULT_SETTINGS,
  MAX_ICON_CHARS,
  readSettings,
  SETTINGS_KEY,
  type SettingsStorage,
} from './settings.ts'

function memory(initial?: string): SettingsStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  if (initial !== undefined) data.set(SETTINGS_KEY, initial)
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  }
}

describe('settings', () => {
  it('por omisión las notificaciones están desactivadas', () => {
    expect(readSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(readSettings(memory())).toEqual(DEFAULT_SETTINGS)
  })

  it('guarda y recupera el ajuste', () =>
    createRoot((dispose) => {
      const storage = memory()
      const a = createSettings(storage)
      a.setNotifications(true)
      expect(JSON.parse(storage.data.get(SETTINGS_KEY) as string)).toEqual({
        ...DEFAULT_SETTINGS,
        notifications: true,
      })
      expect(createSettings(storage).notifications()).toBe(true)
      a.setNotifications(false)
      expect(createSettings(storage).notifications()).toBe(false)
      dispose()
    }))

  it('sin almacenamiento sigue funcionando en memoria', () =>
    createRoot((dispose) => {
      const s = createSettings(undefined)
      s.setNotifications(true)
      expect(s.notifications()).toBe(true)
      dispose()
    }))

  it('un almacenamiento que lanza no rompe nada', () =>
    createRoot((dispose) => {
      const broken: SettingsStorage = {
        getItem: () => {
          throw new Error('bloqueado')
        },
        setItem: () => {
          throw new Error('cuota')
        },
      }
      const s = createSettings(broken)
      expect(s.notifications()).toBe(false)
      expect(() => s.setNotifications(true)).not.toThrow()
      expect(s.notifications()).toBe(true)
      dispose()
    }))

  it('browserStorage tolera el acceso bloqueado', () => {
    const win = {
      get localStorage(): SettingsStorage {
        throw new Error('SecurityError')
      },
    }
    expect(browserStorage(win)).toBeUndefined()
  })
})

describe('settings: mascota oculta', () => {
  it('se guarda sin pisar las notificaciones y sobrevive a recargar', () =>
    createRoot((dispose) => {
      const storage = memory()
      const a = createSettings(storage)
      a.setNotifications(true)
      a.setCompanionHidden(true)
      const b = createSettings(storage)
      expect(b.companionHidden()).toBe(true)
      expect(b.notifications()).toBe(true)
      b.setCompanionHidden(false)
      expect(createSettings(storage).companionHidden()).toBe(false)
      expect(createSettings(storage).notifications()).toBe(true)
      dispose()
    }))

  it('un valor que no es booleano vuelve a «visible»', () => {
    expect(readSettings(memory('{"companionHidden":"si"}')).companionHidden).toBe(false)
    expect(readSettings(memory('{"companionHidden":1}')).companionHidden).toBe(false)
  })
})

const PNG = 'data:image/png;base64,iVBORw0KGgo='

describe('settings: ventana y proveedores', () => {
  it('el estilo de ventana se guarda y uno desconocido vuelve al de fábrica', () =>
    createRoot((dispose) => {
      const storage = memory()
      const a = createSettings(storage)
      expect(a.windowStyle()).toBe('agents')
      a.setWindowStyle('classic')
      expect(createSettings(storage).windowStyle()).toBe('classic')
      expect(readSettings(memory('{"windowStyle":"otra"}')).windowStyle).toBe('agents')
      dispose()
    }))

  it('los valores de partida mandan solo sobre lo que no se guardó', () => {
    const defaults = { ...DEFAULT_SETTINGS, windowStyle: 'classic' } as const
    expect(readSettings(memory('{"detailsOpen":false}'), defaults)).toEqual({
      ...defaults,
      detailsOpen: false,
    })
    expect(readSettings(memory('{"windowStyle":"agents"}'), defaults).windowStyle).toBe('agents')
  })

  it('la imagen de un proveedor se guarda, se recupera y se quita', () =>
    createRoot((dispose) => {
      const storage = memory()
      const a = createSettings(storage)
      expect(a.setProviderIcon('claude', PNG)).toBe(true)
      expect(createSettings(storage).providerIcon('claude')).toBe(PNG)
      expect(a.setProviderIcon('claude', undefined)).toBe(true)
      expect(a.providerIcon('claude')).toBeUndefined()
      expect(createSettings(storage).providerIcon('claude')).toBeUndefined()
      dispose()
    }))

  it('rechaza imágenes que no son un PNG incrustado y nombres hostiles', () =>
    createRoot((dispose) => {
      const s = createSettings(memory())
      for (const bad of [
        '',
        'https://ejemplo.test/a.png',
        'javascript:alert(1)',
        'data:image/svg+xml;base64,PHN2Zz4=',
        'data:text/html;base64,PGI+',
        `${PNG}" onerror="x`,
        `data:image/png;base64,${'A'.repeat(MAX_ICON_CHARS)}`,
      ])
        expect(s.setProviderIcon('claude', bad), bad.slice(0, 40)).toBe(false)
      for (const id of ['', '__proto__', 'Claude', '../x', 'a'.repeat(40)])
        expect(s.setProviderIcon(id, PNG), id).toBe(false)
      expect(s.providerIcon('__proto__')).toBeUndefined()
      expect(s.providerIcon('constructor')).toBeUndefined()
      dispose()
    }))

  it('al leer descarta las imágenes inválidas y pone un tope a cuántas guarda', () => {
    const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`p${i}`, PNG]))
    const read = (providerIcons: unknown) =>
      readSettings(memory(JSON.stringify({ providerIcons }))).providerIcons
    expect(read({ claude: PNG, codex: 'http://x', MALO: PNG, gemini: 7 })).toEqual({ claude: PNG })
    expect(Object.keys(read(many))).toHaveLength(32)
    for (const junk of [null, 'x', 7, [PNG]]) expect(read(junk)).toEqual({})
  })
})

describe('settings (adversarial y propiedades)', () => {
  it('basura guardada cae a los valores por omisión', () => {
    for (const raw of [
      '',
      '{',
      'null',
      '[]',
      '"x"',
      '42',
      '{"notifications":"yes"}',
      '{"notifications":1}',
    ]) {
      expect(readSettings(memory(raw))).toEqual(DEFAULT_SETTINGS)
    }
  })

  it('ignora campos desconocidos y prototipos hostiles', () => {
    expect(readSettings(memory('{"notifications":true,"__proto__":{"x":1},"otro":1}'))).toEqual({
      ...DEFAULT_SETTINGS,
      notifications: true,
    })
  })

  it('la barra lateral colapsada se guarda, se recupera y tolera basura', () =>
    createRoot((dispose) => {
      const storage = memory()
      const a = createSettings(storage)
      expect(a.sidebarCollapsed()).toBe(false)
      a.setSidebarCollapsed(true)
      expect(createSettings(storage).sidebarCollapsed()).toBe(true)
      expect(readSettings(memory('{"sidebarCollapsed":"si"}')).sidebarCollapsed).toBe(false)
      expect(readSettings(memory('{"sidebarCollapsed":1}')).sidebarCollapsed).toBe(false)
      a.setSidebarCollapsed(false)
      expect(createSettings(storage).sidebarCollapsed()).toBe(false)
      dispose()
    }))

  it('propiedad: cualquier cadena produce un booleano y nunca lanza', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (raw) => {
        const out = readSettings(memory(raw))
        return typeof out.notifications === 'boolean'
      }),
    )
    fc.assert(
      fc.property(fc.json(), (raw) => typeof readSettings(memory(raw)).notifications === 'boolean'),
    )
  })
})
