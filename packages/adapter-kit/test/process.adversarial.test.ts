import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { type ExitInfo, spawnTextProcess, type TextProcess } from '../src/process.ts'

const POSIX = process.platform !== 'win32'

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

/**
 * Un hijo que lanza un nieto (en su mismo grupo), imprime su pid y se queda vivo. `grandchild` es el código del nieto;
 * `child` se añade al del hijo (p. ej. qué hace al recibir una señal).
 */
async function launchTree(opts: { grandchild: string; child?: string; inheritPipes?: boolean }) {
  const script = [
    "const { spawn } = require('node:child_process')",
    `const g = spawn(process.execPath, ['-e', ${JSON.stringify(opts.grandchild)}], { stdio: ${opts.inheritPipes === true ? "'inherit'" : "'ignore'"} })`,
    "process.stdout.write('nieto:' + g.pid + '\\n')",
    opts.child ?? '',
    'setInterval(() => {}, 1000)',
  ].join(';')
  const proc = spawnTextProcess({
    command: process.execPath,
    args: ['-e', script],
    cwd: process.cwd(),
    env: process.env,
  })
  let out = ''
  proc.onStdout((t) => {
    out += t
  })
  let exitedAt = 0
  const exited = new Promise<ExitInfo>((resolve) =>
    proc.onExit((info) => {
      exitedAt = Date.now()
      resolve(info)
    }),
  )
  expect(await until(() => /nieto:\d+/.test(out), 10_000)).toBe(true)
  const pid = Number(/nieto:(\d+)/.exec(out)?.[1])
  expect(alive(pid)).toBe(true)
  return { proc, pid, exited, exitedAt: () => exitedAt, output: () => out }
}

const LIVES = 'setInterval(() => {}, 1000)'
const IGNORES_TERM = "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"
const IGNORES_INT_AND_TERM =
  "process.on('SIGINT', () => {}); process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"

describe.skipIf(!POSIX)('spawnTextProcess adversarial: árbol de procesos (POSIX)', () => {
  it('kill termina también los comandos que lanzó el agente', async () => {
    const { proc, pid, exited } = await launchTree({ grandchild: LIVES })
    proc.kill(2000)
    await exited
    expect(await until(() => !alive(pid), 5000)).toBe(true)
  })

  it('un nieto que ignora SIGTERM muere con el SIGKILL al grupo aunque el hijo ya haya salido', async () => {
    const { proc, pid, exited } = await launchTree({
      grandchild: IGNORES_TERM,
      child: "process.on('SIGTERM', () => process.exit(0))",
    })
    proc.kill(300)
    await exited
    expect(await until(() => !alive(pid), 5000)).toBe(true)
  })

  it('interrupt manda SIGINT al grupo y, si nadie para, lo mata pasado el plazo', async () => {
    const { proc, pid, exited } = await launchTree({
      grandchild: IGNORES_INT_AND_TERM,
      child: "process.on('SIGINT', () => process.stdout.write('sigint\\n'))",
    })
    const start = Date.now()
    proc.interrupt(300)
    proc.interrupt(300)
    const info = await exited
    expect(info.signal).toBe('SIGKILL')
    expect(Date.now() - start).toBeGreaterThanOrEqual(250)
    expect(await until(() => !alive(pid), 5000)).toBe(true)
  })

  it('kill tras un interrupt que nadie atiende manda SIGTERM al grupo', async () => {
    const { proc, pid, exited } = await launchTree({
      grandchild: LIVES,
      child: "process.on('SIGINT', () => {})",
    })
    proc.interrupt(5000)
    proc.kill(5000)
    const info = await exited
    expect(info.signal).toBe('SIGTERM')
    expect(await until(() => !alive(pid), 5000)).toBe(true)
  })

  it('un nieto que conserva las tuberías no retrasa para siempre la salida', async () => {
    const { proc, pid, exited, exitedAt, output } = await launchTree({
      // El nieto avisa cuando ya ignora SIGTERM: antes, la señal lo mataría al arrancar.
      grandchild: `${IGNORES_TERM}; process.stdout.write('nieto listo\\n')`,
      child: "process.on('SIGTERM', () => process.exit(0))",
      inheritPipes: true,
    })
    expect(await until(() => output().includes('nieto listo'), 10_000)).toBe(true)
    const start = Date.now()
    proc.kill(60_000)
    const info = await exited
    // 'close' no llega (el nieto tiene stdout abierto): sale por 'exit' tras su margen de 500 ms.
    expect(info).toEqual({ exitCode: 0, signal: null })
    expect(exitedAt() - start).toBeGreaterThanOrEqual(400)
    expect(alive(pid)).toBe(true)
    process.kill(pid, 'SIGKILL')
  })
})

describe('spawnTextProcess adversarial: entrada y salida', () => {
  it('una escritura enorme por stdin llega entera', async () => {
    const proc = spawnTextProcess({
      command: process.execPath,
      args: [
        '-e',
        "let n = 0; process.stdin.on('data', d => { n += d.length }); process.stdin.on('end', () => process.stdout.write(String(n)))",
      ],
      cwd: process.cwd(),
      env: process.env,
    })
    let out = ''
    proc.onStdout((t) => {
      out += t
    })
    const exited = new Promise<ExitInfo>((resolve) => proc.onExit(resolve))
    const big = 'x'.repeat(8 * 1024 * 1024)
    proc.write(big)
    proc.end()
    await exited
    expect(out).toBe(String(big.length))
  })

  it('un proceso que cierra stdin antes de tiempo no rompe las escrituras', async () => {
    const proc: TextProcess = spawnTextProcess({
      command: process.execPath,
      args: ['-e', 'process.stdin.destroy(); setTimeout(() => {}, 300)'],
      cwd: process.cwd(),
      env: process.env,
    })
    const exited = new Promise<ExitInfo>((resolve) => proc.onExit(resolve))
    for (let i = 0; i < 50; i++) proc.write('x'.repeat(64 * 1024))
    expect((await exited).exitCode).toBe(0)
  })

  it('stdout con UTF-8 partido entre trozos se reconstruye', async () => {
    const proc = spawnTextProcess({
      command: process.execPath,
      args: [
        '-e',
        "const b = Buffer.from('ñ😀', 'utf8'); let i = 0; const t = setInterval(() => { if (i >= b.length) { clearInterval(t); return } process.stdout.write(b.subarray(i, i + 1)); i++ }, 5)",
      ],
      cwd: process.cwd(),
      env: process.env,
    })
    let out = ''
    proc.onStdout((t) => {
      out += t
    })
    await new Promise<ExitInfo>((resolve) => proc.onExit(resolve))
    expect(out).toBe('ñ😀')
  })
})
