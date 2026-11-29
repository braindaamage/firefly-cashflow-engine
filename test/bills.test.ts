import { describe, expect, it } from 'vitest'
import { billOccurrences, computeProjection } from '../src/index.js'
import type { BillAdjustmentItem, Item } from '../src/index.js'
import { bill, config, data } from './helpers.js'

const TODAY = '2026-11-29'
const run = (bills: ReturnType<typeof bill>[], items: Item[] = [], extra: Partial<Parameters<typeof computeProjection>[0]> = {}) =>
  computeProjection({ today: TODAY, data: data({ bills }), config: config({ horizonMonths: 12 }), items, ...extra })

describe('billOccurrences', () => {
  it('monthly on day 31 clamps to short months without carrying the clamp', () => {
    const occ = billOccurrences(bill({ id: '1', startDate: '2026-01-31' }), '2026-01-01', '2026-05-31')
    expect(occ).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'])
  })

  it('quarterly, half-year and yearly', () => {
    expect(billOccurrences(bill({ id: '1', startDate: '2026-01-15', repeatFreq: 'quarterly' }), '2026-01-01', '2026-12-31')).toEqual([
      '2026-01-15',
      '2026-04-15',
      '2026-07-15',
      '2026-10-15',
    ])
    expect(billOccurrences(bill({ id: '1', startDate: '2025-08-31', repeatFreq: 'half-year' }), '2026-01-01', '2027-12-31')).toEqual([
      '2026-02-28',
      '2026-08-31',
      '2027-02-28',
      '2027-08-31',
    ])
    expect(billOccurrences(bill({ id: '1', startDate: '2024-02-29', repeatFreq: 'yearly' }), '2025-01-01', '2028-12-31')).toEqual([
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ])
  })

  it('skip 1 means every other period (monthly and weekly)', () => {
    expect(billOccurrences(bill({ id: '1', startDate: '2026-01-10', skip: 1 }), '2026-01-01', '2026-08-31')).toEqual([
      '2026-01-10',
      '2026-03-10',
      '2026-05-10',
      '2026-07-10',
    ])
    expect(billOccurrences(bill({ id: '1', startDate: '2026-11-02', repeatFreq: 'weekly', skip: 1 }), '2026-11-01', '2026-12-31')).toEqual([
      '2026-11-02',
      '2026-11-16',
      '2026-11-30',
      '2026-12-14',
      '2026-12-28',
    ])
  })

  it('starts from a far start date without losing the cadence', () => {
    const occ = billOccurrences(bill({ id: '1', startDate: '2010-03-31', repeatFreq: 'quarterly' }), '2026-11-01', '2027-06-30')
    expect(occ).toEqual(['2026-12-31', '2027-03-31', '2027-06-30'])
    const daily = billOccurrences(bill({ id: '1', startDate: '2015-01-01', repeatFreq: 'daily' }), '2026-11-28', '2026-11-30')
    expect(daily).toEqual(['2026-11-28', '2026-11-29', '2026-11-30'])
  })

  it('end_date cuts occurrences; unknown frequency yields none', () => {
    expect(billOccurrences(bill({ id: '1', startDate: '2026-01-05', endDate: '2026-03-05' }), '2026-01-01', '2026-12-31')).toEqual([
      '2026-01-05',
      '2026-02-05',
      '2026-03-05',
    ])
    expect(billOccurrences(bill({ id: '1', repeatFreq: 'fortnightly' }), '2026-01-01', '2026-12-31')).toEqual([])
  })
})

describe('bills in the projection', () => {
  it('projects 13 months with occurrences after today only', () => {
    const r = run([bill({ id: '1', startDate: '2026-01-31', amountMin: 10, amountMax: 20 })])
    expect(r.months).toHaveLength(13)
    expect(r.months[0]).toBe('2026-11')
    expect(r.months[12]).toBe('2027-11')
    const row = r.bills.rows[0]!
    expect(row.values[0]).toBe(15) // 2026-11-30 > today
    expect(row.values[1]).toBe(15)
    expect(row.cells[3]!.dates).toEqual(['2027-02-28'])
    expect(r.bills.total.every((v) => v === 15)).toBe(true)
  })

  it('a current-month occurrence already due and unpaid stays in the current month with overdueBill', () => {
    const r = run([bill({ id: '1', startDate: '2026-01-28' })])
    expect(r.bills.rows[0]!.values[0]).toBe(10)
    expect(r.bills.rows[0]!.cells[0]!.dates).toEqual(['2026-11-28'])
    expect(r.bills.rows[0]!.values[1]).toBe(10)
    expect(r.warnings.filter((w) => w.code === 'overdueBill').map((w) => w.itemId)).toEqual(['1'])
  })

  it('occurrences of previous months are never projected', () => {
    const r = run([bill({ id: '1', startDate: '2026-01-28', paidDatesThisMonth: ['2026-11-28'] })])
    expect(r.bills.rows[0]!.values[0]).toBe(0)
    expect(r.warnings.some((w) => w.code === 'overdueBill')).toBe(false)
  })

  it('already paid this month discounts the current-month occurrence', () => {
    const r = run([bill({ id: '1', startDate: '2026-01-30', paidDatesThisMonth: ['2026-11-27'] })])
    expect(r.bills.rows[0]!.values[0]).toBe(0)
    expect(r.bills.rows[0]!.values[1]).toBe(10)
  })

  it('weekly bill paid twice this month projects the unpaid ones (overdue and future)', () => {
    const r = computeProjection({
      today: '2026-11-20',
      data: data({ bills: [bill({ id: '1', startDate: '2026-11-03', repeatFreq: 'weekly', paidDatesThisMonth: ['2026-11-03', '2026-11-10'] })] }),
      config: config({ horizonMonths: 1 }),
      items: [],
    })
    expect(r.bills.rows[0]!.cells[0]!.dates).toEqual(['2026-11-17', '2026-11-24'])
  })

  it('end_date cuts the projection and extension_date does not', () => {
    const r = run([bill({ id: '1', startDate: '2026-01-15', endDate: '2027-02-15', extensionDate: '2026-12-01' })])
    const v = r.bills.rows[0]!.values
    expect(v.slice(0, 5)).toEqual([10, 10, 10, 10, 0])
    expect(sumOf(v)).toBe(40)
  })

  it('inactive bills are ignored', () => {
    const r = run([bill({ id: '1', active: false })])
    expect(r.bills.rows).toHaveLength(0)
    expect(r.bills.total.every((v) => v === 0)).toBe(true)
  })

  it('uses pc amounts when present, else converts the average', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({
        bills: [
          bill({ id: '1', currency: 'USD', amountMin: 10, amountMax: 10, pcAmountMin: 9, pcAmountMax: 11 }),
          bill({ id: '2', currency: 'CLP', amountMin: 10000, amountMax: 10000 }),
        ],
        ratesUsed: { CLP: { factor: 0.001, date: '2026-11-28', source: 'firefly' } },
      }),
      config: config({ horizonMonths: 2 }),
      items: [],
    })
    expect(r.bills.rows.find((x) => x.id === '1')!.values[1]).toBe(10)
    expect(r.bills.rows.find((x) => x.id === '2')!.values[1]).toBe(10)
    expect(r.bills.rows.find((x) => x.id === '2')!.currency).toBe('CLP')
  })

  it('billAdjustment with range follows rangeMode and the latest `from` wins', () => {
    const adj = (p: Partial<BillAdjustmentItem> & { id: string; from: string; amount: number }): BillAdjustmentItem => ({
      kind: 'billAdjustment',
      status: 'fixed',
      billId: '1',
      ...p,
    })
    const items: Item[] = [
      adj({ id: 'a-old', from: '2026-12-01', amount: 20 }),
      adj({ id: 'a-new', from: '2027-02-01', amount: 30, range: { min: 25, max: 45 }, status: 'estimated' }),
      adj({ id: 'a-bounded', from: '2027-04-01', until: '2027-04-30', amount: 50, provisional: true }),
    ]
    const b = [bill({ id: '1', startDate: '2026-01-10' })]
    const mid = run(b, items)
    const row = mid.bills.rows[0]!
    expect(row.values.slice(0, 7)).toEqual([10, 20, 20, 35, 35, 50, 35])
    expect(row.cells[1]).toEqual({ itemIds: ['a-old'], dates: ['2026-12-10'] })
    expect(row.cells[3]).toEqual({ estimated: true, range: { min: 25, max: 45 }, itemIds: ['a-new'], dates: ['2027-02-10'] })
    expect(row.cells[5]!.estimated).toBe(true) // provisional
    expect(run(b, items, { rangeMode: 'min' }).bills.rows[0]!.values[3]).toBe(25)
    expect(run(b, items, { rangeMode: 'max' }).bills.rows[0]!.values[3]).toBe(45)
  })

  it('adjustment currency defaults to the bill currency', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({
        bills: [bill({ id: '1', currency: 'USD', amountMin: 10, amountMax: 10 })],
        ratesUsed: { USD: { factor: 0.5, date: '2026-11-28', source: 'firefly' } },
      }),
      config: config({ horizonMonths: 2 }),
      items: [{ id: 'a', kind: 'billAdjustment', status: 'fixed', billId: '1', from: '2026-12-01', amount: 40 }],
    })
    expect(r.bills.rows[0]!.values).toEqual([5, 20, 20])
  })

  it('warns unknownBill for adjustments to missing bills', () => {
    const r = run([], [{ id: 'a', kind: 'billAdjustment', status: 'fixed', billId: '404', from: '2026-12-01', amount: 40 }])
    expect(r.warnings.filter((w) => w.code === 'unknownBill').map((w) => w.itemId)).toEqual(['a'])
  })
})

function sumOf(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0)
}
