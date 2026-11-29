import { describe, expect, it } from 'vitest'
import { CashflowConfigSchema, computeProjection, defaultConfig, parseConfig, round2 } from '../src/index.js'
import type { AccountsConfig, CashflowConfig, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, bill, config, data, income, payment, tx } from './helpers.js'

const TODAY = '2026-11-29'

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
const assign = (r: ProjectionResult, kind: 'bill' | 'category', key: string) =>
  r.accountBalances.assignments.filter((a) => a.kind === kind && a.key === key).map((a) => [a.accountId, a.source])

describe('income account reserve', () => {
  const base = () => ({
    items: [
      payment({ id: 'big', date: '2026-12-05', amount: 1500, sourceAccountId: 'ab' }),
      payment({ id: 'anthropic', date: '2026-12-09', amount: 200, sourceAccountId: 'wise' }),
      payment({ id: 'termius', date: '2026-12-27', amount: 50, sourceAccountId: 'wise' }),
    ] as Item[],
    d: { accounts: [account({ id: 'ab', name: 'ABANCA', currentBalance: 0 }), account({ id: 'wise', name: 'Wise', currentBalance: 1000 })] },
  })

  it('allocation keeps what the income account will pay itself in the window; the rest is a total shortage', () => {
    const { items, d } = base()
    const r = run(items, d, accounts({ incomeAccountId: 'wise' }))
    expectInvariant(r)
    // No income days: today's window runs to the end of December. 1000 − (200 + 50) = 750 available.
    expect(r.accountBalances.transfers).toEqual([{ date: '2026-11-29', fromId: 'wise', toId: 'ab', amountPrimary: 750, reason: 'allocation' }])
    expect(row(r, 'wise').minPrimary).toBe(0)
    expect(row(r, 'wise').endOfMonthPrimary[1]).toBe(0)
    expect(row(r, 'ab').endOfMonthPrimary[1]).toBe(-750)
    const w = r.warnings.filter((x) => x.code === 'insufficientFunds')
    expect(w.map((x) => [x.accountId, x.date, x.amount])).toEqual([['ab', '2026-12-05', -750]])
    expect(w[0]!.message).toBe('Not enough money in the income account and the fund from 2026-12-05: ABANCA short 750.00 EUR (worst total shortfall of all accounts 750.00 EUR on 2026-12-05). Money sitting in other accounts is not used')
  })

  it('reserves card payments made from the income account', () => {
    const { d } = base()
    const r = run(
      [payment({ id: 'big', date: '2026-12-05', amount: 1500, sourceAccountId: 'ab' })],
      { accounts: [...d.accounts, account({ id: 'card', name: 'Visa', role: 'ccAsset', currentBalance: -2000 })] },
      accounts({ incomeAccountId: 'wise', cards: [{ accountId: 'card', cutDay: 1, payDay: 20, fromAccountId: 'wise', rule: 'fixed', fixedAmount: 300 }] }),
    )
    expectInvariant(r)
    // Wise pays 300 to the card on Dec 20: only 700 can go to ABANCA.
    expect(r.accountBalances.transfers.filter((t) => t.reason === 'allocation')).toEqual([
      { date: '2026-11-29', fromId: 'wise', toId: 'ab', amountPrimary: 700, reason: 'allocation' },
    ])
    expect(row(r, 'wise').endOfMonthPrimary[1]).toBe(0)
  })
})

describe('nonSpendingAccountIds', () => {
  const d: Partial<ProjectionData> = {
    accounts: [
      account({ id: '1', name: 'Spend', currentBalance: 1000 }),
      account({ id: '2', name: 'Savings', currentBalance: 1000 }),
      account({ id: '3', name: 'Default', currentBalance: 1000 }),
    ],
    bills: [bill({ id: 'b1', name: 'Gym', startDate: '2026-01-10' }), bill({ id: 'b2', name: 'Only savings', startDate: '2026-01-10' })],
    transactions: [
      tx({ date: '2026-09-10', amount: 10, billId: 'b1', sourceId: '1' }),
      tx({ date: '2026-10-10', amount: 10, billId: 'b1', sourceId: '2' }),
      tx({ date: '2026-10-10', amount: 10, billId: 'b2', sourceId: '2' }),
      tx({ date: '2026-10-05', amount: 100, category: 'Supermercado', sourceId: '1' }),
      tx({ date: '2026-10-06', amount: 500, category: 'Supermercado', sourceId: '2' }),
      tx({ date: '2026-10-07', amount: 60, category: 'Ropa', sourceId: '2' }),
    ],
  }

  it('never infers those accounts; falls to the next one or the default', () => {
    const r = run([], d, accounts({ defaultAccountId: '3', nonSpendingAccountIds: ['2'] }), 1)
    expectInvariant(r)
    expect(assign(r, 'category', 'Supermercado')).toEqual([['1', 'inferred']])
    expect(assign(r, 'category', 'Ropa')).toEqual([['3', 'default']])
    expect(assign(r, 'bill', 'b1')).toEqual([['1', 'inferred']])
    expect(assign(r, 'bill', 'b2')).toEqual([['3', 'default']])
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig')).toEqual([])
  })

  it('without the setting the largest spender and the latest charge win', () => {
    const r = run([], d, accounts({ defaultAccountId: '3' }), 1)
    expect(assign(r, 'category', 'Supermercado')).toEqual([['2', 'inferred']])
    expect(assign(r, 'bill', 'b1')).toEqual([['2', 'inferred']])
  })

  it('warns about ids that are not ledger assets', () => {
    const r = run([], d, accounts({ nonSpendingAccountIds: ['ghost'] }), 1)
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig').map((w) => w.accountId)).toEqual(['ghost'])
  })
})

describe('aggregated cover transfers', () => {
  it('one transfer per (from, to, month), dated at the first cover', () => {
    const r = run(
      [
        payment({ id: 'a', date: '2026-12-05', amount: 300, sourceAccountId: 'ab' }),
        payment({ id: 'b', date: '2026-12-12', amount: 200, sourceAccountId: 'ab' }),
        payment({ id: 'c', date: '2026-12-20', amount: 100, sourceAccountId: 'ab' }),
        payment({ id: 'd', date: '2027-01-03', amount: 50, sourceAccountId: 'ab' }),
      ],
      { accounts: [account({ id: 'ab', name: 'ABANCA' }), account({ id: 'tr', name: 'Trade Republic', currentBalance: 5000 })] },
      accounts({ fundAccountId: 'tr' }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers).toEqual([
      { date: '2026-12-05', fromId: 'tr', toId: 'ab', amountPrimary: 600, reason: 'cover' },
      { date: '2027-01-03', fromId: 'tr', toId: 'ab', amountPrimary: 50, reason: 'cover' },
    ])
    expect(row(r, 'ab').minPrimary).toBe(0)
    expect(row(r, 'tr').endOfMonthPrimary).toEqual([5000, 4400, 4350])
  })
})

describe('stage 2: configurable accounts and item accountId', () => {
  const d: Partial<ProjectionData> = {
    accounts: [
      account({ id: 'A', name: 'Acc A', currentBalance: 1000 }),
      account({ id: 'B', name: 'Acc B', currentBalance: 1000 }),
      account({ id: 'C', name: 'Acc C', currentBalance: 1000 }),
      account({ id: 'D', name: 'Acc D', currentBalance: 1000 }),
      account({ id: 'L', name: 'Loan', type: 'liabilities', currentBalance: -500, liabilityType: 'loan' }),
    ],
    bills: [bill({ id: 'b1', name: 'Gym', amountMin: 10, amountMax: 10, startDate: '2026-01-10' })],
    transactions: [
      tx({ date: '2026-10-10', amount: 10, billId: 'b1', sourceId: 'A' }),
      tx({ date: '2026-10-05', amount: 120, category: 'Supermercado', sourceId: 'A' }),
    ],
  }
  const billAdj = (over: Record<string, unknown>) =>
    ({ id: 'adj', kind: 'billAdjustment', status: 'fixed', billId: 'b1', from: '2026-12-01', until: '2026-12-31', amount: 10, ...over }) as Item
  const catOv = (over: Record<string, unknown>) =>
    ({ id: 'ov', kind: 'categoryOverride', status: 'fixed', category: 'Supermercado', from: '2026-12', amount: 300, currency: 'EUR', ...over }) as Item

  it('item accountId > config map > inferred > default', () => {
    const r = run(
      [billAdj({ accountId: 'C' }), catOv({ accountId: 'C' })],
      d,
      accounts({ defaultAccountId: 'D', billAccounts: { b1: 'B' }, categoryAccounts: { Supermercado: 'B' } }),
    )
    expectInvariant(r)
    // Gym: Nov (overdue, today) and Jan on the config account, Dec on the item account.
    expect(assign(r, 'bill', 'b1')).toEqual([
      ['C', 'item'],
      ['B', 'config'],
    ])
    expect(assign(r, 'category', 'Supermercado')).toEqual([
      ['C', 'item'],
      ['B', 'config'],
    ])
    // Dec: bill 10 on C, category override 300 on C (config account B only where the override does not cover).
    expect(row(r, 'C').endOfMonthPrimary[1]).toBe(690)
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig')).toEqual([])
  })

  it('without items: config > inferred > default, and inference still applies when nothing is configured', () => {
    const none = run([], d, accounts({ defaultAccountId: 'D' }), 1)
    expect(assign(none, 'bill', 'b1')).toEqual([['A', 'inferred']])
    expect(assign(none, 'category', 'Supermercado')).toEqual([['A', 'inferred']])
    const cfg = run([], d, accounts({ defaultAccountId: 'D', billAccounts: { b1: 'B' }, categoryAccounts: { Supermercado: 'C' } }), 1)
    expect(assign(cfg, 'bill', 'b1')).toEqual([['B', 'config']])
    expect(assign(cfg, 'category', 'Supermercado')).toEqual([['C', 'config']])
    // Cards are valid spending accounts.
    const card = run(
      [],
      { ...d, accounts: [...d.accounts!, account({ id: 'K', name: 'Visa', role: 'ccAsset', currentBalance: 0 })] },
      accounts({ billAccounts: { b1: 'K' } }),
      1,
    )
    expect(assign(card, 'bill', 'b1')).toEqual([['K', 'config']])
    expect(card.warnings.filter((w) => w.code === 'invalidAccountsConfig')).toEqual([])
  })

  it('invalid configured or item accounts warn once per id and fall through', () => {
    const r = run(
      [billAdj({ accountId: 'ghost' })],
      d,
      accounts({ defaultAccountId: 'D', billAccounts: { b1: 'L' }, categoryAccounts: { Supermercado: 'ghost' } }),
    )
    expectInvariant(r)
    // Item ghost → config L (liability) → inferred A.
    expect(assign(r, 'bill', 'b1')).toEqual([['A', 'inferred']])
    expect(assign(r, 'category', 'Supermercado')).toEqual([['A', 'inferred']])
    const w = r.warnings.filter((x) => x.code === 'invalidAccountsConfig')
    expect(w.map((x) => x.accountId).sort()).toEqual(['L', 'ghost'])
  })

  it('invalid item account falls to the default when nothing is inferred', () => {
    const r = run([billAdj({ accountId: 'ghost' })], { ...d, transactions: [] }, accounts({ defaultAccountId: 'D' }), 1)
    expect(assign(r, 'bill', 'b1')).toEqual([['D', 'default']])
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig')).toHaveLength(1)
  })

  it('assignments are sorted by kind then label and carry names', () => {
    const r = run(
      [],
      {
        ...d,
        bills: [...d.bills!, bill({ id: 'b0', name: 'Aaa', startDate: '2026-01-10' })],
        transactions: [...d.transactions!, tx({ date: '2026-10-06', amount: 10, category: 'Ropa', sourceId: 'B' })],
      },
      accounts({}),
      1,
    )
    expect(r.accountBalances.assignments).toEqual([
      { kind: 'bill', key: 'b0', label: 'Aaa', accountId: 'unassigned', accountName: 'Unassigned', source: 'unassigned' },
      { kind: 'bill', key: 'b1', label: 'Gym', accountId: 'A', accountName: 'Acc A', source: 'inferred' },
      { kind: 'category', key: 'Ropa', label: 'Ropa', accountId: 'B', accountName: 'Acc B', source: 'inferred' },
      { kind: 'category', key: 'Supermercado', label: 'Supermercado', accountId: 'A', accountName: 'Acc A', source: 'inferred' },
    ])
  })
})

describe('stage 2: configuration schemas', () => {
  it('old configs parse; each new field falls back on its own', () => {
    const old = parseConfig({ accounts: { incomeAccountId: 'w', cards: [] } })
    expect(old.accounts).toEqual({ incomeAccountId: 'w', cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} })
    const mixed = parseConfig({ accounts: { nonSpendingAccountIds: 'x', categoryAccounts: { Ropa: 'B', Bad: '' }, billAccounts: { b: 3, c: '7' } } })
    expect(mixed.accounts).toMatchObject({ nonSpendingAccountIds: [], categoryAccounts: { Ropa: 'B' }, billAccounts: { c: '7' } }) // bad entries dropped one by one
    const { accounts: _omit, ...legacy } = defaultConfig()
    expect(CashflowConfigSchema.safeParse(legacy).success).toBe(true)
    const strictOld = CashflowConfigSchema.safeParse({ ...legacy, accounts: { cards: [] } })
    expect(strictOld.success && strictOld.data.accounts.categoryAccounts).toBeUndefined() // optional in the strict schema: the engine reads it with ?? {}
  })
})

describe('stage 2 review fixes', () => {
  it('the reserve for a fixed card is capped by its debt (no false overdraft)', () => {
    const r = run(
      [payment({ id: 'big', date: '2026-12-05', amount: 500, sourceAccountId: 'ab' })],
      {
        accounts: [
          account({ id: 'ab', name: 'ABANCA', currentBalance: 0 }),
          account({ id: 'wise', name: 'Wise', currentBalance: 600 }),
          account({ id: 'card', name: 'Visa', role: 'ccAsset', currentBalance: 0 }),
        ],
      },
      accounts({ incomeAccountId: 'wise', cards: [{ accountId: 'card', cutDay: 1, payDay: 20, fromAccountId: 'wise', rule: 'fixed', fixedAmount: 300 }] }),
    )
    expectInvariant(r)
    // The card owes nothing, so nothing is reserved for it: the whole 500 is allocated.
    expect(r.accountBalances.transfers.filter((t) => t.reason === 'allocation')).toEqual([{ date: '2026-11-29', fromId: 'wise', toId: 'ab', amountPrimary: 500, reason: 'allocation' }])
    expect(r.warnings.some((w) => w.code === 'insufficientFunds')).toBe(false)
  })
})

describe('fund account', () => {
  const accs = (wise = 1000) => ({
    accounts: [account({ id: 'wise', name: 'Wise', currentBalance: wise }), account({ id: 'sav', name: 'Savings', currentBalance: 0 }), account({ id: 'ab', name: 'ABANCA', currentBalance: 0 })],
  })
  const fund = (r: ProjectionResult) => r.accountBalances.transfers.filter((t) => t.reason === 'fund')

  it("moves the income account's residual on each allocation day, keeping its own payments of the window", () => {
    const r = run(
      [income({ id: 'sal', date: '2026-12-01', amount: 500, destinationAccountId: 'wise' }), payment({ id: 'p', date: '2026-12-10', amount: 100, sourceAccountId: 'wise' })],
      accs(),
      accounts({ incomeAccountId: 'wise', fundAccountId: 'sav' }),
    )
    expectInvariant(r)
    // Nov 29 (window to Nov 30): all 1000. Dec 1 (window to Jan 31): 500 − 100 still to pay on Dec 10.
    expect(fund(r)).toEqual([
      { date: '2026-11-29', fromId: 'wise', toId: 'sav', amountPrimary: 1000, reason: 'fund' },
      { date: '2026-12-01', fromId: 'wise', toId: 'sav', amountPrimary: 400, reason: 'fund' },
    ])
    expect(row(r, 'wise').endOfMonthPrimary).toEqual([0, 0, 0])
    expect(row(r, 'sav').endOfMonthPrimary).toEqual([1000, 1400, 1400])
    expect(r.accountBalances.rows.map((a) => a.id)).toEqual(['wise', 'sav', 'ab'])
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig' || w.code === 'deprecatedConfig')).toEqual([])
  })

  it('the legacy surplusAccountId works as the fund when fundAccountId is absent', () => {
    const r = run([], accs(), accounts({ incomeAccountId: 'wise', surplusAccountId: 'sav' }))
    expect(fund(r)).toEqual([{ date: '2026-11-29', fromId: 'wise', toId: 'sav', amountPrimary: 1000, reason: 'fund' }])
    // fundAccountId wins over the alias.
    const both = run([], accs(), accounts({ incomeAccountId: 'wise', fundAccountId: 'ab', surplusAccountId: 'sav' }))
    expect(fund(both).map((t) => t.toId)).toEqual(['ab'])
    expect(both.warnings.some((w) => w.code === 'deprecatedConfig')).toBe(false)
  })

  it('without an income account nothing goes to the fund', () => {
    const r = run([], accs(), accounts({ fundAccountId: 'sav' }))
    expect(fund(r)).toEqual([])
    expectInvariant(r)
  })

  it('an invalid fund account warns and turns the fund off', () => {
    for (const [key, id] of [['fundAccountId', 'ghost'], ['fundAccountId', 'wise'], ['surplusAccountId', 'card']] as const) {
      const r = run(
        [],
        { accounts: [...accs().accounts, account({ id: 'card', name: 'Visa', role: 'ccAsset' })] },
        accounts({ incomeAccountId: 'wise', [key]: id }),
      )
      expect(fund(r)).toEqual([])
      const w = r.warnings.filter((x) => x.code === 'invalidAccountsConfig')
      expect(w.map((x) => x.accountId)).toEqual([id])
      expect(w[0]!.message).toContain(`accounts.${key}`)
      expectInvariant(r)
    }
  })

  it('the fund backs the allocation after the income account, keeping its own payments', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-05', amount: 900, sourceAccountId: 'ab' }), payment({ id: 'u', date: '2026-12-20', amount: 150, sourceAccountId: 'sav' })],
      { accounts: [account({ id: 'wise', name: 'Wise', currentBalance: 500 }), account({ id: 'sav', name: 'Savings', currentBalance: 1000 }), account({ id: 'ab', name: 'ABANCA' })] },
      accounts({ incomeAccountId: 'wise', fundAccountId: 'sav' }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers.map((t) => [t.date, t.reason, t.fromId, t.toId, t.amountPrimary])).toEqual([
      ['2026-11-29', 'allocation', 'wise', 'ab', 500],
      ['2026-11-29', 'allocation', 'sav', 'ab', 400],
    ])
    expect(row(r, 'sav').minPrimary).toBe(450)
    expect(r.warnings.some((w) => w.code === 'insufficientFunds')).toBe(false)
  })

  it('stored configs parse: fundAccountId and the alias fall back on their own', () => {
    expect(parseConfig({ accounts: { incomeAccountId: 'w', cards: [] } }).accounts.fundAccountId).toBeUndefined()
    const c = parseConfig({ accounts: { incomeAccountId: 'w', fundAccountId: 5, surplusAccountId: 'sav' } })
    expect(c.accounts).toMatchObject({ incomeAccountId: 'w', surplusAccountId: 'sav' })
    expect(c.accounts.fundAccountId).toBeUndefined()
    expect(CashflowConfigSchema.safeParse({ ...defaultConfig(), accounts: { cards: [], fundAccountId: 'a' } }).success).toBe(true)
    expect(CashflowConfigSchema.safeParse({ ...defaultConfig(), accounts: { cards: [], fundAccountId: '' } }).success).toBe(false)
  })
})
