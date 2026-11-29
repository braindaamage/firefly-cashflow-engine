import { describe, expect, it } from 'vitest'
import { computeProjection, exportItems, ItemSchema, emptyItemsDoc } from '../src/index.js'
import type { BillAdjustmentItem } from '../src/index.js'
import { account, bill, config, data, payment } from './helpers.js'

const TODAY = '2026-11-29'

const emily = () =>
  bill({ id: '10', name: 'Universidad Emily (7 cuotas)', startDate: '2026-10-06', endDate: '2027-04-30', amountMin: 106.14, amountMax: 106.14 })

const adj = (p: Partial<BillAdjustmentItem> = {}): BillAdjustmentItem => ({
  id: 'uni',
  kind: 'billAdjustment',
  status: 'fixed',
  billId: '10',
  from: '2027-09-01',
  until: '2029-04-30',
  amount: 106.14,
  extendsBill: true,
  schedule: [
    { from: '2027-09', to: '2027-09', amount: 458.22 },
    { from: '2027-10', to: '2027-10', amount: 0 },
    { from: '2027-11', to: '2027-11', amount: 212.28 },
    { from: '2028-05', to: '2028-08', amount: 0 },
    { from: '2028-09', to: '2028-09', amount: 458.22 },
    { from: '2028-10', to: '2028-10', amount: 0 },
    { from: '2028-11', to: '2028-11', amount: 212.28 },
  ],
  ...p,
})

const run = (items: BillAdjustmentItem[], extra = {}) =>
  computeProjection({
    today: TODAY,
    data: data({ bills: [emily()], ...extra }),
    config: config({ horizonMonths: 36 }),
    items,
  })

const issues = (item: unknown) => {
  const r = ItemSchema.safeParse(item)
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
}

describe('extendsBill', () => {
  it('real case: two school years in one row', () => {
    const r = run([adj()])
    const row = r.bills.rows.find((x) => x.id === '10')!
    expect(row).toBeDefined()
    const v = (m: string) => row.values[r.months.indexOf(m)]
    const expected: Record<string, number> = {
      '2027-04': 106.14, '2027-05': 0, '2027-06': 0, '2027-07': 0, '2027-08': 0,
      '2027-09': 458.22, '2027-10': 0, '2027-11': 212.28,
      '2027-12': 106.14, '2028-01': 106.14, '2028-02': 106.14, '2028-03': 106.14, '2028-04': 106.14,
      '2028-05': 0, '2028-06': 0, '2028-07': 0, '2028-08': 0,
      '2028-09': 458.22, '2028-10': 0, '2028-11': 212.28,
      '2028-12': 106.14, '2029-01': 106.14, '2029-02': 106.14, '2029-03': 106.14, '2029-04': 106.14,
      '2029-05': 0, '2029-06': 0,
    }
    for (const [m, val] of Object.entries(expected)) expect(v(m), m).toBe(val)
    const oct = row.cells[r.months.indexOf('2027-10')]
    expect(oct).not.toBeNull()
    expect(oct!.itemIds).toEqual(['uni'])
    expect(oct!.scheduleFrom).toEqual(['2027-10'])
    expect(oct!.dates).toEqual(['2027-10-06'])
  })

  it('a bill already ended still gets its row', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({ bills: [{ ...emily(), endDate: '2026-12-31' }] }),
      config: config({ horizonMonths: 36 }),
      items: [adj({ from: '2027-01-01', schedule: undefined })],
    })
    expect(r.bills.rows.find((x) => x.id === '10')).toBeDefined()
  })

  it('without extendsBill nothing is projected after end_date', () => {
    const r = run([adj({ extendsBill: undefined })])
    const row = r.bills.rows.find((x) => x.id === '10')!
    expect(row.values[r.months.indexOf('2027-09')]).toBe(0)
    expect(row.values.slice(r.months.indexOf('2027-05')).every((x) => x === 0)).toBe(true)
  })

  it('a bill without end_date gains nothing from extendsBill', () => {
    const base = computeProjection({ today: TODAY, data: data({ bills: [{ ...emily(), endDate: null }] }), config: config({ horizonMonths: 36 }), items: [] })
    const ext = computeProjection({ today: TODAY, data: data({ bills: [{ ...emily(), endDate: null }] }), config: config({ horizonMonths: 36 }), items: [adj({ schedule: undefined })] })
    expect(ext.bills.rows[0]!.cells.filter(Boolean).length).toBe(base.bills.rows[0]!.cells.filter(Boolean).length)
  })
})

describe('extendsBill: schema', () => {
  it('requires until', () => {
    const { until: _u, schedule: _s, ...rest } = adj()
    expect(issues(rest)).toContainEqual({ path: 'until', message: 'extendsBill requires until' })
    expect(issues({ ...rest, extendsBill: false })).toEqual([])
    expect(issues(adj())).toEqual([])
  })

  it('amount 0 allowed on base and entry, negative rejected', () => {
    expect(issues(adj({ amount: 0, schedule: [{ from: '2027-09', amount: 0 }] }))).toEqual([])
    expect(issues(adj({ amount: -1 })).some((i) => i.path === 'amount')).toBe(true)
    expect(issues(adj({ schedule: [{ from: '2027-09', amount: -1 }] })).some((i) => i.path === 'schedule.0.amount')).toBe(true)
  })

  it('payment amount 0 is still rejected', () => {
    const p = payment({ id: 'p', date: '2027-01-01', amount: 0 })
    expect(issues(p).some((i) => i.path === 'amount')).toBe(true)
  })
})

describe('extendsBill: debts and export', () => {
  it('liability linked to the bill follows the extension', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({
        accounts: [account({ id: 'L', name: 'Matrícula', type: 'liabilities', currentBalance: -1000, pcCurrentBalance: -1000 })],
        bills: [emily()],
      }),
      config: config({ horizonMonths: 36, debtLinks: [{ liabilityId: 'L', billId: '10' }] }),
      items: [adj()],
    })
    const d = r.debts.find((x) => x.id === 'liability:L')!
    expect(d.projectedEndDate).toBe('2029-04-30')
    // Nov-26 (overdue, counted) .. Apr-27: 6 × 106.14 = 636.84 -> 363.16; Sep-27 458.22 -> 0
    expect(d.remaining[r.months.indexOf('2027-04')]).toBe(363.16)
    expect(d.remaining[r.months.indexOf('2027-08')]).toBe(363.16)
    expect(d.remaining[r.months.indexOf('2027-09')]).toBe(0)
    expect(d.payoffMonth).toBe('2027-09')
  })

  it('markdown export marks the adjustment', () => {
    const doc = { ...emptyItemsDoc(), items: [adj()] }
    expect(exportItems(doc, 'markdown')).toContain('(extiende la suscripción)')
  })
})
