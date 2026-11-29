import { describe, expect, it } from 'vitest'
import { CashflowConfigSchema, computeProjection, defaultConfig, parseConfig, round2 } from '../src/index.js'
import type { AccountsConfig, CashflowConfig, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, bill, config, data, income, payment, tx } from './helpers.js'

const TODAY = '2026-11-29'
const USD = { USD: { factor: 0.9, date: '2026-11-28', source: 'firefly' as const } }

function run(items: Item[], d: Partial<ProjectionData>, c: Partial<CashflowConfig> = {}, horizonMonths = 2) {
  return computeProjection({ today: TODAY, data: data(d), config: config({ horizonMonths, ...c }), items })
}
function accounts(p: Partial<AccountsConfig>): { accounts: AccountsConfig } {
  return { accounts: { cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {}, ...p } }
}
const row = (r: ProjectionResult, id: string) => {
  const x = r.accountBalances.rows.find((a) => a.id === id)
  if (!x) throw new Error(`no row ${id}`)
  return x
}
function expectInvariant(r: ProjectionResult) {
  expect(r.accountBalances.check).toEqual(r.months.map(() => 0))
  r.months.forEach((_, i) => {
    const total = round2(r.accountBalances.rows.reduce((s, a) => s + a.endOfMonthPrimary[i]!, 0))
    expect(total).toBe(r.balance[i])
  })
}

describe('balance by account: invariant', () => {
  it('rows add up to the balance on a rich multi-currency scenario', () => {
    const r = run(
      [
        payment({ id: 'p-usd', date: '2026-12-15', amount: 333.33, currency: 'USD', sourceAccountId: '2' }),
        payment({ id: 'p-loan', date: '2027-01-05', amount: 777.77, sourceAccountId: '1', liabilityId: 'L' }),
        payment({ id: 'p-late', date: '2026-11-02', amount: 12.34 }),
        payment({ id: 'p-excl', date: '2026-12-20', amount: 50, sourceAccountId: '4' }),
        income({ id: 'salary', date: '2026-12-01', amount: 2345.67, currency: 'USD', destinationAccountId: '2', repeat: { every: 'month' } }),
        income({ id: 'late', date: '2026-11-10', amount: 99.99 }),
      ],
      {
        ratesUsed: USD,
        accounts: [
          account({ id: '1', name: 'Main', currentBalance: 1000.01 }),
          account({ id: '2', name: 'Wise USD', currency: 'USD', currentBalance: 2000.03, pcCurrentBalance: 1800.05 }),
          account({ id: '3', name: 'Visa', role: 'ccAsset', currentBalance: -512.37 }),
          account({ id: '4', name: 'Excluded', currentBalance: 300 }),
          account({ id: 'L', name: 'Loan', type: 'liabilities', currentBalance: -9000, liabilityType: 'loan' }),
        ],
        bills: [bill({ id: 'b1', amountMin: 33.33, amountMax: 33.33, startDate: '2026-01-10' }), bill({ id: 'b2', amountMin: 7.77, amountMax: 7.77, startDate: '2026-01-03', currency: 'USD' })],
        transactions: [
          tx({ date: '2026-10-10', amount: 33.33, billId: 'b1', sourceId: '3' }),
          tx({ date: '2026-09-14', amount: 101.11, category: 'Supermercado', sourceId: '1' }),
          tx({ date: '2026-10-14', amount: 202.22, category: 'Supermercado', sourceId: '1' }),
          tx({ date: '2026-10-18', amount: 55.55, category: 'Restaurantes', sourceId: '3' }),
          tx({ date: '2026-10-19', amount: 44.44, category: 'Ropa', sourceId: '4' }),
          tx({ date: '2026-11-27', amount: 20, category: 'Restaurantes', sourceId: '3' }),
        ],
      },
      {
        excludedAccountIds: ['4'],
        ...accounts({ cards: [{ accountId: '3', cutDay: 25, payDay: 6, fromAccountId: '1', rule: 'statement' }] }),
      },
      12,
    )
    expectInvariant(r)
    expect(r.accountBalances.rows.map((a) => a.id)).toEqual(['1', '2', '3', 'unassigned'])
    expect(row(r, '3').kind).toBe('card')
    // Excluded account and liabilities are not rows; the USD account keeps its currency.
    expect(row(r, '2').currency).toBe('USD')
    expect(row(r, '2').start).toBe(2000.03)
    expect(row(r, '2').startPrimary).toBe(1800.05)
    expect(r.accountBalances.transfers.filter((t) => t.reason === 'cardPayment').length).toBeGreaterThan(0)
  })

  it('works without any accounts configuration', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-10', amount: 100 })],
      { accounts: [account({ id: '1', currentBalance: 500 })] },
      { accounts: { cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} } },
    )
    expectInvariant(r)
    // The payment has no account and there is no default: unassigned.
    expect(row(r, '1').endOfMonthPrimary).toEqual([500, 500, 500])
    expect(row(r, 'unassigned').endOfMonthPrimary).toEqual([0, -100, -100])
  })
})

describe('balance by account: assignment', () => {
  it('infers the account of bills (latest charge) and categories (largest spend)', () => {
    const r = run(
      [],
      {
        accounts: [account({ id: '1', name: 'A', currentBalance: 1000 }), account({ id: '2', name: 'B', currentBalance: 1000 })],
        bills: [bill({ id: 'b1', startDate: '2026-01-10' })],
        transactions: [
          tx({ date: '2026-09-10', amount: 10, billId: 'b1', sourceId: '1' }),
          tx({ date: '2026-10-10', amount: 10, billId: 'b1', sourceId: '2' }),
          tx({ date: '2026-10-05', amount: 300, category: 'Supermercado', sourceId: '1' }),
          tx({ date: '2026-10-06', amount: 50, category: 'Supermercado', sourceId: '2' }),
        ],
      },
      {},
      1,
    )
    expectInvariant(r)
    // Supermercado: mean (0 + 350) / 2 = 175 a month, all from account 1.
    expect(row(r, '1').endOfMonthPrimary).toEqual([825, 650])
    // b1: overdue on Nov 10 (counted today) and Dec 10, from account 2.
    expect(row(r, '2').endOfMonthPrimary).toEqual([990, 980])
    expect(r.accountBalances.rows.some((a) => a.id === 'unassigned')).toBe(false)
  })

  it('uses defaultAccountId and incomeAccountId when the item has no account', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-10', amount: 100 }), income({ id: 'i', date: '2026-12-01', amount: 40 })],
      { accounts: [account({ id: '1', name: 'A' }), account({ id: '2', name: 'B' })] },
      accounts({ defaultAccountId: '1', incomeAccountId: '2' }),
      1,
    )
    expectInvariant(r)
    // The 40 of income land in account 2 and are allocated to account 1 (the only spending account) on Dec 1.
    expect(r.accountBalances.transfers).toEqual([{ date: '2026-12-01', fromId: '2', toId: '1', amountPrimary: 40, reason: 'allocation' }])
    expect(row(r, '1').endOfMonthPrimary).toEqual([0, -60])
    expect(row(r, '2').endOfMonthPrimary).toEqual([0, 0])
    // Income account first.
    expect(r.accountBalances.rows.map((a) => a.id)).toEqual(['2', '1'])
  })
})

describe('balance by account: credit cards', () => {
  const cardData = (extra: Partial<ProjectionData> = {}) => ({
    accounts: [account({ id: '1', name: 'Main', currentBalance: 3000 }), account({ id: 'c', name: 'Card', role: 'ccAsset', currentBalance: -800 })],
    transactions: [tx({ date: '2026-11-27', amount: 100, category: 'Restaurantes', sourceId: 'c' })],
    ...extra,
  })

  it('cut in the past, pay day in the future: statement = debt at the cut', () => {
    const r = run([], cardData(), accounts({ cards: [{ accountId: 'c', cutDay: 25, payDay: 6, fromAccountId: '1', rule: 'statement' }] }))
    expectInvariant(r)
    // Debt at the Nov 25 cut = 800 − 100 spent after it.
    expect(r.accountBalances.transfers).toEqual([
      { date: '2026-12-06', fromId: '1', toId: 'c', amountPrimary: 700, reason: 'cardPayment' },
      { date: '2027-01-06', fromId: '1', toId: 'c', amountPrimary: 100, reason: 'cardPayment' },
    ])
    expect(row(r, 'c').endOfMonthPrimary).toEqual([-800, -100, 0])
    expect(row(r, '1').endOfMonthPrimary).toEqual([3000, 2300, 2200])
    expect(r.warnings.some((w) => w.code === 'insufficientFunds')).toBe(false)
  })

  it('pay day 1 after cut 25 falls on the 1st of next month', () => {
    const r = run([], cardData(), accounts({ cards: [{ accountId: 'c', cutDay: 25, payDay: 1, fromAccountId: '1', rule: 'statement' }] }))
    expect(r.accountBalances.transfers[0]).toMatchObject({ date: '2026-12-01', amountPrimary: 700 })
  })

  it('future cut: card flows charged after the cut are paid the next statement', () => {
    const r = run(
      [],
      {
        accounts: [account({ id: '1', name: 'Main', currentBalance: 2000 }), account({ id: 'c', name: 'Card', role: 'ccAsset', currentBalance: 0 })],
        bills: [bill({ id: 'b1', amountMin: 50, amountMax: 50, startDate: '2026-01-20' })],
        transactions: [tx({ date: '2026-10-20', amount: 50, billId: 'b1', sourceId: 'c' })],
      },
      accounts({ cards: [{ accountId: 'c', cutDay: 25, payDay: 1, fromAccountId: '1', rule: 'statement' }] }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers).toEqual([
      { date: '2027-01-01', fromId: '1', toId: 'c', amountPrimary: 100, reason: 'cardPayment' },
    ])
    expect(row(r, 'c').endOfMonthPrimary).toEqual([-50, -100, -50])
    expect(row(r, '1').endOfMonthPrimary).toEqual([2000, 2000, 1900])
  })

  const fixedData = {
    accounts: [account({ id: '1', name: 'Main', currentBalance: 5000 }), account({ id: 'c', name: 'Card', role: 'ccAsset', currentBalance: -1000 })],
    bills: [bill({ id: 'b1', amountMin: 300, amountMax: 300, startDate: '2026-01-01', paidDatesThisMonth: ['2026-11-01'] })],
    transactions: [tx({ date: '2026-10-01', amount: 300, billId: 'b1', sourceId: 'c' })],
  }

  it('rule fixed pays min(fixedAmount, debt) and warns when the debt grows', () => {
    const r = run([], fixedData, accounts({ cards: [{ accountId: 'c', cutDay: 25, payDay: 6, fromAccountId: '1', rule: 'fixed', fixedAmount: 100 }] }))
    expectInvariant(r)
    expect(r.accountBalances.transfers.map((t) => [t.date, t.amountPrimary])).toEqual([
      ['2026-12-06', 100],
      ['2027-01-06', 100],
    ])
    const growing = r.warnings.filter((w) => w.code === 'cardDebtGrowing')
    expect(growing.map((w) => [w.month, w.accountId, w.amount])).toEqual([
      ['2026-12', 'c', 1200],
      ['2027-01', 'c', 1400],
    ])
  })

  it('paymentOverride replaces the amount of the month the payment falls in', () => {
    const r = run(
      [],
      fixedData,
      accounts({
        cards: [
          { accountId: 'c', cutDay: 25, payDay: 6, fromAccountId: '1', rule: 'fixed', fixedAmount: 100, paymentOverrides: [{ month: '2027-01', amount: 1500 }] },
        ],
      }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers.map((t) => [t.date, t.amountPrimary])).toEqual([
      ['2026-12-06', 100],
      ['2027-01-06', 1500],
    ])
    expect(row(r, 'c').endOfMonthPrimary[2]).toBe(0)
    expect(r.warnings.filter((w) => w.code === 'cardDebtGrowing').map((w) => w.month)).toEqual(['2026-12'])
  })

  it('a card that is not an asset account is ignored with a warning', () => {
    const r = run(
      [],
      { accounts: [account({ id: '1' }), account({ id: 'L', type: 'liabilities' })] },
      accounts({ cards: [{ accountId: 'L', cutDay: 1, payDay: 10, fromAccountId: '1', rule: 'statement' }] }),
    )
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig').map((w) => w.accountId)).toEqual(['L'])
    expect(r.accountBalances.transfers).toEqual([])
  })
})

describe('balance by account: allocation, cover and shortages', () => {
  it('allocates to the spending account what it needs on the day the salary arrives', () => {
    const r = run(
      [income({ id: 'salary', date: '2026-12-01', amount: 3000, currency: 'USD', destinationAccountId: 'wise', repeat: { every: 'month' } })],
      {
        ratesUsed: USD,
        accounts: [
          account({ id: 'ab', name: 'ABANCA', currentBalance: 107 }),
          account({ id: 'wise', name: 'Wise USD', currency: 'USD', currentBalance: 500 }),
          account({ id: 'card', name: 'Visa', role: 'ccAsset', currentBalance: -2500 }),
        ],
      },
      accounts({
        incomeAccountId: 'wise',
        cards: [{ accountId: 'card', cutDay: 25, payDay: 1, fromAccountId: 'ab', rule: 'statement' }],
      }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers).toEqual([
      { date: '2026-12-01', fromId: 'ab', toId: 'card', amountPrimary: 2500, reason: 'cardPayment' },
      { date: '2026-12-01', fromId: 'wise', toId: 'ab', amountPrimary: 2393, reason: 'allocation' },
    ])
    expect(row(r, 'ab').endOfMonthPrimary[1]).toBe(0)
    // Wise: 450 + 2700 − 2393 = 757 EUR = 841.11 USD (no fund configured: the residual stays).
    expect(row(r, 'wise').endOfMonthPrimary[1]).toBe(757)
    expect(row(r, 'wise').endOfMonth[1]).toBe(841.11)
    expect(r.accountBalances.rows.map((a) => a.id)).toEqual(['wise', 'ab', 'card'])
    expect(r.warnings.filter((w) => ['insufficientFunds', 'topUpNeeded', 'overdraft'].includes(w.code))).toEqual([])
  })

  it('without income days, today covers the needs until the end of next month', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-10', amount: 300, sourceAccountId: 'a' }), payment({ id: 'q', date: '2026-12-20', amount: 50, sourceAccountId: 'a' })],
      { accounts: [account({ id: 'a', name: 'Small', currentBalance: 100 }), account({ id: 'b', name: 'Big', currentBalance: 1000 })] },
      accounts({ incomeAccountId: 'b' }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers).toEqual([{ date: '2026-11-29', fromId: 'b', toId: 'a', amountPrimary: 250, reason: 'allocation' }])
    expect(row(r, 'a').minPrimary).toBe(0)
  })

  it('without an income account only the fund covers, at the end of the day (cards never count as short)', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-10', amount: 300, sourceAccountId: 'a' }), payment({ id: 'q', date: '2026-12-20', amount: 50, sourceAccountId: 'a' })],
      {
        accounts: [
          account({ id: 'a', name: 'Small', currentBalance: 100 }),
          account({ id: 'b', name: 'Big', currentBalance: 1000 }),
          account({ id: 'c', name: 'Card', role: 'ccAsset', currentBalance: -400 }),
        ],
      },
      accounts({ fundAccountId: 'b' }),
    )
    expectInvariant(r)
    // Cover is aggregated per (from, to, month), dated at the first one: 200 on Dec 10 + 50 on Dec 20.
    expect(r.accountBalances.transfers).toEqual([{ date: '2026-12-10', fromId: 'b', toId: 'a', amountPrimary: 250, reason: 'cover' }])
    expect(row(r, 'a').minPrimary).toBe(0)
    expect(r.warnings.some((w) => w.code === 'insufficientFunds')).toBe(false)
  })

  it('a shortage nobody can cover gives one insufficientFunds warning for the run', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-10', amount: 300, sourceAccountId: 'a' }), payment({ id: 'q', date: '2026-12-20', amount: 50, sourceAccountId: 'a' })],
      { accounts: [account({ id: 'a', name: 'Small', currentBalance: 100 }), account({ id: 'b', name: 'Big', currentBalance: 0 })] },
      accounts({ incomeAccountId: 'b' }),
    )
    expectInvariant(r)
    const w = r.warnings.filter((x) => x.code === 'insufficientFunds')
    expect(w).toEqual([
      {
        code: 'insufficientFunds',
        month: '2026-12',
        accountId: 'a',
        date: '2026-12-10',
        amount: -250,
        message: 'Not enough money in the income account and the fund from 2026-12-10: Small short 200.00 EUR (worst total shortfall of all accounts 250.00 EUR on 2026-12-20). Money sitting in other accounts is not used',
      },
    ])
    expect(r.warnings.some((x) => x.code === 'overdraft' || x.code === 'topUpNeeded')).toBe(false)
    expect(row(r, 'a').minPrimary).toBe(-250)
    expect(row(r, 'a').minDate).toBe('2026-12-20')
  })
})

describe('accounts configuration', () => {
  it('old stored configs without accounts parse with the default', () => {
    const c = parseConfig({ horizonMonths: 6, rangeMode: 'max' })
    expect(c.accounts).toEqual({ cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} })
    expect(defaultConfig().accounts).toEqual({ cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} })
    const { accounts: _omit, ...old } = defaultConfig()
    const strict = CashflowConfigSchema.safeParse(old)
    expect(strict.success && strict.data.accounts).toEqual({ cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} })
  })

  it('the tolerant parser keeps valid fields and drops invalid cards one by one', () => {
    const c = parseConfig({
      accounts: {
        incomeAccountId: 'wise',
        operatingAccountIds: 'nope',
        cards: [
          { accountId: 'c', cutDay: 25, payDay: 1, fromAccountId: 'ab', rule: 'statement' },
          { accountId: 'd', cutDay: 25, payDay: 1, fromAccountId: 'ab', rule: 'fixed' },
          { accountId: 'e', cutDay: 40, payDay: 1, fromAccountId: 'ab', rule: 'statement' },
        ],
      },
    })
    expect(c.accounts).toEqual({
      incomeAccountId: 'wise',
      operatingAccountIds: 'nope', // deprecated: kept as stored (ignored; the engine warns deprecatedConfig)
      cards: [{ accountId: 'c', cutDay: 25, payDay: 1, fromAccountId: 'ab', rule: 'statement' }],
      nonSpendingAccountIds: [],
      categoryAccounts: {},
      billAccounts: {},
    })
    expect(parseConfig({ accounts: 'broken' }).accounts).toEqual({ cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} })
  })

  it('strict schema: rule fixed requires fixedAmount', () => {
    const base = defaultConfig()
    const card = { accountId: 'c', cutDay: 25, payDay: 1, fromAccountId: 'ab', rule: 'fixed' as const }
    expect(CashflowConfigSchema.safeParse({ ...base, accounts: { cards: [card] } }).success).toBe(false)
    expect(CashflowConfigSchema.safeParse({ ...base, accounts: { cards: [{ ...card, fixedAmount: 100 }] } }).success).toBe(true)
  })
})
