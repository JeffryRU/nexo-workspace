import {
  type AbortSignalLike,
  UpdateError,
  type UpdateInstallProgress,
  type UpdateInstallRequest,
  type UpdatePort,
} from '@nexo/core'
import { afterEach, describe, expect, it } from 'vitest'
import { encodeUtf8 } from '../bytes.ts'
import { sha256Hex } from '../sha256.ts'

/** Lo que la suite necesita para ejercitar un `UpdatePort` (el falso o el adaptador real con su `fetch` de prueba). */
export type UpdateRig = {
  port: UpdatePort
  /** Lo que responde la API (`null`: el repositorio no tiene releases publicadas). */
  publish(release: unknown): Promise<void> | void
  serve(url: string, bytes: Uint8Array): Promise<void> | void
  /** Lo que quedó colocado tras `install` con este modo, o `undefined` si nada. */
  installed(mode: UpdateInstallRequest['mode'], fileName: string): Promise<Uint8Array | undefined>
  dispose?(): Promise<void> | void
}

const REPO = 'JeffryRU/nexo-workspace'
const BASE = `https://github.com/${REPO}/releases/download/v9.9.9`
const NAME = 'nexo-workspace_9.9.9_linux_x64.AppImage'
const SETUP = 'nexo-workspace_9.9.9_windows_x64-setup.exe'

class Aborted implements AbortSignalLike {
  readonly aborted = true
  addEventListener(): void {}
  removeEventListener(): void {}
}

function payload(size: number): Uint8Array {
  const bytes = new Uint8Array(size)
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) % 251
  return bytes
}

async function rejection(promise: Promise<unknown>): Promise<UpdateError> {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(UpdateError)
    return error as UpdateError
  }
  throw new Error('se esperaba un rechazo')
}

/**
 * Suite de conformidad de `UpdatePort`: la ejecutan el falso (testkit) y el adaptador del daemon. Comprueba la
 * respuesta de la API, la cancelación, los topes, la política de URLs y que solo se instala con la suma correcta.
 */
export function runUpdateConformance(
  name: string,
  create: () => Promise<UpdateRig> | UpdateRig,
): void {
  describe(`UpdatePort conformance: ${name}`, () => {
    let rig: UpdateRig | undefined
    const make = async (): Promise<UpdateRig> => {
      rig = await create()
      return rig
    }
    afterEach(async () => {
      await rig?.dispose?.()
      rig = undefined
    })

    const request = (
      bytes: Uint8Array,
      extra: Partial<UpdateInstallRequest> = {},
    ): UpdateInstallRequest => ({
      url: `${BASE}/${NAME}`,
      fileName: NAME,
      sha256: sha256Hex(bytes),
      expectedBytes: bytes.length,
      maxBytes: 64 * 1024 * 1024,
      mode: 'replace',
      ...extra,
    })

    it('devuelve el JSON de la release tal cual y null si no hay ninguna', async () => {
      const r = await make()
      const release = { tag_name: 'v9.9.9', extra: { a: [1, 2] } }
      await r.publish(release)
      expect(await r.port.latestRelease({ repo: REPO })).toEqual(release)
      await r.publish(null)
      expect(await r.port.latestRelease({ repo: REPO })).toBeNull()
    })

    it('con la señal abortada rechaza con ABORTED', async () => {
      const r = await make()
      const signal = new Aborted()
      await r.publish({ tag_name: 'v1.0.0' })
      expect((await rejection(r.port.latestRelease({ repo: REPO, signal }))).code).toBe('ABORTED')
      const bytes = payload(10)
      await r.serve(`${BASE}/SHA256SUMS`, bytes)
      expect(
        (await rejection(r.port.fetchText({ url: `${BASE}/SHA256SUMS`, maxBytes: 100, signal })))
          .code,
      ).toBe('ABORTED')
      await r.serve(`${BASE}/${NAME}`, bytes)
      expect((await rejection(r.port.install({ ...request(bytes), signal }))).code).toBe('ABORTED')
      expect(await r.installed('replace', NAME)).toBeUndefined()
    })

    it('fetchText devuelve el texto y respeta el tope', async () => {
      const r = await make()
      const url = `${BASE}/SHA256SUMS`
      await r.serve(url, encodeUtf8('hola ñ\n'))
      expect(await r.port.fetchText({ url, maxBytes: 100 })).toBe('hola ñ\n')
      expect((await rejection(r.port.fetchText({ url, maxBytes: 3 }))).code).toBe('TOO_LARGE')
    })

    it('rechaza URLs sin HTTPS o fuera de GitHub', async () => {
      const r = await make()
      for (const url of [
        'http://github.com/a/b/releases/download/v1/x',
        'https://evil.example/a/b/releases/download/v1/x',
        'https://github.com.evil.example/x',
        'https://user:pw@github.com/x',
        'file:///etc/passwd',
      ]) {
        expect((await rejection(r.port.fetchText({ url, maxBytes: 100 }))).code, url).toBe(
          'FORBIDDEN_URL',
        )
        const bytes = payload(4)
        expect((await rejection(r.port.install({ ...request(bytes), url }))).code, url).toBe(
          'FORBIDDEN_URL',
        )
      }
      expect(await r.installed('replace', NAME)).toBeUndefined()
    })

    for (const mode of ['replace', 'installer'] as const) {
      it(`instala (${mode}) solo con la suma correcta y el progreso no retrocede`, async () => {
        const r = await make()
        const bytes = payload(300_000)
        const file = mode === 'replace' ? NAME : SETUP
        await r.serve(`${BASE}/${file}`, bytes)
        const seen: UpdateInstallProgress[] = []
        await r.port.install({
          ...request(bytes, { mode, fileName: file, url: `${BASE}/${file}` }),
          onProgress: (p) => seen.push(p),
        })
        const got = await r.installed(mode, file)
        expect(got).toBeDefined()
        expect(sha256Hex(got as Uint8Array)).toBe(sha256Hex(bytes))
        const downloads = seen.filter((p) => p.phase === 'downloading')
        expect(downloads.length).toBeGreaterThan(0)
        for (let i = 1; i < downloads.length; i++) {
          expect(downloads[i]?.receivedBytes).toBeGreaterThanOrEqual(
            downloads[i - 1]?.receivedBytes ?? 0,
          )
        }
        expect(downloads.at(-1)?.receivedBytes).toBe(bytes.length)
      })
    }

    it('una suma distinta no instala nada (INTEGRITY)', async () => {
      const r = await make()
      const bytes = payload(5000)
      await r.serve(`${BASE}/${NAME}`, bytes)
      const wrong = sha256Hex(payload(5001))
      expect((await rejection(r.port.install(request(bytes, { sha256: wrong })))).code).toBe(
        'INTEGRITY',
      )
      expect(await r.installed('replace', NAME)).toBeUndefined()
    })

    it('más grande que el tope o distinta del tamaño declarado no instala nada', async () => {
      const r = await make()
      const bytes = payload(5000)
      await r.serve(`${BASE}/${NAME}`, bytes)
      expect((await rejection(r.port.install(request(bytes, { maxBytes: 4000 })))).code).toBe(
        'TOO_LARGE',
      )
      expect(
        ['INTEGRITY', 'TOO_LARGE'].includes(
          (await rejection(r.port.install(request(bytes, { expectedBytes: 4999 })))).code,
        ),
      ).toBe(true)
      expect(await r.installed('replace', NAME)).toBeUndefined()
    })
  })
}
