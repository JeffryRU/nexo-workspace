import { methods } from '@nexo/contracts'
import { RecordingEventBus } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { DomainError } from './errors.ts'
import { SettingsService } from './settings-service.ts'

// core no carga los tipos de Node ni del DOM: el temporizador existe igual en el entorno de Vitest.
declare function setTimeout(callback: () => void, ms?: number): unknown

const params = methods['settings.configure'].params

function make(
  isDirectory: (p: string) => Promise<boolean>,
  save?: (c: string | undefined) => Promise<void>,
) {
  const bus = new RecordingEventBus()
  const saved: (string | undefined)[] = []
  const service = new SettingsService({
    bus,
    platform: 'win32',
    systemDefaultCwd: 'C:\\Users\\ana',
    isDirectory,
    onSaveDefaultCwd:
      save ??
      (async (c) => {
        saved.push(c)
      }),
    onCredentials: () => {},
  })
  return { service, bus, saved }
}

describe('SettingsService (adversarial)', () => {
  it('el esquema rechaza rutas relativas, con controles, enormes o vacías', () => {
    for (const defaultCwd of [
      '',
      'relativa',
      './x',
      '..\\x',
      'C:',
      'C:relativa',
      '/tmp/\u0000x',
      '/tmp/\nx',
      '/tmp/\u001bx',
      `/${'a'.repeat(5000)}`,
    ]) {
      expect(params.safeParse({ defaultCwd }).success, JSON.stringify(defaultCwd)).toBe(false)
    }
    for (const defaultCwd of ['/', '/home/ana', 'C:\\Users\\ana', 'd:/obra', '\\\\srv\\share']) {
      expect(params.safeParse({ defaultCwd }).success, defaultCwd).toBe(true)
    }
  })

  it('el esquema rechaza credenciales hostiles y campos de más', () => {
    for (const credentials of [
      {},
      { anthropicApiKey: 'corto' },
      { anthropicApiKey: 'con espacio dentro' },
      { anthropicApiKey: 'línea\nnueva-abcdef' },
      { anthropicApiKey: 'x'.repeat(5000) },
      { anthropicApiKey: 'sk-ant-ñandú-abcdef' },
      { otra: 'sk-ant-api03-abcdefgh' },
      { claudeOAuthToken: 'sk-ant-api03-abcdefgh' },
      { anthropicApiKey: 'sk-ant-oat01-abcdefgh' },
      { anthropicApiKey: 'SK-ANT-OAT01-abcdefgh' },
    ]) {
      expect(params.safeParse({ credentials }).success, JSON.stringify(credentials)).toBe(false)
    }
    expect(params.safeParse({}).success).toBe(false)
    expect(params.safeParse({ defaultCwd: '/x', extra: 1 }).success).toBe(false)
    expect(params.safeParse({ credentials: { anthropicApiKey: null } }).success).toBe(true)
  })

  it('isDirectory que lanza cuenta como carpeta inexistente', async () => {
    const { service, saved } = make(async () => {
      throw new Error('EACCES')
    })
    await expect(service.configure({ defaultCwd: 'C:\\x' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    })
    expect(saved).toEqual([])
  })

  it('las llamadas a la vez se aplican en orden y la última gana', async () => {
    const order: string[] = []
    const { service, bus } = make(
      async (p) => {
        // La primera tarda más: sin la cola, la segunda terminaría antes.
        await new Promise<void>((r) => setTimeout(r, p === 'C:\\a' ? 20 : 1))
        return true
      },
      async (c) => {
        order.push(String(c))
      },
    )
    const results = await Promise.all([
      service.configure({ defaultCwd: 'C:\\a' }),
      service.configure({ defaultCwd: 'C:\\b' }),
      service.configure({ defaultCwd: null }),
    ])
    expect(order).toEqual(['C:\\a', 'C:\\b', 'undefined'])
    expect(results.map((r) => r.defaultCwd)).toEqual(['C:\\a', 'C:\\b', 'C:\\Users\\ana'])
    expect(service.defaultCwd()).toBe('C:\\Users\\ana')
    expect(bus.events).toHaveLength(3)
  })

  it('un fallo en medio de la cola no bloquea las siguientes', async () => {
    const { service } = make(async (p) => p !== 'C:\\no')
    const bad = service.configure({ defaultCwd: 'C:\\no' }).catch((e: unknown) => e)
    const good = service.configure({ defaultCwd: 'C:\\si' })
    expect(await bad).toBeInstanceOf(DomainError)
    expect((await good).defaultCwd).toBe('C:\\si')
  })

  it('la vista y los eventos nunca llevan el valor de una credencial', async () => {
    const { service, bus } = make(async () => true)
    const secret = 'sk-ant-api03-SECRETO-1234567890'
    await service.configure({ credentials: { anthropicApiKey: secret } })
    expect(JSON.stringify(service.view())).not.toContain('SECRETO')
    expect(JSON.stringify(bus.events)).not.toContain('SECRETO')
  })
})
