import { describe, expect, it } from 'vitest'
import { parseHealth } from './health'

describe('parseHealth', () => {
  it('maps the snake_case payload', () => {
    const health = parseHealth({
      status: 'ok',
      database: 'ok',
      embedding_model: 'intfloat/multilingual-e5-small',
      kafka: 'error',
    })

    expect(health).toEqual({
      status: 'ok',
      database: 'ok',
      embeddingModel: 'intfloat/multilingual-e5-small',
      kafka: 'error',
    })
  })

  it('rejects non-object payloads', () => {
    expect(() => parseHealth(null)).toThrow()
    expect(() => parseHealth('ok')).toThrow()
  })

  it('rejects missing fields', () => {
    expect(() => parseHealth({ status: 'ok' })).toThrow()
  })
})
