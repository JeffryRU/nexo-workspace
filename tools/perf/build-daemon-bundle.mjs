// Empaqueta con esbuild igual que el paquete de ejecución (`tools/package/build-bundle.mjs`) pero solo los bundles
// JS, en una carpeta de caché dentro de node_modules de pty-node (así `node-pty` se resuelve sin construir el paquete
// entero). Imprime la ruta del daemon:
//   node tools/perf/measure-startup.mjs --daemon "$(node tools/perf/build-daemon-bundle.mjs)"
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleEntries } from '../package/build-bundle.mjs'

const root = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const out = join(root, 'packages/adapters/pty-node/node_modules/.cache/nexo-perf-bundle')
await rm(out, { recursive: true, force: true })
await bundleEntries(root, out)
console.log(join(out, 'daemon/daemon.mjs'))
