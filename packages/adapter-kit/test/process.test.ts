import { describe, expect, it } from 'vitest'
import { type ExitInfo, spawnTextProcess, type TextProcess } from '../src/process.ts'

function node(script: string, env: Record<string, string | undefined> = process.env): TextProcess {
  return spawnTextProcess({
    command: process.execPath,
    args: ['-e', script],
    cwd: process.cwd(),
    env,
  })
}

function collect(proc: TextProcess) {
  let stdout = ''
  let stderr = ''
  proc.onStdout((t) => {
    stdout += t
  })
  proc.onStderr((t) => {
    stderr += t
  })
  const exit = new Promise<ExitInfo>((resolve) => proc.onExit(resolve))
  return { exit, out: () => stdout, err: () => stderr }
}

/** Espera a que el proceso escriba algo: ya ha arrancado y, si los tenía, instalado sus atendedores de señales. */
function started(proc: TextProcess): Promise<void> {
  return new Promise((resolve) => proc.onStdout(() => resolve()))
}

const POSIX = process.platform !== 'win32'

const ECHO =
  "process.stdin.setEncoding('utf8'); let s=''; process.stdin.on('data', d => { s += d }); process.stdin.on('end', () => { process.stdout.write('eco:' + s); process.stderr.write('fin'); process.exit(3) })"

describe('spawnTextProcess', () => {
  it('escribe en stdin, lo cierra con end y entrega stdout, stderr y el código de salida', async () => {
    const proc = node(ECHO)
    const c = collect(proc)
    proc.write('hola ')
    proc.end('ñandú 😀')
    proc.write('tarde')
    expect(await c.exit).toEqual({ exitCode: 3, signal: null })
    expect(c.out()).toBe('eco:hola ñandú 😀')
    expect(c.err()).toBe('fin')
  })

  it('end sin texto solo cierra stdin', async () => {
    const proc = node(ECHO)
    const c = collect(proc)
    proc.end()
    await c.exit
    expect(c.out()).toBe('eco:')
  })

  it('pasa el entorno sin las variables indefinidas', async () => {
    const proc = node(
      "process.stdout.write(String(process.env.NEXO_KIT_A) + ',' + ('NEXO_KIT_B' in process.env))",
      { ...process.env, NEXO_KIT_A: 'uno', NEXO_KIT_B: undefined },
    )
    const c = collect(proc)
    await c.exit
    expect(c.out()).toBe('uno,false')
  })

  it('onExit tras la salida se llama enseguida, una sola vez por oyente', async () => {
    const proc = node('process.exit(0)')
    const first = await new Promise<ExitInfo>((resolve) => proc.onExit(resolve))
    expect(first).toEqual({ exitCode: 0, signal: null })
    const late: ExitInfo[] = []
    proc.onExit((i) => late.push(i))
    expect(late).toEqual([first])
    expect(() => {
      proc.write('x')
      proc.end('y')
      proc.kill()
      proc.interrupt()
    }).not.toThrow()
  })

  it('un ejecutable inexistente sale con error, sin lanzar', async () => {
    const proc = spawnTextProcess({
      command: 'nexo-kit-no-existe-xyz',
      args: [],
      cwd: process.cwd(),
      env: process.env,
    })
    const info = await new Promise<ExitInfo>((resolve) => proc.onExit(resolve))
    expect(info.exitCode).toBeNull()
    expect(info.error).toBeInstanceOf(Error)
    expect(() => proc.write('x')).not.toThrow()
  })

  it('kill termina un proceso que no lee stdin', async () => {
    const proc = node('setInterval(() => {}, 1000)')
    const c = collect(proc)
    proc.kill(2000)
    proc.kill(2000)
    const info = await c.exit
    expect(info.exitCode === null || info.exitCode !== 0).toBe(true)
  })

  it('interrupt corta el proceso (SIGINT en POSIX, el árbol en Windows) y no se repite', async () => {
    const proc = node("process.stdout.write('listo'); setInterval(() => {}, 1000)")
    const c = collect(proc)
    await started(proc)
    proc.interrupt(5000)
    proc.interrupt(5000)
    const info = await c.exit
    expect(info.exitCode).not.toBe(0)
    if (POSIX) expect(info.signal).toBe('SIGINT')
    expect(() => proc.interrupt()).not.toThrow()
  })

  it('un proceso que no atiende la señal de fin muere al vencer el plazo de gracia', async () => {
    const proc = node(
      "process.on('SIGTERM', () => {}); process.stdout.write('listo'); setInterval(() => {}, 1000)",
    )
    const c = collect(proc)
    await started(proc)
    proc.kill(100)
    const info = await c.exit
    expect(info.exitCode).not.toBe(0)
    if (POSIX) expect(info.signal).toBe('SIGKILL')
    // El plazo vence también tras la salida (en Windows `taskkill /F` ya lo mató): no debe hacer nada ni lanzar.
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
})
