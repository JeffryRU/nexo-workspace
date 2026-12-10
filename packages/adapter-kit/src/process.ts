import { type ChildProcess, spawn } from 'node:child_process'
import process from 'node:process'

export type ExitInfo = { exitCode: number | null; signal: string | null; error?: Error }

/** Un proceso hijo (la CLI de un agente) visto como texto por stdin, stdout y stderr. */
export type TextProcess = {
  /** Escribe en stdin; nunca lanza (si el proceso ya murió o stdin se cerró, se pierde). */
  write(text: string): void
  /** Escribe `text` (si lo hay) y cierra stdin. Nunca lanza. */
  end(text?: string): void
  /** `stdout` ya decodificado (los caracteres UTF-8 partidos entre trozos se reconstruyen). */
  onStdout(listener: (text: string) => void): void
  onStderr(listener: (text: string) => void): void
  /** Una sola vez, al terminar (o si no pudo arrancar: `error`). */
  onExit(listener: (info: ExitInfo) => void): void
  /**
   * Pide cortar lo que esté haciendo: en POSIX, SIGINT al grupo; en Windows, que no tiene señales, termina el árbol.
   * Si sigue vivo tras `graceMs`, lo mata. No hace nada si ya salió o ya hay una muerte programada.
   */
  interrupt(graceMs?: number): void
  /**
   * Cierra stdin, pide terminar (SIGTERM al grupo; en Windows, termina el árbol) y, si sigue vivo tras `graceMs`, lo
   * mata a la fuerza. Idempotente.
   */
  kill(graceMs?: number): void
}

export type TextProcessOptions = {
  command: string
  args: readonly string[]
  cwd: string
  env: Readonly<Record<string, string | undefined>>
}

const WINDOWS = process.platform === 'win32'
/** En POSIX el hijo encabeza su propio grupo de procesos (`detached`) y las señales van al grupo entero. */
const POSIX_GROUPS = !WINDOWS
/** Si un nieto conserva las tuberías abiertas, 'close' no llega nunca: tras 'exit' se espera esto como mucho. */
const CLOSE_AFTER_EXIT_MS = 500

function cleanEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v
  return out
}

/**
 * `child.kill()` deja vivos a los nietos (los comandos que lanzó el agente). En POSIX la señal va al grupo del hijo (si
 * el grupo ya no existe, cae al hijo); en Windows se termina el árbol con `taskkill /T /F`.
 */
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (POSIX_GROUPS && child.pid !== undefined) {
    try {
      process.kill(-child.pid, signal)
      return
    } catch {
      // ESRCH: el grupo ya no existe; cae al hijo
    }
  }
  if (WINDOWS && child.pid !== undefined) {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        shell: false,
      }).on('error', () => child.kill())
      return
    } catch {
      // cae al kill normal
    }
  }
  child.kill(signal)
}

/** ¿Queda algún proceso del grupo del hijo? (solo POSIX). */
function groupAlive(child: ChildProcess): boolean {
  if (!POSIX_GROUPS || child.pid === undefined) return false
  try {
    process.kill(-child.pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Lanza un proceso con `spawn(cmd, args[])`, sin shell (AGENTS.md, regla 9), con stdin, stdout y stderr como texto. En
 * POSIX encabeza su propio grupo de procesos, así que interrumpirlo o cerrarlo llega también a los comandos que lanzó, y
 * el SIGKILL final va al grupo aunque el hijo ya haya salido y algún nieto ignore SIGTERM.
 */
export function spawnTextProcess(options: TextProcessOptions): TextProcess {
  const child: ChildProcess = spawn(options.command, [...options.args], {
    cwd: options.cwd,
    env: cleanEnv(options.env),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    shell: false,
    detached: POSIX_GROUPS,
  })
  const exits: ((info: ExitInfo) => void)[] = []
  let exited: ExitInfo | undefined
  const finish = (info: ExitInfo) => {
    if (exited !== undefined) return
    exited = info
    for (const l of exits.splice(0)) l(info)
  }
  child.once('error', (error) => finish({ exitCode: null, signal: null, error }))
  child.once('close', (exitCode, signal) => finish({ exitCode, signal }))
  child.once('exit', (exitCode, signal) => {
    setTimeout(() => finish({ exitCode, signal }), CLOSE_AFTER_EXIT_MS).unref()
  })
  child.stdin?.on('error', () => {})
  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  let forceTimer: ReturnType<typeof setTimeout> | undefined
  let terminating = false
  const forceLater = (graceMs: number) => {
    if (forceTimer !== undefined) return
    forceTimer = setTimeout(() => {
      // También si el hijo ya salió pero algún nieto ignoró la señal.
      if (exited === undefined || groupAlive(child)) killTree(child, 'SIGKILL')
    }, graceMs)
    forceTimer.unref()
  }
  const stdinOpen = (): boolean => {
    const stdin = child.stdin
    return exited === undefined && stdin !== null && !stdin.destroyed && !stdin.writableEnded
  }

  return {
    write(text) {
      if (stdinOpen()) child.stdin?.write(text)
    },
    end(text) {
      if (!stdinOpen()) return
      if (text === undefined) child.stdin?.end()
      else child.stdin?.end(text)
    },
    onStdout(listener) {
      child.stdout?.on('data', (chunk: string) => listener(chunk))
    },
    onStderr(listener) {
      child.stderr?.on('data', (chunk: string) => listener(chunk))
    },
    onExit(listener) {
      if (exited !== undefined) listener(exited)
      else exits.push(listener)
    },
    interrupt(graceMs = 3000) {
      if (exited !== undefined || forceTimer !== undefined) return
      killTree(child, WINDOWS ? 'SIGTERM' : 'SIGINT')
      forceLater(graceMs)
    },
    kill(graceMs = 2000) {
      if (exited !== undefined || terminating) return
      terminating = true
      child.stdin?.end()
      killTree(child, 'SIGTERM')
      forceLater(graceMs)
    },
  }
}
