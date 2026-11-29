import { describe, expect, it } from 'vitest'
import { compareScenarios, computeMilestones, computeProjection } from '../src/index.js'
import type { ProjectionResult } from '../src/index.js'
import { config, data } from './helpers.js'

type Debt = { id: string; label: string; payoffMonth: string | null; projectedEndDate?: string }
const M = ['2026-12', '2027-01', '2027-02', '2027-03']
function mk(cash: number[], opts: { total?: number[]; net?: number[]; debts?: Debt[] } = {}) {
  return {
    months: M,
    net: opts.net ?? [0, 0, 0, 0],
    debts: (opts.debts ?? []).map((d) => ({ kind: 'liability', ...d })),
    minBeforeIncome: { value: opts.total ?? cash, date: [], incomeDate: [] },
    cashBeforeIncome: { value: cash, date: [] },
  } as unknown as ProjectionResult
}

describe('computeMilestones', () => {
  it('debts in and beyond the horizon, same order', () => {
    const m = computeMilestones(
      mk([1, 1, 1, 1], {
        debts: [
          { id: 'a', label: 'A', payoffMonth: '2027-02' },
          { id: 'b', label: 'B', payoffMonth: null, projectedEndDate: '2029-01-10' },
          { id: 'c', label: 'C', payoffMonth: '2027-06' },
        ],
      }),
    )
    expect(m.debts.map((d) => [d.id, d.beyondHorizon])).toEqual([['a', false], ['b', true], ['c', true]])
    expect(m.debts[1]!.projectedEndDate).toBe('2029-01-10')
    expect(m.debts[0]).not.toHaveProperty('projectedEndDate')
  })

  it('cashPositiveFrom: negative tail gives null', () => {
    expect(computeMilestones(mk([5, 5, -1, -2])).cashPositiveFrom).toBeNull()
  })
  it('cashPositiveFrom: dip in the middle gives the month after the last negative', () => {
    const m = computeMilestones(mk([5, -1, 3, 4], { total: [-1, -1, -1, 2] }))
    expect(m.cashPositiveFrom).toBe('2027-02')
    expect(m.totalPositiveFrom).toBe('2027-03')
  })
  it('cashPositiveFrom: all positive gives months[0]; worstCash is the minimum', () => {
    const m = computeMilestones(mk([5, 0, 3, 4]))
    expect(m.cashPositiveFrom).toBe('2026-12')
    expect(m.worstCash).toEqual({ value: 0, month: '2027-01' })
  })

  it('savings: average after the last payoff', () => {
    const m = computeMilestones(
      mk([1, 1, 1, 1], {
        net: [10, 20, 100, 201],
        debts: [{ id: 'a', label: 'A', payoffMonth: '2027-01' }, { id: 'b', label: 'B', payoffMonth: '2026-12' }],
      }),
    )
    expect(m.savings).toEqual({ monthlyAverage: 150.5, months: 2, fromMonth: '2027-02' })
  })
  it('savings: no debts skips the partial current month', () => {
    const m = computeMilestones(mk([1, 1, 1, 1], { net: [1000, 10, 20, 31] }))
    expect(m.savings).toEqual({ monthlyAverage: 20.33, months: 3, fromMonth: '2027-01' })
  })
  it('savings: null beyond the horizon or without months after the payoff', () => {
    expect(computeMilestones(mk([1, 1, 1, 1], { debts: [{ id: 'a', label: 'A', payoffMonth: null }] })).savings).toBeNull()
    expect(computeMilestones(mk([1, 1, 1, 1], { debts: [{ id: 'a', label: 'A', payoffMonth: '2027-03' }] })).savings).toBeNull()
  })
})

describe('milestones in results', () => {
  const run = () => computeProjection({ today: '2026-11-29', data: data({}), config: config({ horizonMonths: 2 }), items: [] })
  it('computeProjection includes them and compareScenarios repeats them', () => {
    const r = run()
    expect(r.milestones).toEqual(computeMilestones(r))
    const rows = compareScenarios({ name: 'Base', result: r }, [{ id: 'x', name: 'X', result: run() }])
    expect(rows[0]!.milestones).toEqual(r.milestones)
    expect(rows[1]!.milestones).toEqual(r.milestones)
  })
})
