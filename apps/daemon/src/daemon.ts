import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createFsCompanionPort } from '@nexo/adapter-companion-fs'
import { FsSandbox } from '@nexo/adapter-fs-sandbox'
import {
  type AcpAgentConfig,
  createAcpProvider,
  effectiveAcpAgents,
} from '@nexo/adapter-provider-acp'
import { createAntigravityProvider } from '@nexo/adapter-provider-antigravity'
import { createClaudeProvider } from '@nexo/adapter-provider-claude'
import { createCodexProvider } from '@nexo/adapter-provider-codex'
import { createOllamaProvider } from '@nexo/adapter-provider-ollama'
import { PtyHostPort } from '@nexo/adapter-pty-host'
import { NodePtyPort } from '@nexo/adapter-pty-node'
import { FsMemoryStore } from '@nexo/adapter-store-memory-fs'
import { OllamaSummarizer } from '@nexo/adapter-summarizer-ollama'
import {
  type AgentProviderPort,
  AgentService,
  type AgentServiceConfig,
  CompanionService,
  type CompanionTiming,
  createDispatcher,
  type EventBusPort,
  FileService,
  type FileSystemPort,
  HistoryService,
  type HistoryServiceConfig,
  LayoutService,
  type LoggerPort,
  MemoryService,
  type MemoryServiceConfig,
  type MemoryThresholds,
  ProviderSummarizer,
  type PtyPort,
  SettingsService,
  type SummarizerPort,
  TerminalService,
  type TerminalServiceConfig,
  type UpdatePort,
  UpdateService,
  type UpdateServiceConfig,
  type UsageLimitsConfig,
  UsageLimitsService,
  WorkspaceService,
} from '@nexo/core'
import { MemoryEventBus } from './adapters/event-bus.ts'
import { JsonLogger, type LogLevel } from './adapters/logger.ts'
import { ScriptedAgentProvider } from './adapters/scripted-agent-provider.ts'
import { ScriptedSummarizer } from './adapters/scripted-summarizer.ts'
import { SystemClock } from './adapters/system-clock.ts'
import { UuidIds } from './adapters/uuid-ids.ts'
import { createWorkspaceWarmer, WarmingSnapshotService, watchAgentPanes } from './agent-warmup.ts'
import { generateToken } from './auth.ts'
import { defaultWebRoot, isBundled } from './bundle.ts'
import { fileCompanionSelection } from './companion-settings.ts'
import { type AgentProviderName, DEFAULT_UPDATE_REPO, type MemorySummarizerSpec } from './config.ts'
import { loadMemorySettings, saveMemorySettings } from './memory-settings.ts'
import { probeDaemon } from './probe.ts'
import { createRedactor } from './redact.ts'
import { DaemonServer, type ServerOptions, type ServerStats } from './server.ts'
import {
  createCredentialStore,
  isDirectory,
  loadSettings,
  saveSettings,
  settingsPlatform,
  systemDefaultCwd,
} from './settings-file.ts'
import { resolveDefaultShell } from './shell.ts'
import {
  acquireLock,
  defaultStateDir,
  ensureStateDir,
  isPidAlive,
  readDaemonFile,
  removeDiscovery,
  type StatePaths,
  statePaths,
  writeDiscovery,
} from './state-dir.ts'
import { GithubUpdatePort } from './update/github-update-port.ts'
import { detectInstallation, type Installation, installerDir } from './update/installation.ts'
import { DAEMON_VERSION } from './version.ts'

export class DaemonAlreadyRunningError extends Error {
  readonly pid: number
  readonly port: number | undefined
  constructor(pid: number, port?: number) {
    super(`Nexo ya está corriendo (pid ${pid}${port === undefined ? '' : `, puerto ${port}`})`)
    this.name = 'DaemonAlreadyRunningError'
    this.pid = pid
    this.port = port
  }
}

export class PortInUseError extends Error {
  readonly port: number
  constructor(port: number) {
    super(
      `el puerto ${port} está ocupado por otro programa que no es Nexo; libéralo o usa NEXO_PORT`,
    )
    this.name = 'PortInUseError'
    this.port = port
  }
}

export type DaemonOptions = {
  /** 0 = puerto efímero. */
  port?: number
  stateDir?: string
  dev?: boolean
  /** Token fijo en lugar de uno aleatorio; solo se admite con `dev` (recarga del daemon en desarrollo). */
  token?: string
  logLevel?: LogLevel
  /** Destino de los logs ya redactados (stderr por omisión). */
  logSink?: (line: string) => void
  /** `apps/web/dist` por omisión; `null` desactiva la web. */
  webRoot?: string | null
  pty?: PtyPort
  /**
   * Dónde viven los PTY cuando no se inyecta `pty`: `host` los aísla en un proceso hijo (un crash nativo de
   * ConPTY no tumba el daemon); `direct` los crea en el propio daemon. Por omisión: `host` en Windows.
   */
  ptyMode?: 'host' | 'direct'
  /**
   * Proveedores de agente. Por omisión se registra solo `claude`. Una lista de nombres (`NEXO_AGENT_PROVIDERS`)
   * elige entre los incluidos (`claude`, `codex`, `antigravity`, `ollama`, `fake`) y los agentes ACP (`acpAgents`); también se pueden inyectar puertos ya construidos.
   * El primero es el que se precalienta. Una lista vacía deja el daemon sin agentes.
   */
  agentProviders?: readonly (AgentProviderName | AgentProviderPort)[]
  /** Ejecutable de Claude Code (por omisión, el del SDK). */
  claudeExecutable?: string
  /**
   * Sin `claudeExecutable`: busca el ejecutable de Claude en cada comprobación de disponibilidad (paquete instalado:
   * el `claude` del PATH), así instalarlo con el daemon vivo basta con volver a detectar los proveedores.
   */
  resolveClaudeExecutable?: () => string | undefined
  /** Carpeta personal del usuario (pruebas); por omisión `os.homedir()`. */
  homeDir?: string
  /** Ejecutable de Codex (por omisión, `codex` en el PATH). */
  codexExecutable?: string
  /** Ejecutable de Antigravity (por omisión, `agy` en el PATH). */
  agyExecutable?: string
  /**
   * Agentes ACP que se pueden registrar por nombre (cada uno es un proveedor): los declarados en `NEXO_ACP_AGENTS`.
   * Por omisión solo existe `gemini`.
   */
  acpAgents?: readonly AcpAgentConfig[]
  /** URL base de Ollama (por omisión `http://127.0.0.1:11434`). */
  ollamaUrl?: string
  agents?: AgentServiceConfig
  /** Plazos y caché del historial de los proveedores (F4.3); por omisión los de `DEFAULT_HISTORY_CONFIG`. */
  history?: HistoryServiceConfig
  /** Plazos, caché y contención de los límites de uso (F4.4); por omisión los de `DEFAULT_USAGE_LIMITS_CONFIG`. */
  limits?: UsageLimitsConfig
  /** Carpeta de los paquetes de compañeros (F5.2); por omisión `<estado>/companions`. */
  companionsDir?: string
  /** Tiempos mínimos de la mascota (F5.2); por omisión los de `DEFAULT_COMPANION_TIMING`. */
  companionTiming?: CompanionTiming
  /** Puerto de archivos para `fs.*` (pruebas); por omisión, `FsSandbox` sobre las carpetas de los espacios abiertos. */
  files?: FileSystemPort
  /**
   * Memoria observacional (F3.5.2). Apagada por omisión. `summarizer` es una elección de `NEXO_MEMORY_SUMMARIZER`
   * o un puerto ya construido (pruebas). Sin resumidor, o si no está disponible, la memoria queda en pausa con un
   * motivo visible en `memory.status`; nunca impide arrancar.
   */
  memory?: {
    enabled?: boolean
    summarizer?: MemorySummarizerSpec | SummarizerPort
    thresholds?: Partial<MemoryThresholds>
    config?: MemoryServiceConfig
    /**
     * Renovación de sesión (F3.5.3): con la memoria encendida, al terminar un turno cuyo contexto estimado pasa de
     * estos tokens, la sesión se reabre sembrada con la memoria y los últimos turnos. Apagada por omisión. Los ajustes
     * guardados con `memory.configure` (F3.5.4) mandan sobre `enabled` y esto.
     */
    renewAtTokens?: number
  }
  /**
   * Actualizaciones automáticas. Apagadas por omisión (las pruebas no salen a la red): `main.ts` las enciende en el
   * paquete salvo `NEXO_UPDATE_CHECK=0`. `port` e `installation` se inyectan en las pruebas.
   */
  update?: {
    enabled?: boolean
    repo?: string
    port?: UpdatePort
    installation?: Installation
    config?: UpdateServiceConfig
  }
  /** Se llama (tras responder) cuando un cliente pide `daemon.shutdown`; por omisión detiene el daemon. */
  onShutdownRequested?: (stop: () => Promise<void>) => void
  terminal?: TerminalServiceConfig
  server?: Partial<
    Pick<
      ServerOptions,
      | 'maxConnections'
      | 'maxMessageBytes'
      | 'authTimeoutMs'
      | 'rate'
      | 'softBufferBytes'
      | 'hardBufferBytes'
      | 'resyncAckMs'
      | 'maxStrikes'
    >
  >
}

export type RunningDaemon = {
  readonly port: number
  readonly token: string
  readonly paths: StatePaths
  readonly bus: EventBusPort
  readonly logger: LoggerPort
  stats(): ServerStats
  /** PID del proceso pty host (solo con `ptyMode: 'host'`); para diagnóstico y pruebas. */
  ptyHostPid(): number | undefined
  /** Mata las terminales, cierra conexiones y borra el descubrimiento. Idempotente. */
  stop(): Promise<void>
}

/** Las terminales no heredan las variables internas de Nexo. */
function childBaseEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('NEXO_')) env[k] = v
  return env
}

export async function startDaemon(options: DaemonOptions = {}): Promise<RunningDaemon> {
  if (options.token !== undefined && options.dev !== true) {
    throw new Error('un token fijo solo se admite en modo desarrollo')
  }
  const redactor = createRedactor()
  const logger = new JsonLogger({
    redactor,
    level: options.logLevel ?? 'info',
    ...(options.logSink === undefined ? {} : { sink: options.logSink }),
  })
  const paths = statePaths(options.stateDir ?? defaultStateDir())
  await ensureStateDir(paths.dir)

  const lock = await acquireLock(paths, async (pid) => {
    if (!isPidAlive(pid)) return false
    const file = await readDaemonFile(paths)
    // Sin `daemon.json` del dueño, está arrancando; con él, se comprueba que responda.
    if (file === undefined || file.pid !== pid) return true
    return probeDaemon(file.port)
  })
  if (!lock.acquired) {
    const file = await readDaemonFile(paths)
    throw new DaemonAlreadyRunningError(lock.holderPid, file?.port)
  }

  const token = options.token ?? generateToken()
  redactor.addSecret(token)
  const credentials = createCredentialStore((secret) => redactor.addSecret(secret))
  const startedAt = new Date().toISOString()
  const bus = new MemoryEventBus((error) =>
    logger.error('fallo en un suscriptor del bus', { error }),
  )
  const ids = new UuidIds()
  const clock = new SystemClock()
  const layout = new LayoutService({ ids, bus })
  const settings = await createSettings()
  const defaultCwd = () => settings.defaultCwd()
  const shell = resolveDefaultShell({ env: process.env, platform: process.platform })
  if (shell.warning !== undefined) logger.warn(shell.warning)
  const ptyMode = options.ptyMode ?? (process.platform === 'win32' ? 'host' : 'direct')
  const hostPort =
    options.pty === undefined && ptyMode === 'host'
      ? new PtyHostPort({ baseEnv: childBaseEnv(), logger })
      : undefined
  const pty = options.pty ?? hostPort ?? new NodePtyPort({ baseEnv: childBaseEnv() })
  logger.info('terminales (PTY)', { mode: options.pty === undefined ? ptyMode : 'inyectado' })
  const terminals = new TerminalService({
    pty,
    bus,
    clock,
    ids,
    panes: layout,
    defaultCwd,
    config: { defaultCommand: { cmd: shell.cmd }, ...options.terminal },
  })
  const acpAgents = new Map(
    effectiveAcpAgents(options.acpAgents ?? []).map((a) => [a.id, a] as const),
  )

  const providers = (options.agentProviders ?? ['claude']).map((p) =>
    typeof p === 'string' ? createProvider(p) : p,
  )
  if (providers.some((p) => p.id === 'fake')) {
    logger.warn('proveedor de agente de prueba activo (fake): no es para uso normal')
  }
  const agentService =
    providers.length === 0
      ? undefined
      : new AgentService({
          providers,
          bus,
          clock,
          ids,
          panes: layout,
          logger,
          defaultCwd,
          isDirectory,
          // La memoria se crea después (necesita las sesiones): se resuelve al usarla.
          memory: {
            newSession: (cwd) => memory.newSession(cwd),
            renewal: (cwd, id, blocks) => memory.renewal(cwd, id, blocks),
            renewAtTokens: () => memory.renewAtTokens(),
          },
          config: { ...options.agents },
        })
  const history =
    providers.length === 0
      ? undefined
      : new HistoryService({
          providers,
          clock,
          logger,
          ...(options.history === undefined ? {} : { config: options.history }),
        })
  const limits =
    providers.length === 0
      ? undefined
      : new UsageLimitsService({
          providers,
          bus,
          clock,
          logger,
          ...(options.limits === undefined ? {} : { config: options.limits }),
        })
  const installation =
    options.update?.installation ??
    detectInstallation({
      platform: process.platform,
      env: process.env,
      execPath: process.execPath,
      bundled: isBundled(import.meta.url),
    })
  const updates = new UpdateService({
    port:
      options.update?.port ??
      new GithubUpdatePort({
        userAgent: `nexo-workspace/${DAEMON_VERSION}`,
        installerDir: installerDir(paths.dir),
        ...(installation.appImagePath === undefined
          ? {}
          : { appImagePath: installation.appImagePath }),
      }),
    bus,
    clock,
    logger,
    enabled: options.update?.enabled ?? false,
    repo: options.update?.repo ?? DEFAULT_UPDATE_REPO,
    currentVersion: DAEMON_VERSION,
    install: installation.kind,
    ...(options.update?.config === undefined ? {} : { config: options.update.config }),
  })
  const companionsDir = resolve(options.companionsDir ?? join(paths.dir, 'companions'))
  const companions = new CompanionService({
    port: createFsCompanionPort({ dir: companionsDir }),
    // La interfaz la enseña (con un botón para copiarla) cuando no hay ninguna mascota.
    dir: companionsDir,
    store: fileCompanionSelection(paths.dir, (reason) =>
      logger.warn('companion-settings.json ignorado', { reason }),
    ),
    bus,
    clock,
    logger,
    ...(options.companionTiming === undefined ? {} : { timing: options.companionTiming }),
  })
  const memory = await createMemory()
  const stopWarmup = watchAgentPanes({
    bus,
    panes: layout,
    provider: providers[0],
    logger,
    defaultCwd,
  })
  const warmLoaded = createWorkspaceWarmer({ layout, provider: providers[0], logger, defaultCwd })
  const workspaces = new WorkspaceService({
    layout,
    terminals,
    ...(agentService === undefined ? {} : { agents: agentService }),
    isDirectory,
  })
  // Raíces del sandbox de archivos: las carpetas de los espacios de trabajo abiertos, leídas en cada llamada. Un
  // espacio sin carpeta trabaja en la predeterminada, que entonces también cuenta.
  const files = new FileService(
    options.files ??
      new FsSandbox({
        roots: () => layout.snapshot().map((w) => w.cwd ?? defaultCwd()),
      }),
  )
  const identity = { version: DAEMON_VERSION, pid: process.pid, startedAt }

  const webRoot =
    options.webRoot === null ? undefined : (options.webRoot ?? defaultWebRoot(import.meta.url))

  async function createSettings(): Promise<SettingsService> {
    const system = systemDefaultCwd(
      options.homeDir === undefined ? undefined : () => options.homeDir as string,
    )
    const saved = await loadSettings(paths.dir, (reason) =>
      logger.warn('settings.json ignorado', { reason }),
    )
    let savedDefaultCwd = saved?.defaultCwd
    if (savedDefaultCwd !== undefined && !(await isDirectory(savedDefaultCwd))) {
      logger.warn('la carpeta predeterminada guardada ya no existe; se usa la del sistema')
      savedDefaultCwd = undefined
    }
    return new SettingsService({
      bus,
      platform: settingsPlatform(),
      systemDefaultCwd: system,
      ...(savedDefaultCwd === undefined ? {} : { savedDefaultCwd }),
      isDirectory,
      onSaveDefaultCwd: (cwd) => saveSettings(paths.dir, { defaultCwd: cwd }),
      onCredentials: (changes) => {
        credentials.apply(changes)
        // Solo los nombres: el valor nunca se registra.
        logger.info('credenciales en memoria actualizadas', { names: Object.keys(changes) })
      },
      logger,
    })
  }

  async function createMemory(): Promise<MemoryService> {
    const m = options.memory ?? {}
    // Lo guardado desde la interfaz (`memory.configure`) manda sobre el entorno.
    const saved = await loadMemorySettings(paths.dir, (reason) =>
      logger.warn('ajustes de memoria guardados ignorados', { reason }),
    )
    const enabled = saved?.enabled ?? m.enabled ?? false
    const renewAtTokens =
      saved?.renewAtTokens === undefined ? m.renewAtTokens : (saved.renewAtTokens ?? undefined)
    const spec = m.summarizer
    let summarizer: SummarizerPort | undefined
    let summarizerLabel: string | undefined
    let pausedReason: string | undefined
    if (spec === undefined) {
      pausedReason = 'falta NEXO_MEMORY_SUMMARIZER (ollama:<modelo> o provider:<id>[:<modelo>])'
    } else if ('summarize' in spec) {
      summarizer = spec
    } else if (spec.kind === 'fake') {
      summarizer = new ScriptedSummarizer()
      if (enabled)
        logger.warn('resumidor de memoria de prueba activo (fake): no es para uso normal')
    } else if (spec.kind === 'ollama') {
      summarizer = new OllamaSummarizer({
        model: spec.model,
        ...(options.ollamaUrl === undefined ? {} : { baseUrl: options.ollamaUrl }),
      })
    } else {
      const provider = providers.find((p) => p.id === spec.id)
      if (provider === undefined) {
        summarizerLabel = `provider:${spec.id}${spec.model === undefined ? '' : `:${spec.model}`}`
        pausedReason = `el proveedor ${spec.id} no está registrado (mira NEXO_AGENT_PROVIDERS)`
      } else {
        // Carpeta neutra y vacía: el resumidor no necesita ver ningún proyecto.
        const cwd = join(paths.dir, 'memory-summarizer')
        try {
          await mkdir(cwd, { recursive: true })
          summarizer = new ProviderSummarizer({
            provider,
            cwd,
            clock,
            logger,
            ...(spec.model === undefined ? {} : { model: spec.model }),
          })
        } catch (error) {
          pausedReason =
            `no se pudo crear la carpeta del resumidor: ${(error as Error).message}`.slice(0, 200)
        }
      }
    }
    const store = new FsMemoryStore({ stateDir: paths.dir, logger, clock })
    const service = new MemoryService({
      store,
      bus,
      clock,
      logger,
      enabled,
      ...(renewAtTokens === undefined ? {} : { renewAtTokens }),
      onSettings: (settings) => saveMemorySettings(paths.dir, settings),
      ...(summarizer === undefined ? {} : { summarizer }),
      ...(summarizerLabel === undefined ? {} : { summarizerLabel }),
      ...(pausedReason === undefined ? {} : { pausedReason }),
      ...(agentService === undefined ? {} : { sessions: agentService }),
      ...(m.thresholds === undefined ? {} : { thresholds: m.thresholds }),
      ...(m.config === undefined ? {} : { config: m.config }),
    })
    if (enabled) {
      logger.info('memoria observacional activada', {
        summarizer: summarizerLabel ?? summarizer?.id ?? null,
        ...(pausedReason === undefined ? {} : { pausedReason }),
      })
    }
    service.start()
    return service
  }

  function createProvider(name: AgentProviderName): AgentProviderPort {
    if (name === 'fake') return new ScriptedAgentProvider()
    const acp = acpAgents.get(name)
    if (acp !== undefined) {
      return createAcpProvider({
        agent: acp,
        env: childBaseEnv(),
        log: (entry) => logger[entry.level](`${acp.id}: ${entry.message}`),
      })
    }
    if (name === 'codex') {
      return createCodexProvider({
        env: childBaseEnv(),
        log: (entry) => logger[entry.level](`codex: ${entry.message}`),
        ...(options.codexExecutable === undefined ? {} : { executable: options.codexExecutable }),
      })
    }
    if (name === 'antigravity') {
      return createAntigravityProvider({
        env: childBaseEnv(),
        log: (entry) => logger[entry.level](`antigravity: ${entry.message}`),
        ...(options.agyExecutable === undefined ? {} : { executable: options.agyExecutable }),
      })
    }
    if (name === 'ollama') {
      return createOllamaProvider({
        ...(options.ollamaUrl === undefined ? {} : { baseUrl: options.ollamaUrl }),
        log: (entry) => logger[entry.level](`ollama: ${entry.message}`),
      })
    }
    if (name !== 'claude') throw new Error(`proveedor de agente desconocido: ${name}`)
    return createClaudeProvider({
      env: childBaseEnv(),
      credentials: credentials.current,
      log: (entry) => logger[entry.level](`claude: ${entry.message}`),
      ...(options.claudeExecutable === undefined
        ? {}
        : { pathToClaudeCodeExecutable: options.claudeExecutable }),
      ...(options.claudeExecutable === undefined && options.resolveClaudeExecutable !== undefined
        ? { resolveExecutable: options.resolveClaudeExecutable }
        : {}),
    })
  }

  const server = new DaemonServer({
    port: options.port ?? 4317,
    token,
    version: DAEMON_VERSION,
    dev: options.dev ?? false,
    webRoot,
    logger,
    bus,
    createDispatcher: (hooks) =>
      createDispatcher({
        logger,
        workspaces,
        terminals,
        ...(agentService === undefined ? {} : { agents: agentService.handlers }),
        memory: memory.handlers,
        files: files.handlers,
        ...(history === undefined ? {} : { history: history.handlers }),
        ...(limits === undefined ? {} : { limits: limits.handlers }),
        companions: companions.handlers,
        settings: settings.handlers,
        updates: updates.handlers,
        snapshot: new WarmingSnapshotService(
          { layout, identity, currentSeq: hooks.currentSeq, exits: () => terminals.exits() },
          warmLoaded,
        ),
        subscribe: hooks.subscribe,
        shutdown: () => {
          // Un respiro para que la respuesta salga antes de cerrar las conexiones.
          const timer = setTimeout(
            () => (options.onShutdownRequested ?? ((s) => void s()))(stop),
            50,
          )
          timer.unref()
        },
      }),
    ...options.server,
  })

  let stopped: Promise<void> | undefined
  const stop = (): Promise<void> => {
    stopped ??= (async () => {
      stopWarmup()
      history?.close()
      limits?.close()
      updates.close()
      companions.close()
      terminals.shutdown()
      await memory
        .stop()
        .catch((error: unknown) => logger.error('fallo al detener la memoria', { error }))
      await agentService
        ?.closeAll()
        .catch((error: unknown) =>
          logger.error('fallo al cerrar las sesiones de agente', { error }),
        )
      hostPort?.dispose()
      await server.close()
      await removeDiscovery(paths).catch(() => {})
      await lock.release().catch(() => {})
      logger.info('daemon detenido')
    })()
    return stopped
  }

  try {
    const requested = options.port ?? 4317
    const port = await server.listen().catch(async (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        if (requested !== 0 && (await probeDaemon(requested))) {
          throw new DaemonAlreadyRunningError((await readDaemonFile(paths))?.pid ?? 0, requested)
        }
        throw new PortInUseError(requested)
      }
      throw error
    })
    await writeDiscovery(paths, token, {
      version: DAEMON_VERSION,
      port,
      pid: process.pid,
      startedAt,
    })
    logger.info('daemon escuchando', { port, stateDir: paths.dir })
    updates.start()
    return {
      port,
      token,
      paths,
      bus,
      logger,
      stats: () => server.stats(),
      ptyHostPid: () => hostPort?.hostPid,
      stop,
    }
  } catch (error) {
    stopWarmup()
    history?.close()
    limits?.close()
    updates.close()
    companions.close()
    terminals.shutdown()
    await memory.stop().catch(() => {})
    await agentService?.closeAll().catch(() => {})
    hostPort?.dispose()
    await server.close().catch(() => {})
    await lock.release().catch(() => {})
    throw error
  }
}
