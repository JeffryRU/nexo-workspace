import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  compareVersions,
  isAllowedGithubUrl,
  isNewerVersion,
  parseSha256Sums,
  parseVersion,
} from './update-rules.ts'

const num = fc.integer({ min: 0, max: 999 })
const ident = fc.oneof(num.map(String), fc.stringMatching(/^[A-Za-z][A-Za-z0-9-]{0,6}$/))
const version = fc
  .tuple(num, num, num, fc.array(ident, { maxLength: 3 }))
  .map(([a, b, c, pre]) => `${a}.${b}.${c}${pre.length === 0 ? '' : `-${pre.join('.')}`}`)

describe('propiedades de las versiones', () => {
  it('toda versión generada se parsea', () => {
    fc.assert(fc.property(version, (v) => parseVersion(v) !== undefined))
  })

  it('la comparación es antisimétrica y reflexiva', () => {
    fc.assert(
      fc.property(version, version, (a, b) => {
        expect(compareVersions(a, a)).toBe(0)
        expect(compareVersions(a, b)).toBe(-compareVersions(b, a) || 0)
      }),
    )
  })

  it('la comparación es transitiva (ordenar es estable)', () => {
    fc.assert(
      fc.property(fc.array(version, { minLength: 3, maxLength: 12 }), (list) => {
        const sorted = [...list].sort(compareVersions)
        for (let i = 0; i + 1 < sorted.length; i++) {
          expect(compareVersions(sorted[i] as string, sorted[i + 1] as string)).toBeLessThanOrEqual(
            0,
          )
        }
      }),
    )
  })

  it('subir major, minor o patch siempre es más nuevo; nunca se considera nuevo bajar', () => {
    fc.assert(
      fc.property(num, num, num, fc.integer({ min: 0, max: 2 }), (a, b, c, which) => {
        const base = `${a}.${b}.${c}`
        const up =
          which === 0 ? `${a + 1}.0.0` : which === 1 ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`
        expect(isNewerVersion(up, base)).toBe(true)
        expect(isNewerVersion(base, up)).toBe(false)
      }),
    )
  })

  it('cualquier texto que no es versión nunca es "más nuevo"', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (s) => {
        if (parseVersion(s) === undefined) expect(isNewerVersion(s, '0.0.0')).toBe(false)
      }),
    )
  })
})

describe('propiedades de SHA256SUMS', () => {
  const hex = fc.stringMatching(/^[0-9a-f]{64}$/)
  const name = fc.stringMatching(/^[A-Za-z0-9._-]{1,40}$/)
  it('ida y vuelta: lo que se escribe con sha256sum se lee igual', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(name, hex), { selector: ([n]) => n, maxLength: 20 }),
        (rows) => {
          const text = rows.map(([n, h]) => `${h}  ${n}`).join('\n')
          const sums = parseSha256Sums(text)
          expect(sums.size).toBe(rows.length)
          for (const [n, h] of rows) expect(sums.get(n)).toBe(h)
        },
      ),
    )
  })

  it('nunca lanza nada que no sea Error ni devuelve hashes mal formados', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), (text) => {
        try {
          for (const h of parseSha256Sums(text).values()) expect(h).toMatch(/^[0-9a-f]{64}$/)
        } catch (error) {
          expect(error).toBeInstanceOf(Error)
        }
      }),
    )
  })
})

describe('propiedades de las URLs', () => {
  it('ningún esquema distinto de https pasa', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('http', 'ftp', 'file', 'javascript', 'data', 'ws'),
        fc.string(),
        (scheme, rest) => {
          expect(isAllowedGithubUrl(`${scheme}://github.com/${rest}`)).toBe(false)
        },
      ),
    )
  })

  it('un host fuera de la lista nunca pasa, aunque contenga github.com', () => {
    fc.assert(
      fc.property(fc.domain(), (host) => {
        const allowed = [
          'api.github.com',
          'github.com',
          'objects.githubusercontent.com',
          'release-assets.githubusercontent.com',
          'github-releases.githubusercontent.com',
        ]
        if (!allowed.includes(host.toLowerCase())) {
          expect(isAllowedGithubUrl(`https://${host}/github.com/x`)).toBe(false)
          expect(isAllowedGithubUrl(`https://${host}.github.com.evil/x`)).toBe(false)
        }
      }),
    )
  })
})
