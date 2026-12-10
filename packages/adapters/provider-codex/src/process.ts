import { type ExitInfo, spawnTextProcess, type TextProcess } from '@nexo/adapter-kit'
import type { CodexCommand } from './resolve.ts'

export type { ExitInfo }

/** Un proceso `codex app-server` visto como texto por stdin/stdout. Abstracción para poder probar sin proceso real. */
export type CodexProcess = Pick<TextProcess, 'write' | 'onStdout' | 'onStderr' | 'onExit' | 'kill'>

export type LaunchOptions = {
  command: CodexCommand
  cwd: string
  env: Readonly<Record<string, string | undefined>>
}

export type CodexLauncher = (options: LaunchOptions) => CodexProcess

/** Lanza `codex app-server` de verdad, sin shell y, en POSIX, en su propio grupo de procesos (ver `spawnTextProcess`). */
export const spawnCodexProcess: CodexLauncher = ({ command, cwd, env }) =>
  spawnTextProcess({ command: command.command, args: [...command.args, 'app-server'], cwd, env })
