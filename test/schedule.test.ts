import { describe, expect, it } from 'vitest'
import { computeProjection, exportItems, ItemSchema, scheduleEntryFor } from '../src/index.js'
import type { BillAdjustmentItem, CategoryOverrideItem, IncomeItem, Item, ItemsDoc } from '../src/index.js'
import { bill, config, data, income as incomeBase, tx } from './helpers.js'

const TODAY = '2026-11-29'

const income = (p: Partial<IncomeItem> & { date: string; amount: number }): IncomeItem => incomeBase({ id: 'inc', ...p })

const adj = (p: Partial<BillAdjustmentItem> = {}): BillAdjustmentItem => ({
  id: 'adj',
  kind: 'billAdjustment',
  status: 'fixed',
  billId: '4',
  from: '2027-01-01',
  amount: 60,
  ...p,
})
const ovr = (p: Partial<CategoryOverrideItem> = {}): CategoryOverrideItem => ({
  id: 'ov',
  kind: 'categoryOverride',
  status: 'fixed',
  category: 'Ocio',
  from: '2027-01',
  to: '2027-12',
  amount: 100,
  currency: 'EUR',
  ...p,
})

/** Issue paths/messages of an item that must be rejected (empty = accepted). */
function issues(item: unknown): { path: string; message: string }[] {
  const r = ItemSchema.safeParse(item)
  return r.success ? [] : r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
}
const accepted = (item: unknown) => expect(issues(item)).toEqual([])
const rejected = (item: unknown, path: string, match: RegExp) => {
  const found = issues(item)
  expect(found.some((i) => i.path === path && match.test(i.message)), JSON.stringify(found)).toBe(true)
}

describe('schedule: schema', () => {
  it('accepts valid schedules on the three kinds', () => {
    accepted(adj({ until: '2028-12-31', schedule: [{ from: '2027-01', to: '2027-12', amount: 60 }, { from: '2028-01', amount: 70 }] }))
    accepted(adj({ schedule: [{ from: '2027-01', to: '2027-12', amount: 60, range: { min: 50, max: 70 } }] }))
    accepted(ovr({ schedule: [{ from: '2027-01', to: '2027-06', amount: 0 }, { from: '2027-07', amount: 150 }] }))
    accepted(income({ date: '2027-01-25', amount: 100, repeat: { every: 'month', until: '2028-12-31' }, schedule: [{ from: '2028-01', amount: 120 }] }))
  })

  it('does not strip the field and exports no extra keys when absent', () => {
    const r = ItemSchema.parse(adj({ schedule: [{ from: '2027-01', amount: 60 }] }))
    expect((r as BillAdjustmentItem).schedule).toEqual([{ from: '2027-01', amount: 60 }])
    expect('schedule' in ItemSchema.parse(adj())).toBe(false)
  })

  it('rejects empty schedule, bad months and non-positive amounts', () => {
    rejected(adj({ schedule: [] }), 'schedule', /at least 1/i)
    rejected(adj({ schedule: [{ from: '2027-13', amount: 60 }] }), 'schedule.0.from', /month/i)
    rejected(adj({ schedule: [{ from: '2027-01', amount: -1 }] }), 'schedule.0.amount', /./)
    rejected(income({ date: '2027-01-25', amount: 100, repeat: { every: 'month' }, schedule: [{ from: '2027-02', amount: 0 }] }), 'schedule.0.amount', /./)
    rejected(ovr({ schedule: [{ from: '2027-01', amount: -1 }] }), 'schedule.0.amount', /./)
  })

  it('rejects to < from', () => {
    rejected(adj({ schedule: [{ from: '2027-05', to: '2027-04', amount: 60 }] }), 'schedule.0.to', /≥ from/)
  })

  it('billAdjustment entry amount must be within its range', () => {
    rejected(adj({ schedule: [{ from: '2027-01', amount: 80, range: { min: 50, max: 70 } }] }), 'schedule.0.amount', /within range/)
  })

  it('rejects overlaps, and an entry without `to` that is not last', () => {
    rejected(adj({ schedule: [{ from: '2027-01', to: '2027-06', amount: 60 }, { from: '2027-06', amount: 70 }] }), 'schedule.1.from', /overlap/)
    rejected(adj({ schedule: [{ from: '2027-01', amount: 60 }, { from: '2027-06', amount: 70 }] }), 'schedule.1.from', /without `to`/)
    // order in the array does not matter
    rejected(adj({ schedule: [{ from: '2027-06', amount: 70 }, { from: '2027-01', amount: 60 }] }), 'schedule.0.from', /without `to`/)
    accepted(adj({ schedule: [{ from: '2027-06', amount: 70 }, { from: '2027-01', to: '2027-05', amount: 60 }] }))
  })

  it('billAdjustment: entries must lie inside [month(from), month(until)]', () => {
    rejected(adj({ schedule: [{ from: '2026-12', amount: 60 }] }), 'schedule.0.from', /before the item window/)
    const bounded = { until: '2027-06-15' }
    accepted(adj({ ...bounded, schedule: [{ from: '2027-01', to: '2027-06', amount: 60 }] }))
    rejected(adj({ ...bounded, schedule: [{ from: '2027-07', amount: 60 }] }), 'schedule.0.from', /after the end/)
    rejected(adj({ ...bounded, schedule: [{ from: '2027-01', to: '2027-07', amount: 60 }] }), 'schedule.0.to', /after the end/)
  })

  it('categoryOverride: window is [from, to ?? from]; hint to set `to` when missing', () => {
    rejected(ovr({ schedule: [{ from: '2026-12', amount: 1 }] }), 'schedule.0.from', /before the item window/)
    rejected(ovr({ schedule: [{ from: '2027-06', to: '2028-01', amount: 1 }] }), 'schedule.0.to', /after the end/)
    const single = ovr({ to: undefined, schedule: [{ from: '2027-03', amount: 1 }] })
    rejected(single, 'schedule.0.from', /set `to` \(e\.g\. 2030-12\)/)
    accepted(ovr({ to: undefined, schedule: [{ from: '2027-01', amount: 1 }] }))
  })

  it('income: requires repeat and entries inside [month(date), month(repeat.until)]', () => {
    const base = { date: '2027-01-25', amount: 100 }
    rejected(income({ ...base, schedule: [{ from: '2027-02', amount: 120 }] }), 'schedule', /requires repeat/)
    const rep = { repeat: { every: 'month' as const, until: '2027-12-31' } }
    rejected(income({ ...base, ...rep, schedule: [{ from: '2026-12', amount: 120 }] }), 'schedule.0.from', /before the item window/)
    rejected(income({ ...base, ...rep, schedule: [{ from: '2028-01', amount: 120 }] }), 'schedule.0.from', /after the end/)
    rejected(income({ ...base, ...rep, schedule: [{ from: '2027-06', to: '2028-01', amount: 120 }] }), 'schedule.0.to', /after the end/)
    accepted(income({ ...base, repeat: { every: 'month', until: null }, schedule: [{ from: '2030-01', amount: 120 }] }))
  })
})

describe('scheduleEntryFor', () => {
  const s = [{ from: '2027-01', to: '2027-12', amount: 60 }, { from: '2028-01', amount: 70 }]
  it('returns the covering entry, open-ended without `to`', () => {
    expect(scheduleEntryFor(s, '2026-12')).toBeUndefined()
    expect(scheduleEntryFor(s, '2027-01')!.amount).toBe(60)
    expect(scheduleEntryFor(s, '2027-12')!.amount).toBe(60)
    expect(scheduleEntryFor(s, '2031-05')!.amount).toBe(70)
    expect(scheduleEntryFor(undefined, '2027-01')).toBeUndefined()
  })
})

describe('schedule: compute', () => {
  const run = (items: Item[], bills = [bill({ id: '4', startDate: '2026-01-05', amountMin: 167.24, amountMax: 167.24 })], months = 25) =>
    computeProjection({ today: TODAY, data: data({ bills }), config: config({ horizonMonths: months }), items })

  it('real case: bill 4 at 167.24, 60 in 2027, 70 from 2028', () => {
    const items = [adj({ schedule: [{ from: '2027-01', to: '2027-12', amount: 60 }, { from: '2028-01', amount: 70 }] })]
    const r = run(items)
    const row = r.bills.rows.find((x) => x.id === '4')!
    const at = (m: string) => r.months.indexOf(m)
    expect(row.values[at('2026-12')]).toBe(167.24)
    expect(row.cells[at('2026-12')]!.scheduleFrom).toBeUndefined()
    for (let m = 1; m <= 12; m++) {
      const i = at(`2027-${String(m).padStart(2, '0')}`)
      expect(row.values[i]).toBe(60)
      expect(row.cells[i]!.scheduleFrom).toEqual(['2027-01'])
      expect(row.cells[i]!.itemIds).toEqual(['adj'])
    }
    for (let m = 1; m <= 12; m++) {
      const i = at(`2028-${String(m).padStart(2, '0')}`)
      expect(row.values[i]).toBe(70)
      expect(row.cells[i]!.scheduleFrom).toEqual(['2028-01'])
    }
  })

  it('without schedule the item behaves as before (no scheduleFrom)', () => {
    const r = run([adj()], undefined, 4)
    const row = r.bills.rows[0]!
    expect(row.values.slice(0, 4)).toEqual([167.24, 167.24, 60, 60])
    expect(row.cells[2]).toEqual({ itemIds: ['adj'], dates: ['2027-01-05'] })
  })

  it('uncovered months use the item amount', () => {
    const r = run([adj({ schedule: [{ from: '2027-02', to: '2027-02', amount: 40 }] })], undefined, 5)
    expect(r.bills.rows[0]!.values).toEqual([167.24, 167.24, 60, 40, 60, 60])
    expect(r.bills.rows[0]!.cells[2]!.scheduleFrom).toBeUndefined()
    expect(r.bills.rows[0]!.cells[3]!.scheduleFrom).toEqual(['2027-02'])
  })

  it('entry range is used and the item range is not inherited', () => {
    const items = [
      adj({
        status: 'estimated',
        range: { min: 55, max: 65 },
        schedule: [
          { from: '2027-02', to: '2027-02', amount: 100, range: { min: 90, max: 120 } },
          { from: '2027-03', to: '2027-03', amount: 80 },
        ],
      }),
    ]
    const row = run(items, undefined, 6).bills.rows[0]!
    expect(row.values.slice(2, 6)).toEqual([60, 105, 80, 60])
    expect(row.cells[2]!.range).toEqual({ min: 55, max: 65 })
    expect(row.cells[3]!.range).toEqual({ min: 90, max: 120 })
    expect(row.cells[4]!.range).toBeUndefined()
    const max = computeProjection({ today: TODAY, data: data({ bills: [bill({ id: '4', startDate: '2026-01-05' })] }), config: config({ horizonMonths: 6 }), items, rangeMode: 'max' })
    expect(max.bills.rows[0]!.values.slice(2, 6)).toEqual([65, 120, 80, 65])
  })

  it('cross-item winner is unchanged: the latest `from` wins before its schedule is read', () => {
    const items = [
      adj({ id: 'old', from: '2027-01-01', amount: 60, schedule: [{ from: '2027-01', amount: 55 }] }),
      adj({ id: 'new', from: '2027-03-01', amount: 90 }),
    ]
    const row = run(items, undefined, 6).bills.rows[0]!
    expect(row.values.slice(2, 6)).toEqual([55, 55, 90, 90])
    expect(row.cells[4]!.itemIds).toEqual(['new'])
    expect(row.cells[4]!.scheduleFrom).toBeUndefined()
  })

  it('categoryOverride with schedule', () => {
    const txs = [tx({ date: '2026-10-10', amount: 300, category: 'Ocio' })]
    const items = [ovr({ from: '2026-12', to: '2027-03', amount: 100, schedule: [{ from: '2027-01', to: '2027-02', amount: 0 }, { from: '2027-03', amount: 250 }] })]
    const r = computeProjection({ today: '2026-11-15', data: data({ today: '2026-11-15', transactions: txs }), config: config({ horizonMonths: 5 }), items })
    const row = r.variable.rows.find((x) => x.id === 'Ocio')!
    // Nov: mean (50 × remaining half), Dec: item amount, Jan–Feb: 0 (entry), Mar: 250, Apr: back to mean
    expect(row.values.slice(1, 5)).toEqual([100, 0, 0, 250])
    expect(row.cells[2]!.scheduleFrom).toEqual(['2027-01'])
    expect(row.cells[4]!.scheduleFrom).toEqual(['2027-03'])
    expect(row.cells[1]!.scheduleFrom).toBeUndefined()
  })

  it('income repeat monthly with a raise', () => {
    const items = [
      income({ id: 'sal', date: '2026-12-25', amount: 1000, repeat: { every: 'month' }, schedule: [{ from: '2027-03', amount: 1100 }] }),
    ]
    const r = computeProjection({ today: TODAY, data: data(), config: config({ horizonMonths: 6 }), items })
    const row = r.income.rows.find((x) => x.id === 'sal')!
    expect(row.values.slice(1, 6)).toEqual([1000, 1000, 1000, 1100, 1100])
    expect(row.cells[3]!.scheduleFrom).toBeUndefined()
    expect(row.cells[4]!.scheduleFrom).toEqual(['2027-03'])
  })
})

describe('schedule: export', () => {
  it('markdown shows the tramos in the amount column; json untouched', () => {
    const doc: ItemsDoc = {
      version: 1,
      rev: 1,
      updatedAt: '',
      items: [
        adj({ schedule: [{ from: '2028-01', amount: 70 }, { from: '2027-01', to: '2027-12', amount: 60, range: { min: 50, max: 65 } }] }),
        ovr({ schedule: [{ from: '2027-01', to: '2027-06', amount: 0 }] }),
        income({ date: '2027-01-25', amount: 100, repeat: { every: 'month' }, schedule: [{ from: '2027-06', amount: 120 }] }),
      ],
    }
    const md = exportItems(doc, 'markdown')
    expect(md).toContain('60.00 · tramos: 2027-01–2027-12 60.00 (50.00–65.00); desde 2028-01 70.00')
    expect(md).toContain('100.00 · tramos: 2027-01–2027-06 0.00')
    expect(md).toContain('100.00 · tramos: desde 2027-06 120.00')
    expect(JSON.parse(exportItems(doc, 'json'))).toEqual(doc)
  })
})

describe('schedule: review fixes', () => {
  it('rejects unknown keys inside an entry (e.g. `until` instead of `to`, range outside billAdjustment)', () => {
    rejected(adj({ schedule: [{ from: '2027-01', until: '2027-06', amount: 50 } as never] }), 'schedule.0', /Unrecognized key/)
    rejected(ovr({ schedule: [{ from: '2027-01', amount: 50, range: { min: 40, max: 60 } } as never] }), 'schedule.0', /Unrecognized key/)
  })

  it('an inverted entry does not also produce a misleading overlap message', () => {
    const found = issues(adj({ schedule: [{ from: '2027-05', to: '2027-02', amount: 50 }, { from: '2027-03', amount: 60 }] }))
    expect(found.some((i) => /to must be ≥ from/.test(i.message))).toBe(true)
    expect(found.some((i) => /overlap/.test(i.message))).toBe(false)
  })

  it('detects a non-adjacent overlap among unsorted entries', () => {
    rejected(
      adj({ schedule: [{ from: '2028-01', amount: 70 }, { from: '2027-01', to: '2027-03', amount: 60 }, { from: '2027-02', to: '2027-02', amount: 65 }] }),
      'schedule.2.from',
      /overlap/,
    )
  })

  it('scales a stretch range of a non-primary bill and uses the whole override stretch as current-month plan', () => {
    const r = computeProjection({
      today: '2026-11-29',
      data: data({
        bills: [bill({ id: '4', currency: 'USD', amountMin: 100, amountMax: 100, startDate: '2026-01-05' })],
        ratesUsed: { USD: { factor: 0.5, date: '2026-11-28', source: 'firefly' } },
      }),
      config: config({ horizonMonths: 3 }),
      items: [adj({ from: '2027-01-01', amount: 60, schedule: [{ from: '2027-01', amount: 80, range: { min: 60, max: 100 } }] })],
    })
    expect(r.bills.rows[0]!.cells[2]!.range).toEqual({ min: 30, max: 50 })
    expect(r.bills.rows[0]!.values[2]).toBe(40)
    const o = computeProjection({
      today: '2026-11-15',
      data: data({}),
      config: config({ horizonMonths: 1 }),
      items: [ovr({ from: '2026-11', to: '2026-12', amount: 10, schedule: [{ from: '2026-11', to: '2026-11', amount: 40 }] })],
    })
    const row = o.variable.rows.find((x) => x.id === 'Ocio')!
    expect(row.values[0]).toBe(40)
    expect(row.plan).toBe(40)
    expect(row.values[1]).toBe(10)
  })
})
