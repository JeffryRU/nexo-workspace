import { type ExitInfo, spawnTextProcess, type TextProcess } from '@nexo/adapter-kit'
import type { AgyCommand } from './resolve.ts'

export type { ExitInfo }

/**
 * Un proceso `agy` (un turno) visto como texto por stdin/stdout. Abstracción para poder probar sin proceso real.
 * `interrupt` corta el turno (en POSIX, SIGINT: `agy` cierra con estado `INTERRUPTED`) y `kill` lo termina; ambos
 * alcanzan a los nietos (ver `spawnTextProcess`).
 */
export type AgyProcess = Pick<
  TextProcess,
  'onStdout' | 'onStderr' | 'onExit' | 'interrupt' | 'kill'
> & {
  /** Escribe en stdin y lo cierra: `agy` acaba el turno al ver el fin de la entrada. Nunca lanza. */
  writeAndClose(text: string): void
}

export type LaunchOptions = {
  command: AgyCommand
  /** Argumentos que se añaden a los del comando (`command.args`). */
  args: readonly string[]
  cwd: string
  env: Readonly<Record<string, string | undefined>>
}

export type AgyLauncher = (options: LaunchOptions) => AgyProcess

/** Lanza `agy` de verdad, sin shell y, en POSIX, en su propio grupo de procesos (ver `spawnTextProcess`). */
export const spawnAgyProcess: AgyLauncher = ({ command, args, cwd, env }) => {
  const proc = spawnTextProcess({
    command: command.command,
    args: [...command.args, ...args],
    cwd,
    env,
  })
  return {
    writeAndClose: (text) => proc.end(text),
    onStdout: (listener) => proc.onStdout(listener),
    onStderr: (listener) => proc.onStderr(listener),
    onExit: (listener) => proc.onExit(listener),
    interrupt: (graceMs) => proc.interrupt(graceMs),
    kill: (graceMs) => proc.kill(graceMs),
  }
}

export type RunResult = {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  error?: Error
}

/** Ejecuta `agy` con argumentos fijos hasta que termina (o vence el plazo) y devuelve su salida acotada. */
export function runAgy(options: {
  launcher: AgyLauncher
  command: AgyCommand
  args: readonly string[]
  cwd: string
  env: Readonly<Record<string, string | undefined>>
  timeoutMs: number
  maxChars: number
}): Promise<RunResult> {
  return new Promise((resolve) => {
    const proc = options.launcher({
      command: options.command,
      args: options.args,
      cwd: options.cwd,
      env: options.env,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      proc.kill(300)
    }, options.timeoutMs)
    proc.onStdout((t) => {
      if (stdout.length < options.maxChars) stdout += t
    })
    proc.onStderr((t) => {
      stderr = (stderr + t).slice(-4096)
    })
    proc.onExit((info) => {
      clearTimeout(timer)
      resolve({
        exitCode: info.exitCode,
        stdout: stdout.slice(0, options.maxChars),
        stderr,
        timedOut,
        ...(info.error === undefined ? {} : { error: info.error }),
      })
    })
    proc.writeAndClose('')
  })
}
