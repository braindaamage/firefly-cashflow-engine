import { describe, expect, it } from 'vitest'
import { computeProjection } from '../src/index.js'
import type { Item } from '../src/index.js'
import { config, data, income } from './helpers.js'

describe('0.16.1 a repeating income dated today is still pending', () => {
  it('salary on the last business day = today counts in the current month (values[0]) and in the plan', () => {
    const items: Item[] = [income({ id: 'salary', date: '2026-11-30', amount: 7000, repeat: { every: 'month', day: 'lastBusinessDay' } })]
    const r = computeProjection({ today: '2026-11-30', data: data({}), config: config({ horizonMonths: 2 }), items })
    const row = r.income.rows.find((x) => x.id === 'salary')!
    expect(row.values[0]).toBe(7000)
    expect(row.plan).toBe(7000)
    expect(row.values[1]).toBe(7000) // Dec 31
    expect(r.income.total[0]).toBe(7000)
  })
})
