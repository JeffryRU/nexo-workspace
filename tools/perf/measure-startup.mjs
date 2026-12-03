// Mide el arranque del daemon (hasta aceptar conexiones), su RSS y el de sus hijos (pty-host).
// Uso: node tools/perf/measure-startup.mjs [--runs N] [--pty host|direct] [--daemon main.ts|daemon.mjs] [--cpu-prof DIR]
// Crea un directorio de estado temporal y lo borra al terminar.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback
}
const runs = Number(opt('--runs', '5'))
const ptyMode = opt('--pty', 'host')
const daemonMain = opt('--daemon', join(root, 'apps/daemon/src/main.ts'))
const profDir = args.includes('--cpu-prof') ? resolve(opt('--cpu-prof', 'prof')) : undefined

const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer()
    s.once('error', rej)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => res(port))
    })
  })
const canConnect = (port) =>
  new Promise((res) => {
    const c = connect({ port, host: '127.0.0.1' })
    c.once('connect', () => {
      c.destroy()
      res(true)
    })
    c.once('error', () => res(false))
  })
const rssMb = (pid) => {
  try {
    const m = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))
    return m ? Number(m[1]) / 1024 : 0
  } catch {
    return 0
  }
}
const children = (pid) =>
  spawnSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean)
    .map(Number)
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

async function once() {
  const dir = mkdtempSync(join(tmpdir(), 'nexo-perf-'))
  const port = await freePort()
  const execArgv = profDir ? ['--cpu-prof', '--cpu-prof-dir', profDir] : []
  const t0 = performance.now()
  const child = spawn(process.execPath, [...execArgv, daemonMain], {
    env: {
      ...process.env,
      NEXO_STATE_DIR: dir,
      NEXO_PORT: String(port),
      NEXO_LOG_LEVEL: 'error',
      NEXO_AGENT_PROVIDERS: 'fake',
      NEXO_PTY_MODE: ptyMode,
    },
    stdio: 'ignore',
  })
  try {
    while (!(existsSync(join(dir, 'token')) && (await canConnect(port)))) {
      if (child.exitCode !== null) throw new Error('el daemon terminó al arrancar')
      if (performance.now() - t0 > 30000) throw new Error('el daemon no arrancó a tiempo')
      await sleep(5)
    }
    const ms = performance.now() - t0
    await sleep(1500) // asienta el RSS
    return {
      ms,
      daemon: rssMb(child.pid),
      kids: children(child.pid).reduce((a, p) => a + rssMb(p), 0),
      kidCount: children(child.pid).length,
    }
  } finally {
    child.kill('SIGTERM')
    await new Promise((r) => (child.exitCode !== null ? r() : child.once('exit', r)))
    rmSync(dir, { recursive: true, force: true })
  }
}

const samples = []
for (let i = 0; i < runs; i++) samples.push(await once())
console.log(
  JSON.stringify({
    ptyMode,
    runs,
    startMsMedian: Math.round(median(samples.map((s) => s.ms))),
    startMs: samples.map((s) => Math.round(s.ms)),
    daemonRssMb: Math.round(median(samples.map((s) => s.daemon))),
    childrenRssMb: Math.round(median(samples.map((s) => s.kids))),
    childCount: median(samples.map((s) => s.kidCount)),
  }),
)
if (profDir) console.log(`perfiles: ${readdirSync(profDir).length} en ${profDir}`)
