import process from 'node:process'
import { bundledClaudeExecutable, findClaudeOnPath, isBundled } from './bundle.ts'
import { parseEnv } from './config.ts'
import { DaemonAlreadyRunningError, startDaemon } from './daemon.ts'
import { installFatalHandlers } from './fatal.ts'

async function main(): Promise<number> {
  let env: ReturnType<typeof parseEnv>
  try {
    env = parseEnv(process.env)
  } catch (error) {
    console.error(`nexo-daemon: ${(error as Error).message}`)
    return 1
  }
  // Orden: NEXO_CLAUDE_EXECUTABLE, vendor/claude del paquete (build con --with-claude) y, en el paquete, el
  // `claude` que el usuario ya tiene instalado (PATH). En el repositorio manda el ejecutable que trae el SDK.
  // Lo fijo (variable o vendor) se resuelve una vez; el del PATH se vuelve a buscar en cada comprobación de
  // disponibilidad, así instalar Claude con el daemon vivo no obliga a reiniciarlo.
  const claudeExecutable = env.claudeExecutable ?? bundledClaudeExecutable(import.meta.url)
  const resolveClaudeExecutable =
    claudeExecutable === undefined && isBundled(import.meta.url)
      ? () => findClaudeOnPath()
      : undefined
  let running: Awaited<ReturnType<typeof startDaemon>> | undefined
  const shutdown = (signal: string) => {
    running?.logger.info('apagando', { signal })
    void (running?.stop() ?? Promise.resolve()).finally(() => process.exit(0))
  }
  try {
    const daemon = await startDaemon({
      port: env.port,
      dev: env.dev,
      ...(env.devToken === undefined ? {} : { token: env.devToken }),
      logLevel: env.logLevel,
      agentProviders: env.agentProviders,
      acpAgents: env.acpAgents,
      ...(claudeExecutable === undefined ? {} : { claudeExecutable }),
      ...(resolveClaudeExecutable === undefined ? {} : { resolveClaudeExecutable }),
      ...(env.codexExecutable === undefined ? {} : { codexExecutable: env.codexExecutable }),
      ...(env.agyExecutable === undefined ? {} : { agyExecutable: env.agyExecutable }),
      ollamaUrl: env.ollamaUrl,
      memory: {
        enabled: env.memory.enabled,
        ...(env.memory.summarizer === undefined ? {} : { summarizer: env.memory.summarizer }),
        ...(env.memory.renewTokens === undefined ? {} : { renewAtTokens: env.memory.renewTokens }),
        thresholds: {
          ...(env.memory.observerTokens === undefined
            ? {}
            : { observerBatchTokens: env.memory.observerTokens }),
          ...(env.memory.reflectorTokens === undefined
            ? {}
            : { reflectorTokens: env.memory.reflectorTokens }),
        },
      },
      ...(env.ptyMode === undefined ? {} : { ptyMode: env.ptyMode }),
      update: { enabled: env.update.check ?? isBundled(import.meta.url), repo: env.update.repo },
      onShutdownRequested: () => shutdown('daemon.shutdown'),
      server: { maxConnections: env.maxConnections, authTimeoutMs: env.authTimeoutMs },
      ...(env.stateDir === undefined ? {} : { stateDir: env.stateDir }),
    })
    running = daemon
    installFatalHandlers({
      proc: process,
      logger: daemon.logger,
      stop: () => daemon.stop(),
      exit: (code) => process.exit(code),
    })
    // SIGHUP/SIGBREAK cubren el cierre de la consola en Windows.
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
      process.on(signal, () => shutdown(signal))
    }
    process.on('beforeExit', () => void daemon.stop())
    return -1
  } catch (error) {
    if (error instanceof DaemonAlreadyRunningError) {
      console.error(`nexo-daemon: ${error.message}`)
      return 0
    }
    console.error(`nexo-daemon: ${(error as Error).message}`)
    return 1
  }
}

const code = await main()
if (code >= 0) process.exit(code)
