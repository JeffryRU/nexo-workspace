import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDaemonSupervisor,
  createDebouncer,
  findFreePort,
  generateDevToken,
  isWatchedFile,
  watchRoots,
  // @ts-expect-error módulo .mjs sin tipos; tools/ no entra en ningún tsconfig
} from '../dev/daemon-watch.mjs'

const TOKEN = 'a'.repeat(43)

/** Hijo falso: `kill` lo marca y, si `exitOnKill`, emite `exit` en el siguiente tick. */
class FakeChild extends EventEmitter {
  killed: string[] = []
  exitOnKill = true
  stopping?: boolean
  kill(signal: string): boolean {
    this.killed.push(signal)
    if (this.exitOnKill || signal === 'SIGKILL')
      queueMicrotask(() => this.emit('exit', null, signal))
    return true
  }
}

function supervisor(overrides: Record<string, unknown> = {}) {
  const spawned: { child: FakeChild; env: Record<string, string> }[] = []
  const crashes: unknown[] = []
  const logs: string[] = []
  const sup = createDaemonSupervisor({
    port: 4999,
    token: TOKEN,
    spawnDaemon: (env: Record<string, string>) => {
      const child = new FakeChild()
      spawned.push({ child, env })
      return child
    },
    onCrash: (info: unknown) => crashes.push(info),
    log: (m: string) => logs.push(m),
    ...overrides,
  })
  return { sup, spawned, crashes, logs }
}

describe('isWatchedFile', () => {
  it.each([
    'apps/daemon/src/main.ts',
    'apps/daemon/src/adapters/logger.ts',
    'packages/core/src/agent-service.ts',
    'packages/contracts/src/methods.ts',
    'packages/adapters/provider-claude/src/provider.ts',
    'packages/jsonrpc/src/index.mjs',
    'packages/core/src/data/table.json',
    'apps\\daemon\\src\\daemon.ts',
    'packages\\adapters\\pty-host\\src\\host.ts',
  ])('vigila %s', (path) => expect(isWatchedFile(path)).toBe(true))

  it.each([
    'apps/daemon/src/daemon.integration.test.ts',
    'packages/core/src/layout.property.test.ts',
    'packages/core/src/layout.adversarial.test.ts',
    'apps/daemon/src/test-helpers.ts',
    'apps/daemon/package.json',
    'apps/web/src/App.tsx',
    'apps/cli/src/main.ts',
    'packages/core/test/foo.ts',
    'packages/core/README.md',
    'packages/core/src/.main.ts.swp',
    'packages/core/src/main.ts~',
    'packages/core/node_modules/zod/index.js',
    'packages/adapters/src/x.ts',
    'packages/adapters/provider-claude/test/x.ts',
    'packages/core/src',
    'apps/daemon/src',
    'tools/dev-web.mjs',
  ])('ignora %s', (path) => expect(isWatchedFile(path)).toBe(false))
})

describe('watchRoots', () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
  })

  it('lista apps/daemon/src y el src de paquetes y adaptadores que existen', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nexo-watch-'))
    dirs.push(root)
    for (const d of [
      'apps/daemon/src',
      'packages/core/src',
      'packages/client/src',
      'packages/sin-src',
      'packages/adapters/pty-node/src',
      'packages/adapters/vacio',
      'packages/.oculto/src',
      'packages/node_modules/x/src',
    ]) {
      await mkdir(join(root, d), { recursive: true })
    }
    const found = (watchRoots(root) as string[]).map((d) =>
      d.slice(root.length + 1).replaceAll('\\', '/'),
    )
    expect(found.sort()).toEqual(
      [
        'apps/daemon/src',
        'packages/adapters/pty-node/src',
        'packages/client/src',
        'packages/core/src',
      ].sort(),
    )
  })

  it('sin packages/ ni apps/daemon/src devuelve una lista vacía', async () => {
    const root = await mkdtemp(join(tmpdir(), 'nexo-watch-'))
    dirs.push(root)
    expect(watchRoots(root)).toEqual([])
  })
})

describe('createDebouncer', () => {
  afterEach(() => vi.useRealTimers())

  it('agrupa una ráfaga en una sola llamada con los motivos sin repetir', () => {
    vi.useFakeTimers()
    const calls: string[][] = []
    const d = createDebouncer((r: string[]) => calls.push(r), 100)
    d.push('a.ts')
    vi.advanceTimersByTime(50)
    d.push('b.ts')
    d.push('a.ts')
    vi.advanceTimersByTime(99)
    expect(calls).toEqual([])
    expect(d.pending).toBe(true)
    vi.advanceTimersByTime(1)
    expect(calls).toEqual([['a.ts', 'b.ts']])
    expect(d.pending).toBe(false)
    d.push('c.ts')
    vi.advanceTimersByTime(100)
    expect(calls).toEqual([['a.ts', 'b.ts'], ['c.ts']])
  })

  it('cancel descarta lo pendiente', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    const d = createDebouncer(fn, 100)
    d.push('a.ts')
    d.cancel()
    vi.advanceTimersByTime(1000)
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('createDaemonSupervisor', () => {
  it('arranca con NEXO_DEV=1 y el puerto y el token fijos', () => {
    const { sup, spawned } = supervisor()
    sup.start()
    sup.start() // idempotente con un hijo vivo
    expect(spawned).toHaveLength(1)
    expect(spawned[0]?.env).toEqual({ NEXO_PORT: '4999', NEXO_DEV_TOKEN: TOKEN, NEXO_DEV: '1' })
  })

  it('reiniciar detiene el viejo y lanza otro con el MISMO puerto y token, sin contarlo como caída', async () => {
    const { sup, spawned, crashes } = supervisor()
    sup.start()
    await sup.restart(['packages/core/src/x.ts'])
    expect(spawned).toHaveLength(2)
    expect(spawned[0]?.child.killed).toEqual(['SIGTERM'])
    expect(spawned[1]?.env).toEqual(spawned[0]?.env)
    expect(sup.child).toBe(spawned[1]?.child)
    expect(crashes).toEqual([])
  })

  it('una caída al arrancar (error de sintaxis) se avisa y el siguiente cambio vuelve a lanzarlo', async () => {
    const { sup, spawned, crashes } = supervisor()
    sup.start()
    spawned[0]?.child.emit('exit', 1, null)
    expect(crashes).toEqual([{ code: 1, signal: null }])
    expect(sup.child).toBeUndefined()
    await sup.restart(['apps/daemon/src/main.ts'])
    expect(spawned).toHaveLength(2)
    expect(sup.child).toBe(spawned[1]?.child)
  })

  it('un hijo que no termina con SIGTERM se mata con SIGKILL tras el plazo', async () => {
    const { sup, spawned, logs } = supervisor({ stopTimeoutMs: 20 })
    sup.start()
    const first = spawned[0]?.child as FakeChild
    first.exitOnKill = false
    await sup.restart([])
    expect(first.killed).toEqual(['SIGTERM', 'SIGKILL'])
    expect(logs.some((l) => l.includes('se fuerza'))).toBe(true)
    expect(spawned).toHaveLength(2)
  })

  it('close detiene el daemon y ya no reinicia', async () => {
    const { sup, spawned, crashes } = supervisor()
    sup.start()
    await sup.close()
    expect(spawned[0]?.child.killed).toEqual(['SIGTERM'])
    await sup.restart(['x'])
    expect(spawned).toHaveLength(1)
    expect(crashes).toEqual([])
    expect(() => sup.start()).toThrow(/cerrado/)
  })

  it('un error al lanzar (spawn) se avisa como caída', () => {
    const { sup, spawned, crashes } = supervisor()
    sup.start()
    const error = new Error('ENOENT')
    spawned[0]?.child.emit('error', error)
    expect(crashes).toEqual([{ code: null, signal: null, error }])
  })

  it('el log del reinicio nombra como mucho tres archivos', async () => {
    const { sup, logs } = supervisor()
    sup.start()
    await sup.restart(['a', 'b', 'c', 'd', 'e'])
    expect(logs).toContain('reiniciando el daemon (a, b, c y 2 más)…')
  })
})

describe('utilidades', () => {
  it('generateDevToken cumple el patrón de NEXO_DEV_TOKEN y no se repite', () => {
    const a = generateDevToken()
    expect(a).toMatch(/^[A-Za-z0-9_-]{32,512}$/)
    expect(generateDevToken()).not.toBe(a)
  })

  it('findFreePort da un puerto válido', async () => {
    const port = await findFreePort()
    expect(Number.isInteger(port)).toBe(true)
    expect(port).toBeGreaterThan(0)
  })

  it('el supervisor rechaza puertos y tokens inválidos', () => {
    const spawnDaemon = () => new FakeChild()
    for (const port of [0, -1, 65536, 1.5, Number.NaN]) {
      expect(() => createDaemonSupervisor({ port, token: TOKEN, spawnDaemon })).toThrow(/puerto/)
    }
    for (const token of ['', 'corto', 'a'.repeat(31), `${'a'.repeat(40)} `, undefined]) {
      expect(() => createDaemonSupervisor({ port: 4000, token, spawnDaemon })).toThrow(/token/)
    }
  })
})
