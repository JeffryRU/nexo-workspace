import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { spawnAgyProcess } from '../src/process.ts'

// Un hijo que lanza un nieto (en su mismo grupo) e imprime el pid del nieto. Con `ignoreTerm` el nieto ignora SIGTERM
// y el hijo sale en cuanto lo recibe: el caso en que solo el SIGKILL al grupo limpia.
function script(ignoreTerm: boolean): string {
  const grandchild = ignoreTerm
    ? "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"
    : 'setInterval(()=>{},1000)'
  return [
    "const { spawn } = require('node:child_process')",
    `const g = spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: 'ignore' })`,
    "process.stdout.write('nieto:' + g.pid + '\\n')",
    ignoreTerm ? "process.on('SIGTERM', () => process.exit(0))" : '',
    'setInterval(() => {}, 1000)',
  ].join(';')
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(check: () => boolean, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await sleep(25)
  }
  return check()
}

async function launchTree(ignoreTerm: boolean) {
  const proc = spawnAgyProcess({
    command: { command: process.execPath, args: ['-e', script(ignoreTerm)] },
    args: [],
    cwd: process.cwd(),
    env: process.env,
  })
  let out = ''
  proc.onStdout((t) => {
    out += t
  })
  const exited = new Promise<void>((r) => proc.onExit(() => r()))
  expect(await until(() => /nieto:\d+/.test(out), 10_000)).toBe(true)
  const pid = Number(/nieto:(\d+)/.exec(out)?.[1])
  expect(alive(pid)).toBe(true)
  return { proc, pid, exited }
}

describe.skipIf(process.platform === 'win32')(
  'antigravity: cerrar no deja nietos huérfanos (POSIX)',
  () => {
    it('kill termina también los comandos que lanzó el agente', async () => {
      const { proc, pid, exited } = await launchTree(false)
      proc.kill(2000)
      await exited
      expect(await until(() => !alive(pid), 5000)).toBe(true)
    })

    it('un nieto que ignora SIGTERM muere con el SIGKILL al grupo aunque el hijo ya haya salido', async () => {
      const { proc, pid, exited } = await launchTree(true)
      proc.kill(300)
      await exited
      expect(await until(() => !alive(pid), 5000)).toBe(true)
    })
  },
)
