// Host de prueba que anota cada lanzamiento (una línea en NEXO_TEST_LAUNCH_LOG), tarda NEXO_TEST_READY_DELAY_MS en
// anunciarse y se queda vivo hasta que el daemon lo cierra. Sirve para contar cuántos hosts se lanzan.
import { appendFileSync } from 'node:fs'

appendFileSync(process.env.NEXO_TEST_LAUNCH_LOG, `${process.pid}\n`)
process.on('message', (m) => {
  if (m?.t === 'shutdown') process.exit(0)
})
process.on('disconnect', () => process.exit(0))
setTimeout(() => process.send({ t: 'ready' }), Number(process.env.NEXO_TEST_READY_DELAY_MS ?? '0'))
setInterval(() => {}, 1000)
