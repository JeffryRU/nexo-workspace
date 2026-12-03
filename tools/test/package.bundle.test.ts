import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error módulo .mjs sin tipos; tools/ no entra en ningún tsconfig
import { bundleEntries } from '../package/build-bundle.mjs'

// El daemon del paquete se parte en trozos para no compilar el SDK de Claude (la mitad del bundle) al arrancar.
// Compila de verdad con esbuild y arranca el daemon resultante, así que es lento: plazos holgados.
const execFileAsync = promisify(execFile)
const ROOT = join(import.meta.dirname, '..', '..')
const SCALE = Math.max(1, Number(process.env.NEXO_TEST_TIMEOUT_SCALE ?? '1') || 1)
const SLOW = 90_000 * SCALE

let out: string
let daemonDir: string

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), 'nexo-bundle-'))
  await bundleEntries(ROOT, out)
  daemonDir = join(out, 'daemon')
}, SLOW)
afterAll(async () => {
  await rm(out, { recursive: true, force: true })
})

describe('bundle del daemon partido en trozos', () => {
  it('el daemon es un archivo de entrada pequeño más trozos junto a él; el resto sigue siendo un archivo', async () => {
    const files = await readdir(daemonDir)
    const chunks = files.filter((f) => /^chunk-.+\.mjs$/.test(f))
    expect(files).toContain('daemon.mjs')
    expect(files).toContain('pty-host.mjs')
    expect(chunks.length).toBeGreaterThan(0)
    // Nada en subcarpetas: `import.meta.url` de los trozos apunta a la misma carpeta que el de daemon.mjs.
    expect(files.every((f) => !f.includes('/'))).toBe(true)
    const entry = (await stat(join(daemonDir, 'daemon.mjs'))).size
    const sizes = await Promise.all(chunks.map(async (c) => (await stat(join(daemonDir, c))).size))
    // El SDK de Claude (>1 MB) está en un trozo diferido, no en la entrada.
    expect(Math.max(...sizes)).toBeGreaterThan(1_000_000)
    expect(entry).toBeLessThan(2_200_000)
    expect(existsSync(join(out, 'cli', 'nexo.mjs'))).toBe(true)
    expect(await readdir(join(out, 'cli'))).toEqual(['nexo.mjs'])
    expect(await readdir(join(out, 'mcp'))).toEqual(['nexo-mcp.mjs'])
  })

  it('cada trozo se puede cargar como módulo (enlaza con sus vecinos sin rutas rotas)', async () => {
    const chunks = (await readdir(daemonDir)).filter((f) => f.startsWith('chunk-'))
    for (const c of chunks) {
      const url = pathToFileURL(join(daemonDir, c)).href
      const run = await execFileAsync(process.execPath, [
        '--input-type=module',
        '-e',
        'await import(process.argv[1])',
        url,
      ]).catch((e: unknown) => e)
      expect(run, c).not.toBeInstanceOf(Error)
    }
  })

  it(
    'el daemon del paquete arranca, acepta conexiones y se apaga con SIGTERM',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'nexo-bundle-state-'))
      const port = await new Promise<number>((resolve, reject) => {
        const s = createServer()
        s.once('error', reject)
        s.listen(0, '127.0.0.1', () => {
          const address = s.address()
          const p = typeof address === 'object' && address !== null ? address.port : 0
          s.close(() => resolve(p))
        })
      })
      const child = spawn(process.execPath, [join(daemonDir, 'daemon.mjs')], {
        env: {
          ...process.env,
          NEXO_STATE_DIR: dir,
          NEXO_PORT: String(port),
          NEXO_LOG_LEVEL: 'error',
          NEXO_AGENT_PROVIDERS: 'fake',
          NEXO_PTY_MODE: 'host',
        },
        stdio: 'ignore',
      })
      try {
        const canConnect = () =>
          new Promise<boolean>((resolve) => {
            const c = connect({ port, host: '127.0.0.1' })
            c.once('connect', () => {
              c.destroy()
              resolve(true)
            })
            c.once('error', () => resolve(false))
          })
        const end = Date.now() + 30_000 * SCALE
        while (!(existsSync(join(dir, 'token')) && (await canConnect()))) {
          if (child.exitCode !== null) throw new Error('el daemon empaquetado terminó al arrancar')
          if (Date.now() > end) throw new Error('el daemon empaquetado no arrancó a tiempo')
          await sleep(25)
        }
        const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
        child.kill('SIGTERM')
        await exited
      } finally {
        if (child.exitCode === null) child.kill('SIGKILL')
        await rm(dir, { recursive: true, force: true })
      }
    },
    SLOW,
  )
})
