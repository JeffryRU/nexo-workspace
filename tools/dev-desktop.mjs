// Escritorio en desarrollo con recarga: arranca el daemon vigilado (NEXO_DEV=1, puerto y token fijos, reinicio al
// guardar su código o el de los paquetes) y `tauri dev` (que trae Vite con HMR para la web). La app recibe el mismo
// NEXO_STATE_DIR y NEXO_DAEMON_EXTERNAL=1, así que descubre este daemon y nunca lanza otro sin vigilar mientras el
// vigilante lo reinicia. `--no-watch` desactiva la recarga del daemon. Ctrl+C detiene todo.
// Estado: NEXO_STATE_DIR si se da (se conserva), si no una carpeta temporal que se borra al salir.
// Sin shell: solo spawn(cmd, args[]).
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { findFreePort, generateDevToken, runDevDaemon } from './dev/daemon-watch.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const watch = !process.argv.includes('--no-watch')
const ownState = process.env.NEXO_STATE_DIR === undefined || process.env.NEXO_STATE_DIR === ''
const stateDir = ownState
  ? mkdtempSync(join(tmpdir(), 'nexo-dev-desktop-'))
  : resolve(process.env.NEXO_STATE_DIR)
const requestedPort = Number(process.env.NEXO_PORT ?? '0')
const port = requestedPort > 0 ? requestedPort : await findFreePort()
const log = (msg) => console.error(`dev:desktop: ${msg}`)
let tauri
let stopping = false

function stop(code = 0) {
  if (stopping) return
  stopping = true
  tauri?.kill()
  void daemon.close().finally(() => {
    setTimeout(() => {
      if (ownState) {
        try {
          rmSync(stateDir, { recursive: true, force: true })
        } catch {
          // el daemon puede seguir cerrando archivos
        }
      }
      process.exit(code)
    }, 500).unref()
  })
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => stop(0))

const daemon = runDevDaemon({
  root,
  stateDir,
  port,
  token: generateDevToken(),
  watch,
  log,
  onFatal: (code) => stop(code),
})

const tauriCli = join(root, 'apps/desktop/node_modules/@tauri-apps/cli/tauri.js')
tauri = spawn(process.execPath, [tauriCli, 'dev'], {
  cwd: join(root, 'apps/desktop'),
  stdio: 'inherit',
  env: { ...process.env, NEXO_STATE_DIR: stateDir, NEXO_DAEMON_EXTERNAL: '1' },
})
tauri.on('exit', (code) => {
  log(`tauri dev terminó (${code ?? 'señal'})`)
  stop(code ?? 0)
})
log(`estado en ${stateDir}; daemon en 127.0.0.1:${port}`)
if (watch) log('las terminales y agentes abiertos se pierden en cada reinicio del daemon')
