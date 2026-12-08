// Arranca el daemon (NEXO_DEV=1, directorio de estado temporal) y Vite, e imprime la URL con el token para abrir la
// interfaz en el navegador. Por omisión vigila el código del daemon y de los paquetes y reinicia el daemon al guardar
// con el mismo puerto y token (la página se reconecta sola; Vite ya recarga la web). `--no-watch` lo desactiva.
// Ctrl+C detiene todo. Sin shell: solo spawn(cmd, args[]).
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { findFreePort, generateDevToken, runDevDaemon } from './dev/daemon-watch.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const watch = !process.argv.includes('--no-watch')
const stateDir = mkdtempSync(join(tmpdir(), 'nexo-dev-'))
const vitePort = process.env.NEXO_WEB_PORT ?? '5173'
const requestedPort = Number(process.env.NEXO_PORT ?? '0')
// Puerto fijo desde el principio: los reinicios lo reutilizan para que la URL de la página siga valiendo.
const port = requestedPort > 0 ? requestedPort : await findFreePort()
const token = generateDevToken()
const children = []
let daemon

function stop(code = 0) {
  for (const child of children) child.kill()
  void (daemon?.close() ?? Promise.resolve()).finally(() => {
    setTimeout(() => {
      try {
        rmSync(stateDir, { recursive: true, force: true })
      } catch {
        // el daemon puede seguir cerrando archivos
      }
      process.exit(code)
    }, 500).unref()
  })
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => stop(0))

daemon = runDevDaemon({
  root,
  stateDir,
  port,
  token,
  watch,
  log: (msg) => console.error(`dev:web: ${msg}`),
  onFatal: (code) => stop(code),
})

async function waitForInfo() {
  for (let i = 0; i < 100; i++) {
    try {
      const info = JSON.parse(readFileSync(join(stateDir, 'daemon.json'), 'utf8'))
      if (info.port === port) return
    } catch {
      // aún no está escrito
    }
    await sleep(100)
  }
  throw new Error('el daemon no escribió daemon.json a tiempo')
}

await waitForInfo()
const viteBin = join(root, 'node_modules/vite/bin/vite.js')
const vite = spawn(
  process.execPath,
  [viteBin, '--port', vitePort, '--strictPort', '--host', 'localhost'],
  {
    cwd: join(root, 'apps/web'),
    stdio: ['ignore', 'inherit', 'inherit'],
  },
)
children.push(vite)
vite.on('exit', (code) => stop(code ?? 1))

console.log('')
console.log('Nexo (modo desarrollo) listo. Abre esta dirección en el navegador:')
console.log(`  http://localhost:${vitePort}/?port=${port}&t=${token}`)
console.log('(el token se borra de la barra de direcciones al cargar). Ctrl+C para detener.')
if (watch) {
  console.log(
    'Recarga activa: guardar código del daemon o de los paquetes reinicia el daemon (mismo puerto y token);',
  )
  console.log(
    'las terminales y agentes abiertos se pierden en cada reinicio. --no-watch la desactiva.',
  )
}
