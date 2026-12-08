import { LIMITS, UpdateProgress, UpdateStatus } from '@nexo/contracts'
import { FakeClock, FakeUpdatePort, RecordingEventBus, sha256Hex, sleep } from '@nexo/testkit'
import { describe, expect, it } from 'vitest'
import type { UpdateInstallRequest } from './ports/update.ts'
import { UPDATE_REPO as REPO, updateRelease as release } from './test-helpers.ts'
import { UpdateService } from './update-service.ts'

function rig(port = new FakeUpdatePort()) {
  const clock = new FakeClock(5_000)
  const bus = new RecordingEventBus()
  const service = new UpdateService({
    port,
    bus,
    clock,
    enabled: true,
    repo: REPO,
    currentVersion: '0.1.0',
    install: 'appimage',
  })
  return { clock, bus, port, service }
}

function serve(port: FakeUpdatePort, version = '1.0.0', payload = Uint8Array.of(1, 2, 3)) {
  const r = release(version)
  const asset = r.assets[0] as { name: string; browser_download_url: string; size: number }
  asset.size = payload.length
  port.publish(r)
  port.serve(asset.browser_download_url, payload)
  port.serveText(
    (r.assets[2] as { browser_download_url: string }).browser_download_url,
    `${sha256Hex(payload)}  ${asset.name}\n`,
  )
  return r
}

describe('UpdateService con entradas hostiles', () => {
  it('respuestas basura de la API nunca dejan un estado fuera del contrato', async () => {
    for (const raw of [42, 'x', [], { tag_name: 'v1.0.0' }, release('1.0.0', { draft: true })]) {
      const { port, service, bus } = rig()
      port.publish(raw)
      const s = await service.check(true)
      expect(UpdateStatus.safeParse(s).success).toBe(true)
      expect(s.available).toBe(false)
      expect(s.reason).toBeDefined()
      expect(bus.ofType('update.available')).toHaveLength(0)
    }
  })

  it('un puerto que lanza algo que no es UpdateError no filtra su mensaje', async () => {
    const { port, service } = rig()
    port.failWith = new Error('secreto: token=abc')
    const s = await service.check(true)
    expect(s.reason).not.toContain('secreto')
  })

  it('dos apply a la vez: uno descarga y el otro responde CONFLICT', async () => {
    const port = new FakeUpdatePort()
    port.chunkBytes = 1
    const { service } = rig(port)
    serve(
      port,
      '1.0.0',
      Uint8Array.from({ length: 200 }, (_, i) => i),
    )
    await service.check(true)
    const first = service.apply()
    await expect(service.apply()).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(first).resolves.toEqual({ ready: 'relaunch', version: '1.0.0' })
    expect(port.installed).toHaveLength(1)
  })

  it('check durante una aplicación no consulta ni cambia la fase', async () => {
    const port = new FakeUpdatePort()
    port.chunkBytes = 1
    const { service } = rig(port)
    serve(
      port,
      '1.0.0',
      Uint8Array.from({ length: 100 }, (_, i) => i),
    )
    await service.check(true)
    const pending = service.apply()
    await sleep(0)
    const calls = port.calls.latestRelease
    const s = await service.check(true)
    expect(port.calls.latestRelease).toBe(calls)
    expect(['downloading', 'verifying', 'installing']).toContain(s.phase)
    await pending
  })

  it('una release nueva publicada tras dejar otra lista no pisa el estado ready', async () => {
    const { port, service } = rig()
    serve(port, '1.0.0')
    await service.apply()
    serve(port, '2.0.0')
    const s = await service.check(true)
    expect(s).toMatchObject({ phase: 'ready', latest: '1.0.0' })
    expect(await service.apply()).toEqual({ ready: 'relaunch', version: '1.0.0' })
  })

  it('el progreso hostil del puerto se acota y nunca rompe el contrato', async () => {
    const hostile = new FakeUpdatePort()
    const { bus, service } = rig(hostile)
    serve(hostile, '1.0.0')
    const original = hostile.install.bind(hostile)
    hostile.install = async (request: UpdateInstallRequest) => {
      for (const receivedBytes of [Number.NaN, -5, 1e20, 10, 3]) {
        request.onProgress?.({ phase: 'downloading', receivedBytes, totalBytes: -1 })
      }
      return original(request)
    }
    await service.apply()
    for (const p of bus.ofType('update.progress')) {
      expect(UpdateProgress.safeParse(p).success, JSON.stringify(p)).toBe(true)
      expect(p.receivedBytes).toBeLessThanOrEqual(LIMITS.maxUpdateAssetBytes)
    }
  })

  it('una descarga colgada se aborta al vencer el plazo y al cerrar el servicio', async () => {
    const port = new FakeUpdatePort()
    const clock = new FakeClock(0)
    const service = new UpdateService({
      port,
      bus: new RecordingEventBus(),
      clock,
      enabled: true,
      repo: REPO,
      currentVersion: '0.1.0',
      install: 'appimage',
      config: { installTimeoutMs: 1000 },
    })
    serve(port, '1.0.0')
    await service.check(true)
    port.hang = true
    const pending = service.apply()
    await sleep(0)
    // El primer plazo es el de SHA256SUMS (también colgado): vence y la aplicación falla.
    clock.advance(30_000)
    await expect(pending).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' })
    const again = service.apply()
    await sleep(0)
    service.close()
    await expect(again).rejects.toBeDefined()
    expect(port.installed).toHaveLength(0)
  })

  it('un instalador más grande que el tope no se intenta', async () => {
    const { port, service } = rig()
    const r = serve(port, '1.0.0')
    ;(r.assets[0] as { size: number }).size = LIMITS.maxUpdateAssetBytes + 1
    port.publish(r)
    await expect(service.apply()).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' })
    expect(port.calls.install).toBe(0)
  })
})
