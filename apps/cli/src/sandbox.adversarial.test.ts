import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isAlive, Sandbox, waitUntil } from './test-helpers.ts'

// Un «daemon» de mentira: un proceso que no termina solo; con `ignoreTerm` tampoco con SIGTERM.
function fakeDaemon(ignoreTerm: boolean): number {
  const code = ignoreTerm
    ? "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"
    : 'setInterval(()=>{},1000)'
  const child = spawn(process.execPath, ['-e', code], { stdio: 'ignore', detached: true })
  child.unref()
  if (child.pid === undefined) throw new Error('no arrancó')
  return child.pid
}

describe('Sandbox.cleanup (adversarial): no deja daemons vivos', () => {
  it('mata al dueño del cerrojo aunque aún no haya daemon.json', async () => {
    const sb = await Sandbox.create()
    const pid = fakeDaemon(false)
    await writeFile(join(sb.dir, 'daemon.lock'), `${pid}:abc123`)
    await Sandbox.cleanupAll()
    await waitUntil(async () => !isAlive(pid) || undefined, 5000)
    expect(isAlive(pid)).toBe(false)
    expect(existsSync(sb.dir)).toBe(false)
  })

  it('uno que ignora SIGTERM acaba con SIGKILL; daemon.json y cerrojo basura no rompen nada', async () => {
    const sb = await Sandbox.create()
    const other = await Sandbox.create()
    const pid = fakeDaemon(true)
    await writeFile(join(sb.dir, 'daemon.json'), JSON.stringify({ pid }))
    await writeFile(join(other.dir, 'daemon.json'), '{ esto no es json')
    await writeFile(join(other.dir, 'daemon.lock'), 'NaN:-1')
    await Sandbox.cleanupAll()
    await waitUntil(async () => !isAlive(pid) || undefined, 5000)
    expect(isAlive(pid)).toBe(false)
    expect(existsSync(sb.dir) || existsSync(other.dir)).toBe(false)
  })

  it('nunca se señala a sí mismo aunque el cerrojo diga su pid', async () => {
    const sb = await Sandbox.create()
    await writeFile(join(sb.dir, 'daemon.lock'), `${process.pid}:yo`)
    expect(await sb.daemonPids()).toEqual([])
    await Sandbox.cleanupAll()
  })
})
