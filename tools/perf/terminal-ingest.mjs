// Ingesta de salida de terminal en el daemon (TerminalService con el arnés de testkit: PTY falso y reloj manual):
// MB/s desde `onData` hasta los eventos `terminal.output`, por tipo de texto. Imprime una línea por caso.
// Uso: node tools/perf/terminal-ingest.mjs [--mb 64] [--reps 5]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

// testkit usa sintaxis que Node no sabe quitar (solo tipos): se empaqueta con esbuild, sin minificar.
const root = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const out = mkdtempSync(join(tmpdir(), 'nexo-ingest-'))
await build({
  entryPoints: [join(root, 'packages/testkit/src/index.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: join(out, 'testkit.mjs'),
  logLevel: 'error',
})
const { bootHarness } = await import(pathToFileURL(join(out, 'testkit.mjs')).href)
rmSync(out, { recursive: true, force: true })

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(name)
  const value = i === -1 ? Number.NaN : Number(args[i + 1])
  return Number.isFinite(value) && value > 0 ? value : fallback
}
const totalMB = flag('--mb', 64)
const reps = flag('--reps', 5)

const sized = (text, units) =>
  `${text.repeat(Math.ceil(units / text.length)).slice(0, units - 1)}\n`
const cases = {
  ascii: sized('x', 4096),
  'ascii con ANSI': sized('\x1b[32mok\x1b[0m compilando src/modulo.ts ... ', 4096),
  'mixto (una ñ por línea)': sized(
    'línea de registro con un acento, más o menos larga 0123456789\n',
    4096,
  ),
  'solo ñ': sized('ñ', 2048),
}

for (const [name, piece] of Object.entries(cases)) {
  const bytes = Buffer.byteLength(piece)
  const n = Math.ceil((totalMB * 1024 * 1024) / bytes)
  const rates = []
  for (let rep = 0; rep < reps; rep++) {
    const t = await bootHarness()
    const { proc } = await t.spawn()
    const start = performance.now()
    for (let i = 0; i < n; i++) {
      proc.emitData(piece)
      if (i % 16 === 15) t.clock.advance(8)
    }
    t.clock.advance(8)
    const seconds = (performance.now() - start) / 1000
    rates.push((n * bytes) / 1024 / 1024 / seconds)
  }
  rates.sort((a, b) => b - a)
  const median = rates[Math.floor(rates.length / 2)]
  console.log(
    `${name.padEnd(26)} ${rates[0].toFixed(0).padStart(6)} MB/s mejor  ${median.toFixed(0).padStart(6)} MB/s mediana`,
  )
}
