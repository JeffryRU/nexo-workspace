import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createDaemonSupervisor,
  findFreePort,
  isWatchedFile,
  runDevDaemon,
  watchSources,
  // @ts-expect-error módulo .mjs sin tipos; tools/ no entra en ningún tsconfig
} from '../dev/daemon-watch.mjs'

const TOKEN = 'b'.repeat(43)
const dirs: string[] = []
const closers: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const c of closers.splice(0)) await c()
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

async function tmp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'nexo watch ñ '))
  dirs.push(dir)
  return dir
}

async function waitFor<T>(
  fn: () => Promise<T | undefined> | T | undefined,
  ms = 10_000,
): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await fn()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error('tiempo agotado')
    await new Promise((r) => setTimeout(r, 25))
  }
}

class SlowChild extends EventEmitter {
  killed: string[] = []
  stopping?: boolean
  release?: () => void
  kill(signal: string): boolean {
    this.killed.push(signal)
    // Tarda en terminar: los cambios que lleguen mientras tanto deben agruparse.
    this.release = () => this.emit('exit', null, signal)
    return true
  }
}

describe('isWatchedFile: rutas hostiles', () => {
  it('nunca vigila rutas con .., node_modules, NUL, ocultos o pruebas, ni fuera de apps/daemon y packages', () => {
    const segment = fc.oneof(
      fc.constantFrom('apps', 'daemon', 'src', 'packages', 'core', 'adapters', 'x.ts', 'y.test.ts'),
      fc.constantFrom('..', '.', '', 'node_modules', '.git', 'a\u0000b', '~', 'ñ', ' '),
      fc.string({ maxLength: 8 }),
    )
    fc.assert(
      fc.property(
        fc.array(segment, { minLength: 1, maxLength: 8 }),
        fc.boolean(),
        (parts, back) => {
          const path = parts.join(back ? '\\' : '/')
          if (!isWatchedFile(path)) return
          const norm = path.replaceAll('\\', '/').split('/')
          expect(norm).not.toContain('..')
          expect(norm).not.toContain('node_modules')
          expect(path).not.toContain('\u0000')
          expect(norm.some((p) => p.startsWith('.'))).toBe(false)
          expect(norm.at(-1)).not.toMatch(/\.test\./)
          expect(path.replaceAll('\\', '/')).toMatch(/^(apps\/daemon\/src\/|packages\/)/)
        },
      ),
    )
  })

  it.each([
    [''],
    ['a'.repeat(5000)],
    ['apps/daemon/src/../../../etc/passwd.ts'],
    ['apps//daemon/src/x.ts'],
    ['/apps/daemon/src/x.ts'],
    ['packages/core/src/x.ts\u0000.ts'],
    ['packages/core/src/.hidden/x.ts'],
    ['packages/core/src/x'],
    ['packages/core/src/.ts'],
  ])('rechaza %j', (path) => expect(isWatchedFile(path)).toBe(false))

  it('rechaza lo que no es texto', () => {
    for (const value of [undefined, null, 42, {}, [], Symbol('x')]) {
      expect(isWatchedFile(value)).toBe(false)
    }
  })
})

describe('supervisor: carreras', () => {
  it('una ráfaga de reinicios durante una parada lenta se agrupa en uno solo', async () => {
    const spawned: SlowChild[] = []
    const sup = createDaemonSupervisor({
      port: 5000,
      token: TOKEN,
      spawnDaemon: () => {
        const c = new SlowChild()
        spawned.push(c)
        return c
      },
    })
    sup.start()
    const killedChild = (i: number) =>
      waitFor(() => ((spawned[i]?.killed.length ?? 0) > 0 ? spawned[i] : undefined))
    const first = sup.restart(['a'])
    await killedChild(0)
    // Mientras el primero espera a que el hijo termine, llegan 50 cambios más.
    const burst = Array.from({ length: 50 }, (_, i) => sup.restart([`f${i}`]))
    spawned[0]?.release?.()
    await first
    expect(spawned).toHaveLength(2)
    ;(await killedChild(1)).release?.()
    await Promise.all(burst)
    // Uno por el primer reinicio y uno solo por toda la ráfaga.
    expect(spawned).toHaveLength(3)
    const closing = sup.close()
    ;(await killedChild(2)).release?.()
    await closing
    expect(spawned).toHaveLength(3)
  })

  it('un lanzamiento que lanza una excepción no rompe los reinicios siguientes', async () => {
    let calls = 0
    const logs: string[] = []
    const sup = createDaemonSupervisor({
      port: 5000,
      token: TOKEN,
      log: (m: string) => logs.push(m),
      spawnDaemon: () => {
        calls++
        if (calls === 2) throw new Error('spawn roto')
        const c = new EventEmitter() as EventEmitter & { kill(): boolean }
        c.kill = () => {
          queueMicrotask(() => c.emit('exit', 0, null))
          return true
        }
        return c
      },
    })
    sup.start()
    await sup.restart(['x'])
    expect(logs.some((l) => l.includes('spawn roto'))).toBe(true)
    await sup.restart(['y'])
    expect(calls).toBe(3)
    expect(sup.child).toBeDefined()
    await sup.close()
  })
})

describe('watchSources: sistema de archivos real', () => {
  it('avisa de cambios relevantes, ignora pruebas y sobrevive a que se borre lo vigilado', async () => {
    const root = await tmp()
    const src = join(root, 'packages', 'core', 'src')
    await mkdir(src, { recursive: true })
    const seen: string[] = []
    const logs: string[] = []
    const close = watchSources({
      root,
      dirs: [src, join(root, 'no-existe')],
      onChange: (rel: string) => seen.push(rel.replaceAll('\\', '/')),
      log: (m: string) => logs.push(m),
    })
    closers.push(close)
    expect(logs.some((l) => l.includes('no-existe'))).toBe(true)
    await new Promise((r) => setTimeout(r, 100))
    await writeFile(join(src, 'a.test.ts'), 'x')
    await writeFile(join(src, 'a.ts'), 'x')
    await waitFor(() => (seen.includes('packages/core/src/a.ts') ? true : undefined))
    expect(seen).not.toContain('packages/core/src/a.test.ts')
    await unlink(join(src, 'a.ts'))
    await rm(src, { recursive: true, force: true })
    await new Promise((r) => setTimeout(r, 100))
    close()
  })

  it('un vigilante que falla al crearse se registra y no tumba nada', () => {
    const logs: string[] = []
    const close = watchSources({
      root: '/r',
      dirs: ['/r/a', '/r/b'],
      onChange: () => {},
      log: (m: string) => logs.push(m),
      watch: () => {
        throw new Error('EMFILE')
      },
    })
    expect(logs).toHaveLength(2)
    close()
  })

  it('un evento sin nombre de archivo reinicia por si acaso', () => {
    const seen: string[] = []
    let emit: ((event: string, name: string | null) => void) | undefined
    const close = watchSources({
      root: '/r',
      dirs: ['/r/packages/core/src'],
      onChange: (rel: string) => seen.push(rel.replaceAll('\\', '/')),
      watch: (_dir: string, _opts: unknown, cb: (e: string, n: string | null) => void) => {
        emit = cb
        return Object.assign(new EventEmitter(), { close() {} })
      },
    })
    emit?.('rename', null)
    emit?.('change', 'node_modules/x.js')
    expect(seen).toEqual(['packages/core/src'])
    close()
  })
})

// Daemon falso: escucha en NEXO_PORT y responde con el pid y el token que recibió.
const FAKE_DAEMON = `
import { createServer } from 'node:net'
const server = createServer((s) => s.end(JSON.stringify({ pid: process.pid, token: process.env.NEXO_DEV_TOKEN, dev: process.env.NEXO_DEV })))
server.listen(Number(process.env.NEXO_PORT), '127.0.0.1')
process.on('SIGTERM', () => server.close(() => process.exit(0)))
`

function ask(port: number): Promise<{ pid: number; token: string; dev: string } | undefined> {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1')
    let data = ''
    socket.on('data', (d) => {
      data += d
    })
    socket.on('end', () => {
      try {
        resolve(JSON.parse(data))
      } catch {
        resolve(undefined)
      }
    })
    socket.on('error', () => resolve(undefined))
  })
}

describe('runDevDaemon: recarga de extremo a extremo con un daemon falso', () => {
  it('al guardar reinicia con el mismo puerto y token; un error de sintaxis no tumba nada', async () => {
    const root = await tmp()
    const main = join(root, 'apps', 'daemon', 'src', 'main.ts')
    const lib = join(root, 'packages', 'core', 'src', 'lib.ts')
    await mkdir(join(main, '..'), { recursive: true })
    await mkdir(join(lib, '..'), { recursive: true })
    await writeFile(main, FAKE_DAEMON)
    await writeFile(lib, 'export const a = 1\n')
    const port = await findFreePort()
    const logs: string[] = []
    let fatal: number | undefined
    const dev = runDevDaemon({
      root,
      stateDir: join(root, 'estado'),
      port,
      token: TOKEN,
      watch: true,
      debounceMs: 50,
      log: (m: string) => logs.push(m),
      onFatal: (code: number) => {
        fatal = code
      },
      env: { PATH: process.env.PATH ?? '' },
      stdio: 'ignore',
    })
    closers.push(() => dev.close())

    const first = await waitFor(() => ask(port))
    expect(first.token).toBe(TOKEN)
    expect(first.dev).toBe('1')

    // Una ráfaga de guardados en un paquete: un solo reinicio, mismo puerto y token.
    for (let i = 0; i < 5; i++) await writeFile(lib, `export const a = ${i}\n`)
    const second = await waitFor(async () => {
      const r = await ask(port)
      return r !== undefined && r.pid !== first.pid ? r : undefined
    })
    expect(second.token).toBe(TOKEN)

    // Error de sintaxis: el daemon cae, se avisa y el proceso de desarrollo sigue.
    await writeFile(main, 'esto no es { javascript')
    await waitFor(() => (logs.some((l) => l.includes('corrige el error')) ? true : undefined))
    expect(await ask(port)).toBeUndefined()
    expect(fatal).toBeUndefined()

    // Arreglado: vuelve a arrancar solo, otra vez con el mismo puerto y token.
    await writeFile(main, FAKE_DAEMON)
    const third = await waitFor(async () => {
      const r = await ask(port)
      return r !== undefined && r.pid !== second.pid ? r : undefined
    })
    expect(third.token).toBe(TOKEN)
    expect(logs.filter((l) => l.startsWith('reiniciando')).length).toBeGreaterThanOrEqual(2)
    await dev.close()
    expect(await ask(port)).toBeUndefined()
    expect(await readFile(main, 'utf8')).toBe(FAKE_DAEMON)
  })

  it('sin vigilancia, que el daemon termine es fatal (comportamiento de siempre)', async () => {
    const root = await tmp()
    const main = join(root, 'apps', 'daemon', 'src', 'main.ts')
    await mkdir(join(main, '..'), { recursive: true })
    await writeFile(main, 'process.exit(3)\n')
    let fatal: number | undefined
    const dev = runDevDaemon({
      root,
      stateDir: join(root, 'estado'),
      port: await findFreePort(),
      token: TOKEN,
      watch: false,
      log: () => {},
      onFatal: (code: number) => {
        fatal = code
      },
      env: { PATH: process.env.PATH ?? '' },
      stdio: 'ignore',
    })
    closers.push(() => dev.close())
    expect(await waitFor(() => fatal)).toBe(3)
  })
})
