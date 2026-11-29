import { describe, expect, it } from 'vitest'
import { computeProjection } from '../src/index.js'
import type { BillAdjustmentItem, BillInput, CategoryOverrideItem, HistoryTransaction, Item, ProjectionResult, Row } from '../src/index.js'
import { account, bill, config, data, income, payment, tx } from './helpers.js'

const TODAY = '2026-11-29' // November has 30 days

const run = (p: { transactions?: HistoryTransaction[]; bills?: BillInput[]; items?: Item[]; horizon?: number; balance?: number }) =>
  computeProjection({
    today: TODAY,
    data: data({
      transactions: p.transactions ?? [],
      bills: p.bills ?? [],
      accounts: p.balance === undefined ? [] : [account({ id: '1', currentBalance: p.balance })],
    }),
    config: config({ horizonMonths: p.horizon ?? 1 }),
    items: p.items ?? [],
  })

const override = (p: Partial<CategoryOverrideItem> & { id: string; category: string; from: string; amount: number }): CategoryOverrideItem => ({
  kind: 'categoryOverride',
  status: 'fixed',
  currency: 'EUR',
  ...p,
})

const adj = (p: Partial<BillAdjustmentItem> & { id: string; billId: string; from: string; amount: number }): BillAdjustmentItem => ({
  kind: 'billAdjustment',
  status: 'fixed',
  ...p,
})

const rowOf = (rows: Row[], id: string): Row => {
  const r = rows.find((x) => x.id === id)
  if (!r) throw new Error(`row ${id} not found in ${rows.map((x) => x.id).join(', ')}`)
  return r
}
const pa = (r: Row) => [r.plan, r.actual]
const allRows = (r: ProjectionResult) => [...r.income.rows, ...r.variable.rows, ...r.bills.rows, ...r.payments.rows]

describe('plan vs actual: variable spending', () => {
  const r = run({
    transactions: [
      // History (May..Oct, 6 months): Supermercado mean 100, Ocio mean 200.
      tx({ date: '2026-05-05', amount: 600 }),
      tx({ date: '2026-06-05', amount: 1200, category: 'Ocio' }),
      // Current month.
      tx({ date: '2026-11-10', amount: 40 }),
      tx({ date: '2026-11-12', amount: 250, category: 'Ocio' }),
      tx({ date: '2026-11-14', amount: 30, category: 'Restaurantes' }),
      tx({ date: '2026-11-15', amount: 25, category: 'Viajes' }),
      tx({ date: '2026-11-16', amount: 500, category: 'Impuestos' }), // excluded
      tx({ date: '2026-11-17', amount: 70, category: 'Casa' }), // subscriptionOnly, no bill
      tx({ date: '2026-11-18', amount: 150, destinationType: 'Loan' }), // debt destination
      tx({ date: '2026-11-19', amount: 5, category: null }),
      tx({ date: '2026-11-20', amount: 12, billId: 'zz' }), // bill unknown to the projection
    ],
    items: [
      override({ id: 'o-rest', category: 'Restaurantes', from: '2026-11', to: '2026-12', amount: 80 }),
      override({ id: 'o-viajes', category: 'Viajes', from: '2026-11', amount: 20 }),
    ],
  })

  it('average category: plan is the mean, pending is plan − actual', () => {
    const row = rowOf(r.variable.rows, 'Supermercado')
    expect(pa(row)).toEqual([100, 40])
    expect(row.values).toEqual([60, 100])
  })

  it('overspent category: pending 0', () => {
    const row = rowOf(r.variable.rows, 'Ocio')
    expect(pa(row)).toEqual([200, 250])
    expect(row.values).toEqual([0, 200])
  })

  it('override: plan is the whole override, the manual mark stays even when pending is 0', () => {
    const rest = rowOf(r.variable.rows, 'Restaurantes')
    expect(pa(rest)).toEqual([80, 30])
    expect(rest.values).toEqual([50, 80])
    expect(rest.cells[0]).toEqual({ manual: true, itemIds: ['o-rest'] })
    const viajes = rowOf(r.variable.rows, 'Viajes')
    expect(pa(viajes)).toEqual([20, 25])
    expect(viajes.values).toEqual([0, 0])
    expect(viajes.cells[0]).toEqual({ manual: true, itemIds: ['o-viajes'] })
  })

  it('subscriptionOnly and uncategorized spending get a row with plan 0', () => {
    const casa = rowOf(r.variable.rows, 'Casa')
    expect(pa(casa)).toEqual([0, 70])
    expect(casa.values).toEqual([0, 0])
    expect(casa.cells).toEqual([null, null])
    expect(pa(rowOf(r.variable.rows, '(sin categoría)'))).toEqual([0, 5])
  })

  it('excluded categories, debt destinations and unknown bills go to other outflows', () => {
    expect(r.variable.rows.some((x) => x.id === 'Impuestos')).toBe(false)
    const other = rowOf(r.payments.rows, 'other-outflows')
    expect(other.label).toBe('Other outflows')
    expect(pa(other)).toEqual([0, 662])
    expect(other.values).toEqual([0, 0])
    expect(other.cells).toEqual([null, null])
  })

  it('section totals', () => {
    expect(r.variable.planTotal).toBe(400)
    expect(r.variable.actualTotal).toBe(420)
    expect(r.variable.total).toEqual([110, 380])
    expect(r.payments.planTotal).toBe(0)
    expect(r.payments.actualTotal).toBe(662)
  })
})

describe('plan vs actual: bills', () => {
  const r = run({
    horizon: 0,
    bills: [
      bill({ id: 'b-paid', startDate: '2026-01-10', amountMin: 50, amountMax: 50, paidDatesThisMonth: ['2026-11-10'] }),
      bill({ id: 'b-diff', startDate: '2026-01-05', amountMin: 30, amountMax: 30, paidDatesThisMonth: ['2026-11-06'] }),
      bill({ id: 'b-due', startDate: '2026-01-30', amountMin: 20, amountMax: 20 }),
      bill({ id: 'b-adj', startDate: '2026-01-08', amountMin: 10, amountMax: 10, paidDatesThisMonth: ['2026-11-08'] }),
      bill({ id: 'b-ext', startDate: '2026-01-30', amountMin: 40, amountMax: 40, endDate: '2026-10-30' }),
    ],
    transactions: [
      tx({ date: '2026-11-10', amount: 50, billId: 'b-paid' }),
      tx({ date: '2026-11-06', amount: 33.5, billId: 'b-diff' }),
      tx({ date: '2026-11-08', amount: 12, billId: 'b-adj' }),
    ],
    items: [
      adj({ id: 'a-adj', billId: 'b-adj', from: '2026-11-01', amount: 12 }),
      adj({ id: 'a-ext', billId: 'b-ext', from: '2026-11-01', until: '2027-06-30', amount: 45, extendsBill: true }),
    ],
  })

  it('bill paid this month: row exists with plan = actual and pending 0', () => {
    const row = rowOf(r.bills.rows, 'b-paid')
    expect(pa(row)).toEqual([50, 50])
    expect(row.values).toEqual([0])
    expect(row.cells).toEqual([null])
  })

  it('real amount different from the bill', () => {
    expect(pa(rowOf(r.bills.rows, 'b-diff'))).toEqual([30, 33.5])
  })

  it('plan priced like projected occurrences (adjustment, extendsBill); pending unchanged', () => {
    expect(pa(rowOf(r.bills.rows, 'b-adj'))).toEqual([12, 12])
    const due = rowOf(r.bills.rows, 'b-due')
    expect(pa(due)).toEqual([20, 0])
    expect(due.values).toEqual([20])
    const ext = rowOf(r.bills.rows, 'b-ext')
    expect(pa(ext)).toEqual([45, 0])
    expect(ext.values).toEqual([45])
  })

  it('totals; bill transactions are not other outflows', () => {
    expect(r.bills.planTotal).toBe(157)
    expect(r.bills.actualTotal).toBe(95.5)
    expect(r.bills.total).toEqual([65])
    expect(r.payments.rows).toHaveLength(0)
  })
})

describe('plan vs actual: payments', () => {
  const r = run({
    items: [
      payment({ id: 'p-paid', status: 'paid', date: '2026-11-12', amount: 100, paidJournals: ['5001'] }),
      payment({ id: 'p-part', status: 'partial', date: '2026-11-20', amount: 200, paidAmount: 80 }),
      payment({ id: 'p-over', date: '2026-10-15', amount: 60 }),
      payment({ id: 'p-range', date: '2026-11-30', amount: 100, range: { min: 80, max: 160 } }),
      payment({ id: 'p-next', date: '2026-12-10', amount: 40 }),
      payment({ id: 'p-paid-old', status: 'paid', date: '2026-10-20', amount: 70, paidJournals: ['5002'] }),
      payment({ id: 'p-paid-nojournal', status: 'paid', date: '2026-11-05', amount: 25, paidJournals: ['9999'] }),
    ],
    transactions: [
      tx({ journalId: '5001', date: '2026-11-12', amount: 104, category: 'Impuestos' }),
      tx({ journalId: '5002', date: '2026-10-20', amount: 70, category: 'Impuestos' }),
      tx({ date: '2026-11-22', amount: 300, category: 'Impuestos' }),
    ],
  })

  it('paid via journal with a different real amount: row with plan and actual, nothing pending', () => {
    const row = rowOf(r.payments.rows, 'p-paid')
    expect(pa(row)).toEqual([100, 104])
    expect(row.values).toEqual([0, 0])
    expect(row.cells).toEqual([null, null])
  })

  it('partial without linked journals: no actual, pending is what is still owed', () => {
    const row = rowOf(r.payments.rows, 'p-part')
    expect(pa(row)).toEqual([200, 0])
    expect(row.values).toEqual([120, 0])
  })

  it('paid without a linked journal has plan but no actual', () => {
    expect(pa(rowOf(r.payments.rows, 'p-paid-nojournal'))).toEqual([25, 0])
  })

  it('overdue unpaid rolls into the plan; ranges use rangeMode; next months have no plan', () => {
    const over = rowOf(r.payments.rows, 'p-over')
    expect(pa(over)).toEqual([60, 0])
    expect(over.values).toEqual([60, 0])
    expect(pa(rowOf(r.payments.rows, 'p-range'))).toEqual([120, 0])
    expect(rowOf(r.payments.rows, 'p-range').values[0]).toBe(120)
    const next = rowOf(r.payments.rows, 'p-next')
    expect(pa(next)).toEqual([0, 0])
    expect(next.values).toEqual([0, 40])
  })

  it('paid last month with last month transaction: no row', () => {
    expect(r.payments.rows.some((x) => x.id === 'p-paid-old')).toBe(false)
  })

  it('unlinked withdrawals go to other outflows (last row); linked ones do not', () => {
    const last = r.payments.rows[r.payments.rows.length - 1]!
    expect(last.id).toBe('other-outflows')
    expect(pa(last)).toEqual([0, 300])
    expect(r.payments.planTotal).toBe(505)
    expect(r.payments.actualTotal).toBe(404) // no fallback for items without linked journals
  })
})

describe('plan vs actual: income', () => {
  const r = run({
    items: [
      income({ id: 'inc-sal', status: 'paid', date: '2026-11-25', amount: 2000, paidJournals: ['6001'] }),
      income({ id: 'inc-rep', date: '2026-11-30', amount: 500, repeat: { every: 'month' } }),
      income({ id: 'inc-over', date: '2026-10-28', amount: 300 }),
      income({ id: 'inc-paid-nojournal', status: 'paid', date: '2026-11-02', amount: 150 }),
    ],
    transactions: [
      tx({ journalId: '6001', type: 'deposit', date: '2026-11-25', amount: 2010, category: null }),
      tx({ type: 'deposit', date: '2026-11-03', amount: 45, category: null }),
      tx({ type: 'deposit', date: '2026-11-04', amount: 1000, sourceType: 'Loan', category: null }),
    ],
  })

  it('paid income linked to a deposit: row with plan and actual, nothing pending', () => {
    const row = rowOf(r.income.rows, 'inc-sal')
    expect(pa(row)).toEqual([2000, 2010])
    expect(row.values).toEqual([0, 0])
  })

  it('paid without journals has no actual (only linked deposits count, to avoid double counting)', () => {
    expect(pa(rowOf(r.income.rows, 'inc-paid-nojournal'))).toEqual([150, 0])
  })

  it('repeating and overdue incomes: plan and pending', () => {
    const rep = rowOf(r.income.rows, 'inc-rep')
    expect(pa(rep)).toEqual([500, 0])
    expect(rep.values).toEqual([500, 500])
    const over = rowOf(r.income.rows, 'inc-over')
    expect(pa(over)).toEqual([300, 0])
    expect(over.values).toEqual([300, 0])
  })

  it('unlinked deposits (not from debt accounts) go to other income', () => {
    const last = r.income.rows[r.income.rows.length - 1]!
    expect(last.id).toBe('other-income')
    expect(last.label).toBe('Other income')
    expect(pa(last)).toEqual([0, 45])
    expect(r.income.planTotal).toBe(2950)
    expect(r.income.actualTotal).toBe(2055) // no fallback for items without linked journals
  })
})

describe('plan vs actual: totals', () => {
  const r = run({
    balance: 1000,
    bills: [bill({ id: 'b-due', startDate: '2026-01-30', amountMin: 20, amountMax: 20 })],
    items: [
      payment({ id: 'p-paid', status: 'paid', date: '2026-11-12', amount: 100, paidJournals: ['7001'] }),
      income({ id: 'inc-sal', status: 'paid', date: '2026-11-25', amount: 2000, paidJournals: ['7002'] }),
    ],
    transactions: [
      tx({ date: '2026-05-05', amount: 600 }),
      tx({ date: '2026-11-10', amount: 40 }),
      tx({ journalId: '7001', date: '2026-11-12', amount: 104, category: 'Impuestos' }),
      tx({ journalId: '7002', type: 'deposit', date: '2026-11-25', amount: 2010, category: null }),
    ],
  })

  it('currentMonth sums the sections', () => {
    expect(r.currentMonth).toEqual({
      month: '2026-11',
      plan: { income: 2000, outflow: 220, net: 1780 },
      actual: { income: 2010, outflow: 144, net: 1866 },
    })
  })

  it('every row of the four sections has plan and actual', () => {
    for (const row of allRows(r)) {
      expect(typeof row.plan).toBe('number')
      expect(typeof row.actual).toBe('number')
    }
  })

  it('the balance still uses only values[0] (pending)', () => {
    expect(r.outflow[0]).toBe(80) // variable 100 − 40 + bill 20
    expect(r.net[0]).toBe(-80)
    expect(r.balance[0]).toBe(920)
    expect(r.balance[1]).toBe(920 - 100 - 20 - 0)
  })
})

describe('plan/actual: review fixes', () => {
  it('a withdrawal linked to a payment item counts in the payment actual, not in variable', () => {
    const r = computeProjection({
      today: '2026-11-29',
      data: data({
        transactions: [
          tx({ date: '2026-10-10', amount: 300, category: 'Supermercado' }),
          tx({ date: '2026-11-10', amount: 120, category: 'Supermercado', journalId: 'j-pay' }),
        ],
      }),
      config: config({ horizonMonths: 1, historyMonths: 1 }),
      items: [
        { id: 'p', kind: 'payment', status: 'paid', date: '2026-11-10', amount: 120, currency: 'EUR', description: 'Compra grande', paidJournals: ['j-pay'] },
      ],
    })
    expect(r.variable.rows.find((x) => x.id === 'Supermercado')!.actual).toBe(0)
    expect(r.payments.rows.find((x) => x.id === 'p')!.actual).toBe(120)
    expect(r.payments.actualTotal + r.variable.actualTotal).toBe(120)
  })

  it('an extendsBill occurrence paid this month is not pending nor overdue', () => {
    const r = computeProjection({
      today: '2026-11-29',
      data: data({
        bills: [bill({ id: '10', startDate: '2026-01-06', endDate: '2026-10-31', amountMin: 100, amountMax: 100, paidDatesThisMonth: ['2026-11-07'] })],
        transactions: [tx({ date: '2026-11-07', amount: 100, billId: '10' })],
      }),
      config: config({ horizonMonths: 2 }),
      items: [{ id: 'ext', kind: 'billAdjustment', status: 'fixed', billId: '10', from: '2026-11-01', until: '2027-01-31', amount: 100, extendsBill: true }],
    })
    const row = r.bills.rows.find((x) => x.id === '10')!
    expect(row.values[0]).toBe(0)
    expect(row.plan).toBe(100)
    expect(row.actual).toBe(100)
    expect(row.values[1]).toBe(100)
    expect(r.warnings.some((w) => w.code === 'overdueBill')).toBe(false)
  })
})

describe('plan/actual: second review fixes', () => {
  it('a journal linked to two items or also carrying a billId is counted once', () => {
    const r = computeProjection({
      today: '2026-11-29',
      data: data({
        bills: [bill({ id: 'b1', startDate: '2026-01-10', amountMin: 100, amountMax: 100, paidDatesThisMonth: ['2026-11-10'] })],
        transactions: [
          tx({ date: '2026-11-10', amount: 100, billId: 'b1', journalId: 'J1' }),
          tx({ date: '2026-11-12', amount: 50, journalId: 'J2', category: 'Impuestos' }),
        ],
      }),
      config: config({ horizonMonths: 1 }),
      items: [
        { id: 'a', kind: 'payment', status: 'paid', date: '2026-11-10', amount: 100, currency: 'EUR', description: 'A', paidJournals: ['J1'] },
        { id: 'b', kind: 'payment', status: 'paid', date: '2026-11-12', amount: 50, currency: 'EUR', description: 'B', paidJournals: ['J2'] },
        { id: 'c', kind: 'payment', status: 'paid', date: '2026-11-12', amount: 50, currency: 'EUR', description: 'C', paidJournals: ['J2'] },
      ],
    })
    const total = r.variable.actualTotal + r.bills.actualTotal + r.payments.actualTotal
    expect(total).toBe(150)
    expect(r.bills.actualTotal).toBe(100)
  })

  it('an overdue partial payment plans only what is still owed', () => {
    const r = computeProjection({
      today: '2026-11-29',
      data: data({}),
      config: config({ horizonMonths: 1 }),
      items: [{ id: 'op', kind: 'payment', status: 'partial', date: '2026-10-15', amount: 300, paidAmount: 100, currency: 'EUR', description: 'Old' }],
    })
    const row = r.payments.rows.find((x) => x.id === 'op')!
    expect(row.plan).toBe(200)
    expect(row.values[0]).toBe(200)
  })
})
