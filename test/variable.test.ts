import { describe, expect, it } from 'vitest'
import { computeProjection } from '../src/index.js'
import type { CategoryOverrideItem, HistoryTransaction, Item } from '../src/index.js'
import { config, data, tx } from './helpers.js'

const TODAY = '2026-11-15' // November has 30 days → remainingFraction = 0.5
const run = (transactions: HistoryTransaction[], items: Item[] = [], cfg = config({ horizonMonths: 3 })) =>
  computeProjection({ today: TODAY, data: data({ today: TODAY, transactions }), config: cfg, items })

const override = (p: Partial<CategoryOverrideItem> & { id: string; category: string; from: string; amount: number }): CategoryOverrideItem => ({
  kind: 'categoryOverride',
  status: 'fixed',
  currency: 'EUR',
  ...p,
})

describe('variable spending', () => {
  it('mean and median include empty months', () => {
    // History May..Oct (6 months). Supermercado: 600 in May, 0 Jun, 300 Jul, 0 Aug, 300 Sep, 600 Oct.
    const txs = [
      tx({ date: '2026-05-03', amount: 400 }),
      tx({ date: '2026-05-20', amount: 200 }),
      tx({ date: '2026-07-10', amount: 300 }),
      tx({ date: '2026-09-10', amount: 300 }),
      tx({ date: '2026-10-10', amount: 600 }),
      tx({ date: '2026-11-02', amount: 999 }), // current month: not history (actual, overspent → pending 0)
    ]
    const r = run(txs)
    expect(r.meta.historyMonthsUsed).toBe(6)
    expect(r.meta.historyRange).toEqual({ from: '2026-05-01', to: '2026-10-31' })
    const stat = r.categoryStats.find((s) => s.category === 'Supermercado')!
    expect(stat).toEqual({ category: 'Supermercado', mode: 'average', mean: 300, median: 300, monthsWithData: 4 })
    const row = r.variable.rows[0]!
    expect(row.values).toEqual([0, 300, 300, 300])
    expect([row.plan, row.actual]).toEqual([300, 999])
    expect(r.variable.total).toEqual([0, 300, 300, 300])
  })

  it('median with an even count of months and zeros', () => {
    const txs = [tx({ date: '2026-05-03', amount: 100 }), tx({ date: '2026-06-03', amount: 500 })]
    const stat = run(txs).categoryStats[0]!
    // monthly totals [100, 500, 0, 0, 0, 0] → median (0+0)/2
    expect(stat.median).toBe(0)
    expect(stat.mean).toBe(100)
  })

  it('short history is clipped to the first month with movements', () => {
    const txs = [
      tx({ date: '2026-09-05', amount: 100, type: 'deposit', category: null }), // first movement (any type) in September
      tx({ date: '2026-10-05', amount: 200 }),
    ]
    const r = run(txs)
    expect(r.meta.historyMonthsUsed).toBe(2)
    expect(r.meta.historyRange.from).toBe('2026-09-01')
    expect(r.categoryStats[0]!.mean).toBe(100)
    expect(r.categoryStats[0]!.median).toBe(100)
  })

  it('no complete month of history → noHistory and variable 0', () => {
    const r = run([tx({ date: '2026-11-03', amount: 100 })])
    expect(r.meta.historyMonthsUsed).toBe(0)
    expect(r.warnings.some((w) => w.code === 'noHistory')).toBe(true)
    expect(r.variable.total).toEqual([0, 0, 0, 0])
    const empty = run([])
    expect(empty.warnings.some((w) => w.code === 'noHistory')).toBe(true)
  })

  it('excludes bill transactions, excluded categories and debt destinations', () => {
    const txs = [
      tx({ date: '2026-05-03', amount: 600 }),
      tx({ date: '2026-05-04', amount: 6000, billId: '7' }),
      tx({ date: '2026-05-05', amount: 6000, category: 'Impuestos' }),
      tx({ date: '2026-05-06', amount: 6000, destinationType: 'Loan' }),
      tx({ date: '2026-05-07', amount: 6000, destinationType: 'Debt' }),
      tx({ date: '2026-05-08', amount: 6000, destinationType: 'Mortgage' }),
      tx({ date: '2026-05-09', amount: 6000, type: 'deposit' }),
    ]
    const r = run(txs)
    expect(r.variable.total[1]).toBe(100)
    const imp = r.categoryStats.find((s) => s.category === 'Impuestos')!
    expect(imp.mode).toBe('excluded')
    expect(r.variable.rows.map((x) => x.id)).toEqual(['Supermercado'])
  })

  it('null category becomes "(sin categoría)" and rows are ordered by mean desc', () => {
    const txs = [
      tx({ date: '2026-05-03', amount: 60, category: null }),
      tx({ date: '2026-05-03', amount: 600, category: 'Ocio' }),
      tx({ date: '2026-05-03', amount: 120, category: 'Supermercado' }),
    ]
    const r = run(txs)
    expect(r.variable.rows.map((x) => x.label)).toEqual(['Ocio', 'Supermercado', '(sin categoría)'])
  })

  it('subscriptionOnly categories project 0 but keep their stats', () => {
    const r = run([tx({ date: '2026-05-03', amount: 600, category: 'Casa' })])
    expect(r.categoryStats[0]!.mode).toBe('subscriptionOnly')
    expect(r.categoryStats[0]!.mean).toBe(100)
    expect(r.variable.rows).toHaveLength(0)
    expect(r.variable.total).toEqual([0, 0, 0, 0])
  })

  it('override replaces the value in the current month (whole month minus actual) and future months', () => {
    const txs = [tx({ date: '2026-05-03', amount: 600 })]
    const r = run(txs, [override({ id: 'o1', category: 'Supermercado', from: '2026-11', to: '2026-12', amount: 400 })])
    const row = r.variable.rows[0]!
    expect(row.values).toEqual([400, 400, 100, 100])
    expect(row.cells[0]).toEqual({ manual: true, itemIds: ['o1'] })
    expect(row.cells[2]).toBeNull()
  })

  it('override defaults `to` to `from` and works for subscriptionOnly, excluded and unseen categories', () => {
    const r = run(
      [tx({ date: '2026-05-03', amount: 600, category: 'Casa' })],
      [
        override({ id: 'o-casa', category: 'Casa', from: '2027-01', amount: 50 }),
        override({ id: 'o-imp', category: 'Impuestos', from: '2026-12', amount: 70, status: 'estimated' }),
        override({ id: 'o-new', category: 'Regalos', from: '2026-12', to: '2027-02', amount: 30 }),
      ],
    )
    const byId = Object.fromEntries(r.variable.rows.map((x) => [x.id, x]))
    expect(byId['Casa']!.values).toEqual([0, 0, 50, 0])
    expect(byId['Impuestos']!.values).toEqual([0, 70, 0, 0])
    expect(byId['Impuestos']!.cells[1]).toEqual({ manual: true, estimated: true, itemIds: ['o-imp'] })
    expect(byId['Regalos']!.values).toEqual([0, 30, 30, 30])
  })

  it('overlapping overrides: the latest `from` wins; override to 0 removes spending', () => {
    const r = run(
      [tx({ date: '2026-05-03', amount: 600 })],
      [
        override({ id: 'o-a', category: 'Supermercado', from: '2026-11', to: '2027-02', amount: 200 }),
        override({ id: 'o-b', category: 'Supermercado', from: '2027-01', to: '2027-01', amount: 0 }),
      ],
    )
    expect(r.variable.rows[0]!.values).toEqual([200, 200, 0, 200])
  })

  it('uses pcAmount for foreign transactions and ignores those without rate', () => {
    const r = run([
      tx({ date: '2026-05-03', amount: 1000, currency: 'USD', pcAmount: 600 }),
      tx({ date: '2026-05-04', amount: 5000, currency: 'CLP' }),
    ])
    expect(r.categoryStats[0]!.mean).toBe(100)
    expect(r.warnings.filter((w) => w.code === 'missingRate').map((w) => w.currency)).toEqual(['CLP'])
  })

  it('last day of the month: pending is plan − actual (no day fraction)', () => {
    const r = computeProjection({
      today: '2026-11-30',
      data: data({ transactions: [tx({ date: '2026-05-03', amount: 600 })] }),
      config: config({ horizonMonths: 1 }),
      items: [],
    })
    expect(r.variable.total).toEqual([100, 100])
  })
})
