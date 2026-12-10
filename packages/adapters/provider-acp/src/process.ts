import { type ExitInfo, spawnTextProcess, type TextProcess } from '@nexo/adapter-kit'
import type { AgentCommand } from './resolve.ts'

export type { ExitInfo }

/** Un proceso de agente ACP visto como texto por stdin/stdout. Abstracción para poder probar sin proceso real. */
export type AgentProcess = Pick<TextProcess, 'write' | 'onStdout' | 'onStderr' | 'onExit' | 'kill'>

export type LaunchOptions = {
  command: AgentCommand
  cwd: string
  env: Readonly<Record<string, string | undefined>>
}

export type AgentLauncher = (options: LaunchOptions) => AgentProcess

/** Lanza el agente de verdad, sin shell y, en POSIX, en su propio grupo de procesos (ver `spawnTextProcess`). */
export const spawnAgentProcess: AgentLauncher = ({ command, cwd, env }) =>
  spawnTextProcess({ command: command.command, args: [...command.args], cwd, env })
