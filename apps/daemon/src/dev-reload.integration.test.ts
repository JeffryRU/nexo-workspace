import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ClientState, connectWebSocket } from '@nexo/client'
import { afterEach, describe, expect, it } from 'vitest'
import { type RunningDaemon, startDaemon } from './daemon.ts'

// Recarga en desarrollo (tools/dev/daemon-watch.mjs): el daemon se reinicia con el mismo puerto y el mismo token
// (`NEXO_DEV_TOKEN`), así que un cliente que no puede redescubrir el token (el navegador) se reconecta solo.

const TOKEN = 'tokenDeDesarrollo_0123456789-abcdefghijklmnop'
const dirs: string[] = []
const daemons: RunningDaemon[] = []

afterEach(async () => {
  for (const d of daemons.splice(0)) await d.stop()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function start(stateDir: string, port: number, logs: string[]): Promise<RunningDaemon> {
  const daemon = await startDaemon({
    port,
    dev: true,
    token: TOKEN,
    stateDir,
    webRoot: null,
    logLevel: 'debug',
    logSink: (line) => logs.push(line),
  })
  daemons.push(daemon)
  return daemon
}

function waitForState(
  client: { state: ClientState; on(e: 'state', cb: (s: ClientState) => void): () => void },
  wanted: ClientState,
): Promise<void> {
  if (client.state === wanted) return Promise.resolve()
  return new Promise((resolve) => {
    const off = client.on('state', (s) => {
      if (s === wanted) {
        off()
        resolve()
      }
    })
  })
}

describe('daemon de desarrollo con token fijo', () => {
  it('reiniciado en el mismo puerto con el mismo token, el cliente se reconecta sin redescubrir', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'nexo-dev-reload-'))
    dirs.push(stateDir)
    const logs: string[] = []
    const first = await start(stateDir, 0, logs)
    expect(first.token).toBe(TOKEN)
    const port = first.port

    // Igual que el navegador: URL y token fijos, sin descubrimiento en cada reintento.
    const client = await connectWebSocket({
      url: `ws://127.0.0.1:${port}`,
      token: TOKEN,
      client: { reconnect: { baseMs: 20, maxMs: 200 } },
    })
    try {
      const before = await client.call('daemon.info', {})
      await first.stop()
      daemons.splice(daemons.indexOf(first), 1)
      await waitForState(client, 'reconnecting')

      const second = await start(stateDir, port, logs)
      expect(second.port).toBe(port)
      await waitForState(client, 'open')
      const after = await client.call('daemon.info', {})
      expect(after.pid).toBe(before.pid) // mismo proceso de prueba: lo que cambia es la instancia
      expect(after.startedAt).not.toBe(before.startedAt)
    } finally {
      client.close()
    }
    // El token fijo pasa por el redactor como el aleatorio.
    expect(logs.join('\n')).not.toContain(TOKEN)
  })

  it('un token fijo fuera del modo desarrollo se rechaza sin dejar el cerrojo tomado', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'nexo-dev-reload-'))
    dirs.push(stateDir)
    await expect(
      startDaemon({ port: 0, token: TOKEN, stateDir, webRoot: null, logSink: () => {} }),
    ).rejects.toThrow(/modo desarrollo/)
    const ok = await start(stateDir, 0, [])
    expect(ok.token).toBe(TOKEN)
  })
})
