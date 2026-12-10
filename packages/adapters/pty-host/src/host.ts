// Proceso «pty host»: único dueño de node-pty. Si el código nativo (ConPTY) se cae, solo muere este proceso.
// Lo lanza el adaptador con `child_process.fork`; habla por IPC (ver protocol.ts). Es solo composición: la lógica
// está en host-handler.ts y se prueba allí.
import process from 'node:process'
import * as nodePty from 'node-pty'
import { createHostHandler } from './host-handler.ts'
import type { HostEvent } from './protocol.ts'

// `process.send` devuelve `false` cuando su cola pasa de 128 KiB y llama al callback al terminar de escribir (o al
// fallar): con eso el control de flujo de host-handler.ts pausa y reanuda las terminales.
function send(event: HostEvent, onSent: () => void): boolean {
  if (!process.connected || process.send === undefined) {
    onSent()
    return true
  }
  try {
    return process.send(event, undefined, undefined, () => onSent())
  } catch {
    // Canal cerrado entre la comprobación y el envío: el evento 'disconnect' termina el proceso.
    onSent()
    return true
  }
}

const handler = createHostHandler({
  platform: process.platform,
  send,
  log: (message) => console.error(`pty-host: ${message}`),
  exit: () => process.exit(0),
  spawnPty: (o) =>
    nodePty.spawn(o.file, o.args, {
      name: o.name,
      cols: o.cols,
      rows: o.rows,
      cwd: o.cwd,
      env: o.env,
      useConptyDll: o.conptyDll,
    }),
})

process.on('message', handler)
// Si el daemon muere o cierra el canal, no quedan terminales huérfanas.
process.on('disconnect', () => process.exit(0))
send({ t: 'ready' }, () => {})
