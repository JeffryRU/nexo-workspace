import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FAKE_CODEX } from './providers.ts'
import { Stack } from './stack.ts'

/** Hilos sintéticos del Codex falso (`FAKE_CODEX_THREADS_FILE`) para las pruebas de historial a gran escala. */

export type Thread = Record<string, unknown>

const userItem = (text: string) => ({
  type: 'userMessage',
  id: randomUUID(),
  content: [{ type: 'text', text, text_elements: [] }],
})
const agentItem = (text: string) => ({ type: 'agentMessage', id: randomUUID(), text })

/**
 * Hilo con `turns` turnos (un mensaje del usuario «pregunta N» y una respuesta «respuesta N» cada uno), de hace
 * `minutesAgo` minutos. Los ids son UUID válidos para el adaptador.
 */
export function syntheticThread(opts: {
  cwd: string
  title: string
  minutesAgo: number
  turns: number
}): Thread {
  const turns = Array.from({ length: opts.turns }, (_, i) => ({
    id: randomUUID(),
    status: 'completed',
    items: [userItem(`pregunta ${i + 1}`), agentItem(`respuesta ${i + 1}`)],
  }))
  const updated = Math.floor(Date.now() / 1000) - opts.minutesAgo * 60
  return {
    id: randomUUID(),
    name: opts.title,
    preview: 'pregunta 1',
    cwd: opts.cwd,
    createdAt: updated - 600,
    updatedAt: updated,
    modelProvider: 'openai',
    source: 'cli',
    status: { type: 'notLoaded' },
    turns,
  }
}

export type Seeded = { stack: Stack; dir: string; tmp: string }

/** Daemon real con el Codex falso, `threads` sembrados y un espacio «base» en `dir`. */
export async function startWithThreads(threads: (dir: string) => Thread[]): Promise<Seeded> {
  const tmp = mkdtempSync(join(tmpdir(), 'nexo-e2e-hilos-'))
  const dir = join(tmp, 'proyecto')
  mkdirSync(dir)
  const threadsFile = join(tmp, 'threads.json')
  writeFileSync(threadsFile, JSON.stringify(threads(dir)))
  const stack = await Stack.start({
    NEXO_AGENT_PROVIDERS: 'fake,codex',
    NEXO_CODEX_EXECUTABLE: FAKE_CODEX,
    FAKE_CODEX_THREADS_FILE: threadsFile,
  })
  await stack.json([
    'new',
    '--cwd',
    dir,
    '--name',
    'base',
    '--',
    process.execPath,
    '-e',
    'setInterval(()=>{},1000)',
  ])
  return { stack, dir, tmp }
}
