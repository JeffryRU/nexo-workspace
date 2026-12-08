import { UpdateStatus } from '@nexo/contracts'
import { FakeClock, FakeUpdatePort, RecordingEventBus, sha256Hex, sleep } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import { DomainError } from './errors.ts'
import { UpdateError } from './ports/update.ts'
import { UPDATE_REPO as REPO, updateRelease as release } from './test-helpers.ts'
import { UpdateService, type UpdateServiceDeps } from './update-service.ts'

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7) % 256)

/** Publica una release con su instalador y su SHA256SUMS en el falso. */
function serveRelease(
  port: FakeUpdatePort,
  version: string,
  options: { install?: 'appimage' | 'nsis'; payload?: Uint8Array; sums?: string } = {},
) {
  const payload = options.payload ?? bytes(5000)
  const r = release(version)
  const asset = r.assets.find((a) =>
    a.name.endsWith(options.install === 'nsis' ? '-setup.exe' : '.AppImage'),
  ) as { name: string; browser_download_url: string; size: number }
  asset.size = payload.length
  port.publish(r)
  port.serve(asset.browser_download_url, payload)
  const sumsUrl = (
    r.assets.find((a) => a.name === 'SHA256SUMS') as { browser_download_url: string }
  ).browser_download_url
  port.serveText(sumsUrl, options.sums ?? `${sha256Hex(payload)}  ${asset.name}\n`)
  return { payload, asset, sumsUrl }
}

function rig(over: Partial<UpdateServiceDeps> = {}) {
  const clock = new FakeClock(1_000_000)
  const bus = new RecordingEventBus()
  const port = new FakeUpdatePort()
  port.chunkBytes = 1000
  const service = new UpdateService({
    port,
    bus,
    clock,
    enabled: true,
    repo: REPO,
    currentVersion: '0.1.0',
    install: 'appimage',
    ...over,
  })
  return { clock, bus, port, service }
}

describe('UpdateService.check', () => {
  it('encuentra una versión nueva, la anuncia una vez y el estado cumple el contrato', async () => {
    const { port, bus, service } = rig()
    serveRelease(port, '1.2.0')
    const s = await service.check(true)
    expect(UpdateStatus.parse(s)).toMatchObject({
      enabled: true,
      current: '0.1.0',
      latest: '1.2.0',
      available: true,
      install: 'appimage',
      apply: 'replace',
      phase: 'idle',
      notes: 'Notas de la versión',
      checkedAt: 1_000_000,
    })
    await service.check(true)
    expect(bus.ofType('update.available')).toHaveLength(1)
  })

  it('no anuncia una versión igual o menor', async () => {
    const { port, bus, service } = rig({ currentVersion: '2.0.0' })
    serveRelease(port, '1.2.0')
    expect((await service.check(true)).available).toBe(false)
    expect(bus.ofType('update.available')).toHaveLength(0)
  })

  it('sin releases publicadas no hay nada disponible ni error', async () => {
    const { port, service } = rig()
    port.publish(null)
    const s = await service.check(true)
    expect(s).toMatchObject({ available: false, phase: 'idle' })
    expect(s.reason).toBeUndefined()
  })

  it('usa la caché sin refresh y consulta de nuevo con refresh', async () => {
    const { port, service, clock } = rig()
    serveRelease(port, '1.2.0')
    await service.check()
    await service.check()
    expect(port.calls.latestRelease).toBe(1)
    await service.check(true)
    expect(port.calls.latestRelease).toBe(2)
    clock.advance(11 * 60 * 1000)
    await service.check()
    expect(port.calls.latestRelease).toBe(3)
  })

  it('desactivado no consulta nada', async () => {
    const { port, service } = rig({ enabled: false })
    service.start()
    const s = await service.check(true)
    expect(s.enabled).toBe(false)
    expect(port.calls.latestRelease).toBe(0)
    await expect(service.apply()).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('un fallo de red sale en reason sin romper la respuesta', async () => {
    const { port, service } = rig()
    port.failWith = new UpdateError('UNAVAILABLE', 'HTTP 503')
    const s = await service.check(true)
    expect(s.reason).toBe('no se pudo consultar GitHub: HTTP 503')
    expect(s.phase).toBe('idle')
  })

  it('comprueba al arrancar con retraso y luego cada intervalo', async () => {
    const { port, service, clock } = rig({ config: { initialDelayMs: 1000, intervalMs: 5000 } })
    serveRelease(port, '1.2.0')
    service.start()
    expect(port.calls.latestRelease).toBe(0)
    clock.advance(1000)
    await Promise.resolve()
    expect(port.calls.latestRelease).toBe(1)
    await sleep(0)
    clock.advance(5000)
    await sleep(0)
    expect(port.calls.latestRelease).toBe(2)
    service.close()
    clock.advance(50_000)
    expect(port.calls.latestRelease).toBe(2)
  })

  it('un GitHub colgado agota el plazo', async () => {
    const { port, service, clock } = rig({ config: { checkTimeoutMs: 100 } })
    port.hang = true
    const pending = service.check(true)
    clock.advance(100)
    const s = await pending
    expect(s.reason).toContain('tiempo agotado')
  })
})

describe('UpdateService.apply', () => {
  it('AppImage: descarga, verifica, coloca y queda lista para relanzar', async () => {
    const { port, bus, service } = rig()
    const { payload } = serveRelease(port, '1.2.0')
    await service.check(true)
    const r = await service.apply()
    expect(r).toEqual({ ready: 'relaunch', version: '1.2.0' })
    expect(port.installed).toHaveLength(1)
    expect(port.installed[0]?.mode).toBe('replace')
    expect(sha256Hex(port.installed[0]?.bytes as Uint8Array)).toBe(sha256Hex(payload))
    expect(service.status()).toMatchObject({ phase: 'ready', ready: 'relaunch' })
    const phases = bus.ofType('update.progress').map((p) => p.phase)
    expect(phases[0]).toBe('downloading')
    expect(phases).toContain('verifying')
    expect(phases).toContain('installing')
    expect(phases.at(-1)).toBe('ready')
    // Una segunda llamada no vuelve a descargar.
    expect(await service.apply()).toEqual({ ready: 'relaunch', version: '1.2.0' })
    expect(port.installed).toHaveLength(1)
  })

  it('NSIS: deja el instalador listo para ejecutarlo', async () => {
    const { port, service } = rig({ install: 'nsis' })
    serveRelease(port, '1.2.0', { install: 'nsis' })
    expect(await service.apply()).toEqual({ ready: 'run-installer', version: '1.2.0' })
    expect(port.installed[0]?.mode).toBe('installer')
    expect(port.installed[0]?.fileName).toBe('nexo-workspace_1.2.0_windows_x64-setup.exe')
  })

  it('.deb, MSI o desarrollo no se aplican solas', async () => {
    for (const install of ['deb', 'msi', 'dev', 'unknown'] as const) {
      const { port, service } = rig({ install })
      serveRelease(port, '1.2.0')
      const s = await service.check(true)
      expect(s).toMatchObject({ apply: 'manual', available: true })
      expect(s.releaseUrl).toContain('/releases/tag/v1.2.0')
      await expect(service.apply()).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(port.calls.install).toBe(0)
    }
  })

  it('sin versión nueva responde CONFLICT', async () => {
    const { port, service } = rig({ currentVersion: '1.2.0' })
    serveRelease(port, '1.2.0')
    await expect(service.apply()).rejects.toBeInstanceOf(DomainError)
    expect(port.calls.install).toBe(0)
  })

  it('sin SHA256SUMS en la release no instala', async () => {
    const { port, service } = rig()
    serveRelease(port, '1.2.0')
    const r = release('1.2.0')
    r.assets = r.assets.filter((a) => a.name !== 'SHA256SUMS')
    port.publish(r)
    await expect(service.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(port.calls.install).toBe(0)
    expect(service.status()).toMatchObject({ phase: 'error' })
  })

  it('si SHA256SUMS no incluye el instalador o la suma no coincide, no instala', async () => {
    const a = rig()
    serveRelease(a.port, '1.2.0', { sums: `${'0'.repeat(64)}  otro.AppImage\n` })
    await expect(a.service.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(a.port.calls.install).toBe(0)

    const b = rig()
    serveRelease(b.port, '1.2.0', {
      sums: `${'0'.repeat(64)}  nexo-workspace_1.2.0_linux_x64.AppImage\n`,
    })
    await expect(b.service.apply()).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(b.port.installed).toHaveLength(0)
    expect(b.service.status().reason).toContain('SHA-256')
  })

  it('tras un fallo se puede reintentar', async () => {
    const { port, service } = rig()
    serveRelease(port, '1.2.0')
    await service.check(true)
    port.failWith = new UpdateError('UNAVAILABLE', 'sin red')
    await expect(service.apply()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' })
    port.failWith = undefined
    expect(await service.apply()).toEqual({ ready: 'relaunch', version: '1.2.0' })
  })
})
