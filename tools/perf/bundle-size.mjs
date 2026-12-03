// JS inicial de la web: los scripts (y modulepreload) que enlaza index.html, en bytes y gzip. Con `--build`
// compila apps/web antes. Imprime JSON; sale con 1 si el JS inicial supera `--budget-kb` (sin comprimir).
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const dist = join(root, 'apps/web/dist')
const args = process.argv.slice(2)
if (args.includes('--build')) {
  const { build } = await import('vite')
  await build({ root: join(root, 'apps/web'), logLevel: 'warn' })
}
const html = readFileSync(join(dist, 'index.html'), 'utf8')
const initial = [
  ...new Set(
    [...html.matchAll(/<(?:script|link)[^>]*(?:src|href)="([^"]+\.js)"/g)].map((m) =>
      m[1].replace(/^\//, ''),
    ),
  ),
]
const size = (f) => {
  const b = readFileSync(join(dist, f))
  return { file: f, bytes: b.length, gzip: gzipSync(b).length }
}
const sizes = initial.map(size)
const assets = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'))
const out = {
  initialKb: Math.round(sizes.reduce((a, s) => a + s.bytes, 0) / 1024),
  initialGzipKb: Math.round(sizes.reduce((a, s) => a + s.gzip, 0) / 1024),
  initial: sizes,
  chunks: assets.map((f) => size(`assets/${f}`)).sort((a, b) => b.bytes - a.bytes),
}
console.log(JSON.stringify(out, null, 1))
const i = args.indexOf('--budget-kb')
if (i >= 0 && out.initialKb > Number(args[i + 1])) {
  console.error(`JS inicial ${out.initialKb} kB supera el presupuesto de ${args[i + 1]} kB`)
  process.exit(1)
}
