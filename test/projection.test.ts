import { describe, expect, it } from 'vitest'
import { computeProjection, mergeScenario } from '../src/index.js'
import type { ComputeInput, Item, PaymentItem, ProjectionData } from '../src/index.js'
import { account, bill, config, data, income, payment, tx } from './helpers.js'

const TODAY = '2026-11-29'
function run(items: Item[], d: Partial<ProjectionData> = {}, extra: Partial<ComputeInput> = {}) {
  return computeProjection({ today: TODAY, data: data(d), config: config({ horizonMonths: 12 }), items, ...extra })
}
const codes = (r: ReturnType<typeof run>) => r.warnings.map((w) => w.code)

describe('payments', () => {
  it('estimated/fixed project the amount, partial the rest, paid nothing', () => {
    const r = run([
      payment({ id: 'est', date: '2026-12-10', amount: 100, status: 'estimated' }),
      payment({ id: 'fix', date: '2026-12-11', amount: 200 }),
      payment({ id: 'par', date: '2027-01-05', amount: 300, status: 'partial', paidAmount: 120 }),
      payment({ id: 'paid', date: '2027-01-06', amount: 999, status: 'paid', paidJournals: [] }),
    ])
    expect(r.payments.total.slice(0, 3)).toEqual([0, 300, 180])
    expect(r.payments.rows.map((x) => x.id)).toEqual(['est', 'fix', 'par'])
    expect(r.payments.rows[0]!.cells[1]).toEqual({ estimated: true, itemIds: ['est'], dates: ['2026-12-10'] })
  })

  it('today counts as current month without overdue; past unpaid goes to current month with overdue', () => {
    const r = run([
      payment({ id: 'today', date: TODAY, amount: 10 }),
      payment({ id: 'late', date: '2026-10-15', amount: 20 }),
      payment({ id: 'late-paid', date: '2026-10-15', amount: 20, status: 'paid' }),
    ])
    expect(r.payments.total[0]).toBe(30)
    const overdue = r.warnings.filter((w) => w.code === 'overdue')
    expect(overdue.map((w) => [w.itemId, w.month])).toEqual([['late', '2026-11']])
  })

  it('payments beyond the horizon are ignored', () => {
    const r = run([payment({ id: 'far', date: '2027-12-01', amount: 10 })])
    expect(r.payments.rows).toHaveLength(0)
  })

  it('range: rangeMode picks min/mid/max and the cell keeps the converted range', () => {
    const items = [payment({ id: 'r', date: '2026-12-10', amount: 100, currency: 'USD', range: { min: 80, max: 140 } })]
    const d = { ratesUsed: { USD: { factor: 0.5, date: '2026-11-28', source: 'firefly' as const } } }
    expect(run(items, d, { rangeMode: 'min' }).payments.total[1]).toBe(40)
    expect(run(items, d, { rangeMode: 'mid' }).payments.total[1]).toBe(55)
    const max = run(items, d, { rangeMode: 'max' })
    expect(max.payments.total[1]).toBe(70)
    expect(max.payments.rows[0]!.cells[1]!.range).toEqual({ min: 40, max: 70 })
    expect(max.payments.rows[0]!.currency).toBe('USD')
  })

  it('partial with range subtracts the paid amount from every figure', () => {
    const r = run([payment({ id: 'r', date: '2026-12-10', amount: 100, range: { min: 80, max: 140 }, status: 'partial', paidAmount: 50 })])
    expect(r.payments.total[1]).toBe(60)
    expect(r.payments.rows[0]!.cells[1]!.range).toEqual({ min: 30, max: 90 })
  })

  it('groups a series in one row labelled by the common description, or by series id', () => {
    const s = (n: number, date: string, description = 'Aplazamiento IVA') =>
      payment({ id: `s-${n}`, date, amount: 50, description, series: { id: 'iva-q3', n, of: 3 } })
    const same = run([s(1, '2026-12-20'), s(2, '2027-01-20'), s(3, '2027-02-20')])
    expect(same.payments.rows).toHaveLength(1)
    expect(same.payments.rows[0]!.id).toBe('series:iva-q3')
    expect(same.payments.rows[0]!.label).toBe('Aplazamiento IVA')
    expect(same.payments.rows[0]!.values.slice(0, 4)).toEqual([0, 50, 50, 50])
    const mixed = run([s(1, '2026-12-20', 'A'), s(2, '2027-01-20', 'B')])
    expect(mixed.payments.rows[0]!.label).toBe('iva-q3')
  })
})

describe('income', () => {
  it('repeating income with until, keeping the day of month', () => {
    const r = run([income({ id: 'nomina', date: '2026-01-31', amount: 2000, repeat: { every: 'month', until: '2027-03-31' } })])
    expect(r.income.rows[0]!.values.slice(0, 6)).toEqual([2000, 2000, 2000, 2000, 2000, 0])
    expect(r.income.rows[0]!.cells[3]!.dates).toEqual(['2027-02-28'])
    expect(codes(r)).not.toContain('noIncome')
    expect(r.incomeReference).toBeNull()
  })

  it('repeating income counts dates from today on (today included); quarterly and yearly cadence', () => {
    const r = run([
      income({ id: 'm', date: '2026-11-29', amount: 1, repeat: { every: 'month' } }),
      income({ id: 'q', date: '2026-08-15', amount: 10, repeat: { every: 'quarter', until: null } }),
      income({ id: 'y', date: '2025-12-01', amount: 100, repeat: { every: 'year' } }),
    ])
    const byId = Object.fromEntries(r.income.rows.map((x) => [x.id, x.values]))
    expect(byId['m']![0]).toBe(1) // the occurrence dated today is still pending
    expect(byId['m']![1]).toBe(1)
    expect(byId['q']!.slice(0, 7)).toEqual([0, 0, 0, 10, 0, 0, 10])
    expect(byId['y']!.slice(0, 2)).toEqual([0, 100])
  })

  it('one-off income: paid is out, overdue goes to the current month with overdueIncome', () => {
    const r = run([
      income({ id: 'late', date: '2026-11-10', amount: 500 }),
      income({ id: 'done', date: '2026-11-10', amount: 500, status: 'paid' }),
      income({ id: 'next', date: '2027-01-10', amount: 300, status: 'estimated' }),
    ])
    expect(r.income.total.slice(0, 3)).toEqual([500, 0, 300])
    expect(r.warnings.find((w) => w.code === 'overdueIncome')!.itemId).toBe('late')
    expect(r.income.rows.find((x) => x.id === 'next')!.cells[2]!.estimated).toBe(true)
  })

  it('noIncome with incomeReference from historical deposits (excluding loans)', () => {
    const transactions = [
      tx({ date: '2026-06-01', amount: 1800, type: 'deposit' }),
      tx({ date: '2026-07-01', amount: 1800, type: 'deposit' }),
      tx({ date: '2026-08-01', amount: 9000, type: 'deposit', sourceType: 'Loan' }),
      tx({ date: '2026-11-01', amount: 1800, type: 'deposit' }), // current month: outside history
      tx({ date: '2026-05-02', amount: 10 }),
    ]
    const r = run([income({ id: 'past', date: '2026-01-01', amount: 1, repeat: { every: 'month', until: '2026-10-01' } })], { transactions })
    expect(codes(r)).toContain('noIncome')
    expect(r.incomeReference).toBe(600)
    expect(r.income.total.every((v) => v === 0)).toBe(true)
    expect(r.balance[0]).toBeLessThan(0) // the reference is not added to anything
  })
})

describe('totals and balance', () => {
  it('starting balance sums active non-excluded assets, cards included, no liabilities', () => {
    const accounts = [
      account({ id: '1', currentBalance: 1000 }),
      account({ id: '2', role: 'ccAsset', currentBalance: -300 }),
      account({ id: '3', currentBalance: 500, active: false }),
      account({ id: '4', currentBalance: 700 }),
      account({ id: '5', currency: 'USD', currentBalance: 100, pcCurrentBalance: 90 }),
      account({ id: '6', currency: 'CLP', currentBalance: 100000 }),
      account({ id: '7', type: 'liabilities', currentBalance: -5000, liabilityType: 'loan' }),
    ]
    const r = computeProjection({
      today: TODAY,
      data: data({ accounts, ratesUsed: { CLP: { factor: 0.001, date: null, source: 'override' } } }),
      config: config({ horizonMonths: 2, excludedAccountIds: ['4'] }),
      items: [
        income({ id: 'in', date: '2026-12-01', amount: 1000 }),
        payment({ id: 'out', date: '2027-01-01', amount: 2000 }),
      ],
    })
    expect(r.startingBalance).toBe(890)
    expect(r.outflow).toEqual([0, 0, 2000])
    expect(r.net).toEqual([0, 1000, -2000])
    expect(r.balance).toEqual([890, 1890, -110])
    const neg = r.warnings.find((w) => w.code === 'negativeBalance')!
    expect([neg.month, neg.amount]).toEqual(['2027-01', -110])
  })

  it('negativeBalanceAtMax when ranges at max go below zero but the chosen mode does not', () => {
    const r = run(
      [payment({ id: 'r', date: '2026-12-10', amount: 100, range: { min: 50, max: 200 } })],
      { accounts: [account({ id: '1', currentBalance: 150 })] },
      { rangeMode: 'mid' },
    )
    expect(codes(r)).not.toContain('negativeBalance')
    const w = r.warnings.find((x) => x.code === 'negativeBalanceAtMax')!
    expect([w.month, w.amount]).toEqual(['2026-12', -50])
    const atMax = run([payment({ id: 'r', date: '2026-12-10', amount: 100, range: { min: 50, max: 200 } })], {
      accounts: [account({ id: '1', currentBalance: 150 })],
    }, { rangeMode: 'max' })
    expect(codes(atMax)).toContain('negativeBalance')
    expect(codes(atMax)).not.toContain('negativeBalanceAtMax')
  })

  it('outflow sums variable, bills and payments; rounding happens at the end', () => {
    const r = computeProjection({
      today: '2026-11-15',
      data: data({ transactions: [tx({ date: '2026-08-01', amount: 100 })], bills: [bill({ id: 'b', startDate: '2026-01-20', amountMin: 3.333, amountMax: 3.333 })] }),
      config: config({ horizonMonths: 1, historyMonths: 3 }),
      items: [payment({ id: 'p', date: '2026-12-01', amount: 1.111 })],
    })
    // variable mean 33.333… (Nov: plan − actual = 33.333…), bill 3.333, payment 1.111
    expect(r.outflow).toEqual([36.67, 37.78])
    expect(r.variable.total).toEqual([33.33, 33.33])
  })
})

describe('debts', () => {
  it('debtLinks reduce the liability with each bill occurrence down to 0', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({
        accounts: [account({ id: 'L', name: 'Préstamo coche', type: 'liabilities', currentBalance: -250, pcCurrentBalance: -250 })],
        bills: [bill({ id: 'B', startDate: '2026-01-05', amountMin: 100, amountMax: 100, endDate: '2027-02-05' })],
      }),
      config: config({ horizonMonths: 4, debtLinks: [{ liabilityId: 'L', billId: 'B' }] }),
      items: [{ id: 'adj', kind: 'billAdjustment', status: 'fixed', billId: 'B', from: '2027-01-01', amount: 120 }],
    })
    expect(r.debts).toEqual([
      {
        id: 'liability:L',
        label: 'Préstamo coche',
        kind: 'liability',
        startRemaining: 250,
        remaining: [150, 50, 0, 0, 0],
        payoffMonth: '2027-01',
        projectedEndDate: '2027-02-05',
      },
    ])
    expect(r.startingBalance).toBe(0) // liabilities never count
  })

  it('debtLinks that do not reach 0 have payoffMonth null; unknown bill/liability warn', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({
        accounts: [account({ id: 'L', type: 'liabilities', currentBalance: -10000 })],
        bills: [bill({ id: 'B', amountMin: 100, amountMax: 100 })],
      }),
      config: config({
        horizonMonths: 2,
        debtLinks: [
          { liabilityId: 'L', billId: 'B' },
          { liabilityId: 'L', billId: 'nope' },
          { liabilityId: 'ghost', billId: 'B' },
        ],
      }),
      items: [],
    })
    expect(r.debts).toHaveLength(1)
    expect(r.debts[0]!.payoffMonth).toBeNull()
    expect(r.debts[0]!.projectedEndDate).toBeUndefined()
    expect(r.debts[0]!.remaining).toEqual([9900, 9800, 9700])
    expect(codes(r)).toContain('unknownBill')
    expect(r.warnings.filter((w) => w.code === 'unknownAccount')).toHaveLength(1)
  })
})

describe('Spanish tax deferrals (AEAT example data)', () => {
  // M100 Renta 2025, instalments 4–12; Q3 2026 deferral; Q4 2026 estimated.
  const m100 = [1156.36, 1160.27, 1164.18, 1167.72, 1171.63, 1175.42, 1179.34, 1183.12, 1187.14] // cuotas reales de la concesión (registrador)
  const m100Dates = ['2026-12-21', '2027-01-20', '2027-02-20', '2027-03-20', '2027-04-20', '2027-05-20', '2027-06-20', '2027-07-20', '2027-08-20']
  const group = 'Aplazamientos AEAT'
  const items: PaymentItem[] = [
    ...m100.map((amount, i) =>
      payment({
        id: `m100-2025-${i + 4}`,
        date: m100Dates[i]!,
        amount,
        description: 'Aplazamiento Renta 2025',
        category: 'Impuestos',
        sourceAccountId: '1',
        tax: { model: '100', period: '2025' },
        series: { id: 'm100-2025', n: i + 4, of: 12 },
        debtGroup: group,
      }),
    ),
    payment({ id: 'q3-2026-1', date: '2026-12-21', amount: 506.29, description: 'Aplazamiento IVA Q3 2026', tax: { model: '303', period: '3T 2026' }, series: { id: 'q3-2026', n: 1, of: 2 }, debtGroup: group, sourceAccountId: '1' }),
    payment({ id: 'q3-2026-2', date: '2027-01-20', amount: 508.03, description: 'Aplazamiento IVA Q3 2026', tax: { model: '303', period: '3T 2026' }, series: { id: 'q3-2026', n: 2, of: 2 }, debtGroup: group, sourceAccountId: '1' }),
    payment({ id: 'q4-2026', date: '2027-01-30', amount: 5642, status: 'estimated', range: { min: 5084, max: 6200 }, description: 'IVA Q4 2026', tax: { model: '303', period: '4T 2026' }, debtGroup: group, sourceAccountId: '2' }),
    payment({ id: 'm100-2025-3', date: '2026-11-20', amount: 1152.5, status: 'paid', paidJournals: ['j-3'], description: 'Aplazamiento Renta 2025', series: { id: 'm100-2025', n: 3, of: 12 }, debtGroup: group }),
  ]
  const accounts = [account({ id: '1', name: 'Cuenta principal' }), account({ id: '2', name: 'Cuenta autónomo' })]

  it('debtGroup: total deferred at the end of November = 17,201.50 €', () => {
    const r = run(items, { accounts })
    const debt = r.debts.find((d) => d.kind === 'installments')!
    expect(debt.id).toBe(`group:${group}`)
    expect(debt.startRemaining).toBe(17201.5)
    expect(debt.remaining[0]).toBe(17201.5)
    // after December: minus 1156.36 and 506.29
    expect(debt.remaining[1]).toBe(15538.85)
    // after January: minus 1160.27, 508.03, 5642
    expect(debt.remaining[2]).toBe(8228.55)
    expect(debt.remaining[9]).toBe(0)
    expect(debt.payoffMonth).toBe('2027-08')
  })

  it('payments rows per series and accountNeeds per month and source account', () => {
    const r = run(items, { accounts })
    expect(r.payments.rows.map((x) => x.id)).toEqual(['series:q3-2026', 'series:m100-2025', 'q4-2026'])
    expect(r.payments.rows[1]!.label).toBe('Aplazamiento Renta 2025')
    expect(r.payments.total[1]).toBe(1662.65)
    expect(r.accountNeeds.filter((n) => n.month <= '2027-01')).toEqual([
      { accountId: '1', accountName: 'Cuenta principal', month: '2026-12', amount: 1662.65, earliestDate: '2026-12-21' },
      { accountId: '1', accountName: 'Cuenta principal', month: '2027-01', amount: 1668.30, earliestDate: '2027-01-20' },
      { accountId: '2', accountName: 'Cuenta autónomo', month: '2027-01', amount: 5642, earliestDate: '2027-01-30' },
    ])
  })

  it('debtGroup with an overdue entry pays off no earlier than the current month', () => {
    const r = run([payment({ id: 'late', date: '2026-10-01', amount: 100, debtGroup: 'G' })])
    const d = r.debts[0]!
    expect(d.startRemaining).toBe(100)
    expect(d.remaining[0]).toBe(0)
    expect(d.payoffMonth).toBe('2026-11')
  })

  it('unknown source account warns unknownAccount and keeps the id as name', () => {
    const r = run([payment({ id: 'p', date: '2026-12-01', amount: 10, sourceAccountId: '77' })])
    expect(r.warnings.find((w) => w.code === 'unknownAccount')!.itemId).toBe('p')
    expect(r.accountNeeds[0]!.accountName).toBe('77')
  })
})

describe('possiblyPaid', () => {
  const base = payment({ id: 'cuota', date: '2026-11-30', amount: 100, category: 'Impuestos', sourceAccountId: '1' })

  it('warns when a matching withdrawal is within 2 % and 5 days', () => {
    const r = run([base], { transactions: [tx({ journalId: 'j1', date: '2026-11-26', amount: 101.9, category: 'Impuestos', sourceId: '1' })] })
    const w = r.warnings.find((x) => x.code === 'possiblyPaid')!
    expect([w.itemId, w.journalId, w.month]).toEqual(['cuota', 'j1', '2026-11'])
    expect(r.payments.total[0]).toBe(100) // does not mark anything
  })

  it('ignores candidates outside tolerance, other category/account, or already used', () => {
    const transactions = [
      tx({ journalId: 'amount', date: '2026-11-28', amount: 102.5, category: 'Impuestos', sourceId: '1' }),
      tx({ journalId: 'days', date: '2026-11-24', amount: 100, category: 'Impuestos', sourceId: '1' }),
      tx({ journalId: 'cat', date: '2026-11-28', amount: 100, category: 'Ocio', sourceId: '1' }),
      tx({ journalId: 'acc', date: '2026-11-28', amount: 100, category: 'Impuestos', sourceId: '2' }),
      tx({ journalId: 'used', date: '2026-11-28', amount: 100, category: 'Impuestos', sourceId: '1' }),
      tx({ journalId: 'dep', date: '2026-11-28', amount: 100, category: 'Impuestos', sourceId: '1', type: 'deposit' }),
    ]
    const other = payment({ id: 'other', date: '2026-10-01', amount: 100, status: 'paid', paidJournals: ['used'] })
    const r = run([base, other], { transactions })
    expect(codes(r)).not.toContain('possiblyPaid')
  })

  it('only looks at payments up to today + 5 days and compares in primary when currencies differ', () => {
    const transactions = [tx({ journalId: 'usd', date: '2026-12-04', amount: 210, currency: 'USD', pcAmount: 99, category: null })]
    const near = payment({ id: 'near', date: '2026-12-04', amount: 100 })
    const far = payment({ id: 'far', date: '2026-12-05', amount: 100 })
    const r = run([near, far], { transactions })
    expect(r.warnings.filter((w) => w.code === 'possiblyPaid').map((w) => w.itemId)).toEqual(['near'])
  })
})

describe('scenarios', () => {
  const stored = [payment({ id: 'a', date: '2026-12-10', amount: 100 }), payment({ id: 'b', date: '2026-12-11', amount: 50 })]

  it('replaces items with the same id and appends the rest', () => {
    const merged = mergeScenario(stored, [payment({ id: 'b', date: '2026-12-11', amount: 80 }), payment({ id: 'c', date: '2027-01-01', amount: 30 })])
    expect(merged.map((i) => [i.id, (i as PaymentItem).amount])).toEqual([['a', 100], ['b', 80], ['c', 30]])
    const r = run(stored, {}, { scenarioItems: [payment({ id: 'b', date: '2026-12-11', amount: 80 }), payment({ id: 'c', date: '2027-01-01', amount: 30 })] })
    expect(r.payments.total.slice(0, 3)).toEqual([0, 180, 30])
    expect(r.meta.scenario).toBe(true)
  })

  it('a paid item in the scenario removes a stored one; without scenario meta.scenario is false', () => {
    const r = run(stored, {}, { scenarioItems: [payment({ id: 'a', date: '2026-12-10', amount: 100, status: 'paid' })] })
    expect(r.payments.total[1]).toBe(50)
    expect(run(stored).meta.scenario).toBe(false)
  })
})

describe('missingRate and meta', () => {
  it('ignores amounts without rate and warns once per currency', () => {
    const r = run(
      [payment({ id: 'clp1', date: '2026-12-01', amount: 100000, currency: 'CLP' }), payment({ id: 'clp2', date: '2027-01-01', amount: 5, currency: 'CLP' })],
      { missingRates: ['ARS'] },
    )
    expect(r.payments.total.every((v) => v === 0)).toBe(true)
    expect(r.warnings.filter((w) => w.code === 'missingRate').map((w) => w.currency)).toEqual(['ARS', 'CLP'])
  })

  it('config fxOverrides win over loaded rates and are reported in meta', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({ ratesUsed: { USD: { factor: 0.9, date: '2026-11-01', source: 'firefly' } } }),
      config: config({ horizonMonths: 1, fxOverrides: { USD: 0.5 } }),
      items: [payment({ id: 'u', date: '2026-12-01', amount: 100, currency: 'USD' })],
    })
    expect(r.payments.total[1]).toBe(50)
    expect(r.meta.ratesUsed['USD']).toEqual({ factor: 0.5, date: null, source: 'override' })
    expect(r.meta).toMatchObject({ today: TODAY, horizonMonths: 1, historyMonths: 6, rangeMode: 'mid' })
    expect(r.currency).toEqual({ code: 'EUR', decimalPlaces: 2 })
  })

  it('horizonMonths override and determinism', () => {
    const input: ComputeInput = { today: TODAY, data: data(), config: config(), items: stored(), horizonMonths: 24 }
    const a = computeProjection(input)
    expect(a.months).toHaveLength(25)
    expect(computeProjection(input)).toEqual(a)
    expect(() => computeProjection({ ...input, today: '2026-11-31' })).toThrow()
  })
})

function stored(): Item[] {
  return [payment({ id: 'a', date: '2026-12-10', amount: 100 })]
}
