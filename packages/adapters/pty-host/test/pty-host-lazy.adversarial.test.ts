import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PtySpawnError } from '@nexo/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PtyHostPort } from '../src/pty-host-port.ts'
import { collect, NODE, nodeArgs, waitFor } from './helpers.ts'

// El host es perezoso: no existe hasta la primera terminal. Estas pruebas fijan las carreras de ese arranque.
const fixture = (name: string): string =>
  fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

const ports: PtyHostPort[] = []
let dir: string
let log: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nexo-lazy-'))
  log = join(dir, 'launches')
  writeFileSync(log, '')
  process.env.NEXO_TEST_LAUNCH_LOG = log
})
afterEach(() => {
  for (const p of ports.splice(0)) p.dispose()
  delete process.env.NEXO_TEST_LAUNCH_LOG
  delete process.env.NEXO_TEST_READY_DELAY_MS
  rmSync(dir, { recursive: true, force: true })
})

const launches = (): string[] => readFileSync(log, 'utf8').split('\n').filter(Boolean)
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
function newPort(options: ConstructorParameters<typeof PtyHostPort>[0] = {}): PtyHostPort {
  const port = new PtyHostPort(options)
  ports.push(port)
  return port
}
const spawnLive = (port: PtyHostPort) =>
  port.spawn({ cmd: NODE, args: nodeArgs("console.log('ok')"), cols: 80, rows: 24 })

describe('pty host perezoso', () => {
  it('construir el puerto no lanza ningún proceso', async () => {
    const port = newPort({ entry: fixture('count-launch-host.mjs') })
    await new Promise((r) => setTimeout(r, 100))
    expect(port.hostRunning).toBe(false)
    expect(port.hostPid).toBeUndefined()
    expect(launches()).toHaveLength(0)
  })

  it('un spawn con datos inválidos no lanza el host', async () => {
    const port = newPort({ entry: fixture('count-launch-host.mjs') })
    const errors = await Promise.all([
      port.spawn({ cmd: '', args: [], cols: 80, rows: 24 }).catch((e: unknown) => e),
      port.spawn({ cmd: NODE, args: [], cols: 0, rows: 24 }).catch((e: unknown) => e),
      port
        .spawn({ cmd: NODE, args: [], cwd: join(dir, 'no-existe'), cols: 80, rows: 24 })
        .catch((e: unknown) => e),
    ])
    for (const e of errors) expect(e).toBeInstanceOf(PtySpawnError)
    expect(launches()).toHaveLength(0)
  })

  it('terminales pedidas a la vez, también mientras el host arranca, comparten un solo host', async () => {
    process.env.NEXO_TEST_READY_DELAY_MS = '300'
    const port = newPort({ entry: fixture('count-launch-host.mjs'), spawnReplyTimeoutMs: 200 })
    // Ninguna llega a resolverse (el host de prueba no atiende `spawn`): solo importa cuántos hosts se lanzan.
    const first = port.spawn({ cmd: NODE, args: [], cols: 80, rows: 24 }).catch((e: unknown) => e)
    await waitFor(() => launches().length === 1)
    const second = port.spawn({ cmd: NODE, args: [], cols: 80, rows: 24 }).catch((e: unknown) => e)
    const third = port.spawn({ cmd: NODE, args: [], cols: 80, rows: 24 }).catch((e: unknown) => e)
    const results = await Promise.all([first, second, third])
    expect(launches()).toHaveLength(1)
    for (const r of results) expect((r as PtySpawnError).message).toMatch(/no respondió/)
  })

  it('con el host real, varias terminales a la vez funcionan sobre un único host', async () => {
    const port = newPort()
    const procs = await Promise.all(Array.from({ length: 4 }, () => spawnLive(port)))
    const pid = port.hostPid
    expect(pid).toBeDefined()
    const outputs = procs.map(collect)
    await Promise.all(outputs.map((c) => c.exit))
    for (const c of outputs) expect(c.output()).toContain('ok')
    expect(port.hostPid).toBe(pid)
    expect(port.consecutiveHostFailures).toBe(0)
  }, 60000)

  it('cerrar mientras el host arranca rechaza la terminal pedida y no deja el proceso huérfano', async () => {
    process.env.NEXO_TEST_READY_DELAY_MS = '400'
    const port = newPort({ entry: fixture('count-launch-host.mjs') })
    const pending = port.spawn({ cmd: NODE, args: [], cols: 80, rows: 24 }).catch((e: unknown) => e)
    await waitFor(() => launches().length === 1)
    const hostPid = Number(launches()[0])
    port.dispose()
    const error = (await pending) as PtySpawnError
    expect(error).toBeInstanceOf(PtySpawnError)
    expect(error.code).toBe('SPAWN_FAILED')
    await waitFor(() => !alive(hostPid), 10000)
    // Ya cerrado: pedir otra terminal falla de inmediato y no lanza otro host.
    const late = (await port
      .spawn({ cmd: NODE, args: [], cols: 80, rows: 24 })
      .catch((e: unknown) => e)) as PtySpawnError
    expect(late).toBeInstanceOf(PtySpawnError)
    expect(launches()).toHaveLength(1)
  })

  it('cerrar sin haber lanzado nunca el host es inocuo e idempotente', () => {
    const port = newPort({ entry: fixture('count-launch-host.mjs') })
    expect(() => {
      port.dispose()
      port.dispose()
    }).not.toThrow()
    expect(launches()).toHaveLength(0)
  })

  it('cerrar durante la espera de reintento no lanza un host nuevo', async () => {
    appendFileSync(log, '')
    const port = newPort({
      entry: fixture('die-before-ready.mjs'),
      backoffBaseMs: 400,
    })
    // El primer intento cae al arrancar; el segundo espera el backoff y se cancela al cerrar.
    await port.spawn({ cmd: NODE, args: [], cols: 80, rows: 24 }).catch(() => undefined)
    const second = port.spawn({ cmd: NODE, args: [], cols: 80, rows: 24 }).catch((e: unknown) => e)
    await new Promise((r) => setTimeout(r, 50))
    port.dispose()
    const error = (await second) as PtySpawnError
    expect(error).toBeInstanceOf(PtySpawnError)
    expect(error.message).toMatch(/detenido/)
  })
})
