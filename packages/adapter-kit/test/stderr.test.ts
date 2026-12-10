import { describe, expect, it } from 'vitest'
import { createSecretRedactor } from '../src/redact.ts'
import { type LogEntry, StderrTail } from '../src/stderr.ts'

const SECRET = 'sk-secreto-muy-largo-123456'

function setup(options: { maxChars?: number; maxLoggedLines?: number } = {}) {
  const logs: LogEntry[] = []
  const redactor = createSecretRedactor({ API_KEY: SECRET })
  const tail = new StderrTail({
    redact: (t) => redactor.redact(t),
    log: (e) => logs.push(e),
    ...options,
  })
  return { tail, logs }
}

describe('StderrTail', () => {
  it('guarda el final redactado y lleva cada línea no vacía al log como debug', () => {
    const { tail, logs } = setup()
    tail.push(`  primera\n\nclave ${SECRET}\n`)
    tail.push('  última  ')
    expect(tail.text()).toBe('primera\n\nclave [REDACTED]\n  última')
    expect(logs).toEqual([
      { level: 'debug', message: 'stderr: primera' },
      { level: 'debug', message: 'stderr: clave [REDACTED]' },
      { level: 'debug', message: 'stderr: última' },
    ])
    expect(JSON.stringify(logs)).not.toContain(SECRET)
  })

  it('el final queda acotado y el log deja de crecer pasado el tope de líneas', () => {
    const { tail, logs } = setup({ maxChars: 10, maxLoggedLines: 2 })
    tail.push('a\nb\nc\n')
    tail.push('0123456789ABCDEF')
    expect(tail.text()).toBe('6789ABCDEF')
    expect(logs.map((l) => l.message)).toEqual(['stderr: a', 'stderr: b'])
  })

  it('una línea enorme sale recortada al log', () => {
    const { tail, logs } = setup()
    tail.push('x'.repeat(10_000))
    expect(logs[0]?.message.length).toBeLessThanOrEqual('stderr: '.length + 500)
    expect(tail.text()).toHaveLength(4096)
  })

  it('sin nada en stderr el final está vacío', () => {
    const { tail, logs } = setup()
    tail.push('\n \n')
    expect(tail.text()).toBe('')
    expect(logs).toEqual([])
  })
})
