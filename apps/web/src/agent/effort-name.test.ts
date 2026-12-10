import { describe, expect, it } from 'vitest'
import { effortName } from './Composer.tsx'

describe('effortName', () => {
  it('traduce los esfuerzos conocidos y deja tal cual los demás', () => {
    expect(effortName('low')).not.toBe('low')
    expect(effortName('ultra-nuevo')).toBe('ultra-nuevo')
  })

  it('adversarial: claves del prototipo no sacan funciones ni objetos', () => {
    for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
      expect(effortName(key)).toBe(key)
    }
  })
})
