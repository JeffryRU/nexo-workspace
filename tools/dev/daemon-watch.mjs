// Recarga del daemon en desarrollo: vigila su código y el de los paquetes, y lo reinicia con el MISMO puerto y el
// MISMO token (`NEXO_DEV_TOKEN`) para que la interfaz se reconecte sola. Sin shell: solo spawn(cmd, args[]).
// Lo usan tools/dev-web.mjs y tools/dev-desktop.mjs; la lógica pura (filtro, antirrebote, supervisor) se prueba en
// tools/test/daemon-watch*.test.ts con procesos y temporizadores falsos.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { watch as fsWatch, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, relative } from 'node:path'
import process from 'node:process'

const SOURCE_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json'])
const MAX_PATH = 4096

/**
 * ¿Un cambio en `relPath` (relativo a la raíz del repositorio, con `/` o `\`) obliga a reiniciar el daemon?
 * Solo el código fuente de `apps/daemon/src` y de `packages/<p>/src` o `packages/adapters/<p>/src`; nunca pruebas,
 * `node_modules`, archivos ocultos (swap de editores, `.git`) ni temporales (`~`).
 */
export function isWatchedFile(relPath) {
  if (typeof relPath !== 'string' || relPath === '' || relPath.length > MAX_PATH) return false
  if (relPath.includes('\0')) return false
  const parts = relPath.replaceAll('\\', '/').split('/')
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return false
  if (parts.some((p) => p === 'node_modules' || p.startsWith('.'))) return false
  const name = parts[parts.length - 1]
  if (name.endsWith('~')) return false
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || !SOURCE_EXTENSIONS.has(name.slice(dot))) return false
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(name) || name === 'test-helpers.ts') return false
  const [a, b, c, d] = parts
  if (a === 'apps' && b === 'daemon' && c === 'src') return parts.length > 3
  if (a !== 'packages' || b === undefined) return false
  if (b === 'adapters') return c !== undefined && d === 'src' && parts.length > 4
  return c === 'src' && parts.length > 3
}

/** Carpetas que se vigilan (solo las que existen): `apps/daemon/src` y el `src` de cada paquete y adaptador. */
export function watchRoots(root, readdir = (dir) => readdirSync(dir, { withFileTypes: true })) {
  const dirs = [join(root, 'apps', 'daemon', 'src')]
  const subdirs = (dir) => {
    try {
      return readdir(dir)
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
        .map((e) => e.name)
    } catch {
      return []
    }
  }
  for (const pkg of subdirs(join(root, 'packages'))) {
    if (pkg === 'adapters') {
      for (const adapter of subdirs(join(root, 'packages', 'adapters'))) {
        dirs.push(join(root, 'packages', 'adapters', adapter, 'src'))
      }
    } else dirs.push(join(root, 'packages', pkg, 'src'))
  }
  return dirs.filter((dir) => {
    try {
      return statSync(dir).isDirectory()
    } catch {
      return false
    }
  })
}

/**
 * Agrupa ráfagas: `fn` corre una vez, `delayMs` después del ÚLTIMO aviso, con todos los motivos acumulados
 * (sin repetidos, como mucho `maxReasons`).
 */
export function createDebouncer(fn, delayMs, timers = globalThis, maxReasons = 20) {
  let timer
  let reasons = new Set()
  return {
    push(reason) {
      if (reasons.size < maxReasons) reasons.add(reason)
      if (timer !== undefined) timers.clearTimeout(timer)
      timer = timers.setTimeout(() => {
        timer = undefined
        const batch = [...reasons]
        reasons = new Set()
        fn(batch)
      }, delayMs)
    },
    cancel() {
      if (timer !== undefined) timers.clearTimeout(timer)
      timer = undefined
      reasons = new Set()
    },
    get pending() {
      return timer !== undefined
    },
  }
}

/** Token aleatorio con el formato que acepta `NEXO_DEV_TOKEN`. */
export function generateDevToken() {
  return randomBytes(32).toString('base64url')
}

/** Puerto libre de 127.0.0.1 (se reserva y se suelta; el daemon lo vuelve a pedir enseguida). */
export function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

/**
 * Supervisa el proceso del daemon. `spawnDaemon(env)` lanza uno con esas variables extra (puerto y token fijos) y
 * devuelve un hijo con `on('exit')` y `kill(signal)`. Los reinicios se serializan: los avisos que llegan durante uno
 * se agrupan en un único reinicio posterior. Si el daemon cae solo (p. ej. un error de sintaxis al arrancar) se avisa
 * con `onCrash` y se espera al siguiente cambio: el proceso de desarrollo sigue vivo.
 */
export function createDaemonSupervisor({
  spawnDaemon,
  port,
  token,
  log = () => {},
  onCrash = () => {},
  stopTimeoutMs = 5000,
  timers = globalThis,
}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`puerto de desarrollo inválido: ${port}`)
  }
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32,512}$/.test(token)) {
    throw new Error('token de desarrollo inválido')
  }
  let child
  let closed = false
  let running = Promise.resolve()
  let queued = false
  let generation = 0

  function launch() {
    const mine = ++generation
    const c = spawnDaemon({ NEXO_PORT: String(port), NEXO_DEV_TOKEN: token, NEXO_DEV: '1' })
    child = c
    c.exited = new Promise((resolve) => {
      c.on('exit', (code, signal) => {
        if (child === c) child = undefined
        resolve()
        // Un hijo que paramos nosotros (o uno viejo) no es una caída.
        if (c.stopping || closed || mine !== generation) return
        onCrash({ code, signal })
      })
      c.on('error', (error) => {
        if (child === c) child = undefined
        resolve()
        if (closed) return
        onCrash({ code: null, signal: null, error })
      })
    })
    return c
  }

  async function stopChild(c) {
    if (c === undefined) return
    c.stopping = true
    c.kill('SIGTERM')
    let timer
    const timedOut = new Promise((resolve) => {
      timer = timers.setTimeout(() => resolve('timeout'), stopTimeoutMs)
    })
    const result = await Promise.race([c.exited, timedOut])
    timers.clearTimeout(timer)
    if (result === 'timeout') {
      log(`el daemon no terminó en ${stopTimeoutMs} ms: se fuerza`)
      c.kill('SIGKILL')
      await c.exited
    }
  }

  return {
    get child() {
      return child
    },
    start() {
      if (closed) throw new Error('supervisor cerrado')
      if (child === undefined) launch()
    },
    /** Reinicia el daemon; devuelve cuándo terminó el reinicio (o el que lo agrupó). */
    restart(reasons = []) {
      if (closed) return Promise.resolve()
      if (queued) return running
      queued = true
      running = running.then(async () => {
        queued = false
        if (closed) return
        const shown = reasons.slice(0, 3).join(', ')
        const more = reasons.length > 3 ? ` y ${reasons.length - 3} más` : ''
        log(`reiniciando el daemon${shown === '' ? '' : ` (${shown}${more})`}…`)
        await stopChild(child)
        if (!closed) launch()
      })
      // Un fallo al lanzar no rompe la cadena: el siguiente cambio vuelve a intentarlo.
      running = running.catch((error) => log(`no se pudo reiniciar el daemon: ${error.message}`))
      return running
    },
    async close() {
      closed = true
      await running
      await stopChild(child)
    },
  }
}

/**
 * Vigila `dirs` y llama a `onChange(relPath)` con cada cambio relevante (relativo a `root`). Una carpeta que
 * desaparece o un vigilante que falla se avisa con `log` sin tumbar el proceso. Devuelve una función que lo cierra.
 */
export function watchSources({ root, dirs, onChange, log = () => {}, watch = fsWatch }) {
  const watchers = []
  for (const dir of dirs) {
    let watcher
    try {
      watcher = watch(dir, { recursive: true }, (_event, filename) => {
        // Sin nombre (algunos sistemas) no se sabe qué cambió: se reinicia por si acaso.
        const name = filename === null || filename === undefined ? null : String(filename)
        const rel = name === null ? null : relative(root, join(dir, name))
        if (rel === null) onChange(relative(root, dir))
        else if (isWatchedFile(rel)) onChange(rel)
      })
    } catch (error) {
      log(`no se puede vigilar ${relative(root, dir)}: ${error.message}`)
      continue
    }
    watcher.on('error', (error) =>
      log(`se dejó de vigilar ${relative(root, dir)}: ${error.message}`),
    )
    watchers.push(watcher)
  }
  return () => {
    for (const w of watchers.splice(0)) w.close()
  }
}

/**
 * Lo que comparten dev:web y dev:desktop: el daemon de `root` con `NEXO_DEV=1`, puerto y token fijos y, con
 * `watch`, reinicio al guardar. `stateDir` es el directorio de estado (no se borra aquí).
 */
export function runDevDaemon({
  root,
  stateDir,
  port,
  token,
  watch,
  debounceMs = 200,
  log = (msg) => console.error(`dev: ${msg}`),
  onFatal,
  env = process.env,
  stdio = ['ignore', 'inherit', 'inherit'],
}) {
  const supervisor = createDaemonSupervisor({
    port,
    token,
    log,
    spawnDaemon: (extra) =>
      spawn(process.execPath, [join(root, 'apps/daemon/src/main.ts')], {
        cwd: root,
        stdio,
        env: { ...env, ...extra, NEXO_STATE_DIR: stateDir },
      }),
    onCrash: ({ code, signal, error }) => {
      const why = error?.message ?? `código ${code ?? '-'}, señal ${signal ?? '-'}`
      if (!watch) {
        log(`el daemon terminó (${why})`)
        onFatal?.(code ?? 1)
        return
      }
      log(
        `el daemon terminó (${why}); corrige el error y guarda: se volverá a arrancar con el próximo cambio`,
      )
    },
  })
  supervisor.start()
  if (!watch) return { supervisor, close: () => supervisor.close() }

  const debouncer = createDebouncer((reasons) => void supervisor.restart(reasons), debounceMs)
  const stopWatching = watchSources({
    root,
    dirs: watchRoots(root),
    onChange: (rel) => debouncer.push(rel.replaceAll('\\', '/')),
    log,
  })
  log('recarga activa: al guardar el código del daemon o de los paquetes se reinicia el daemon')
  return {
    supervisor,
    async close() {
      debouncer.cancel()
      stopWatching()
      await supervisor.close()
    },
  }
}
