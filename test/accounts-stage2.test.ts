import { describe, expect, it } from 'vitest'
import { CashflowConfigSchema, computeProjection, defaultConfig, parseConfig, round2 } from '../src/index.js'
import type { AccountsConfig, CashflowConfig, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, bill, config, data, income, payment, tx } from './helpers.js'

const TODAY = '2026-11-29'

function run(items: Item[], d: Partial<ProjectionData>, c: Partial<CashflowConfig> = {}, horizonMonths = 2) {
  return computeProjection({ today: TODAY, data: data(d), config: config({ horizonMonths, ...c }), items })
}
function accounts(p: Partial<AccountsConfig>): { accounts: AccountsConfig } {
  return { accounts: { operatingAccountIds: [], cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {}, ...p } }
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
  const base = (extra: Partial<AccountsConfig> = {}) => ({
    items: [
      payment({ id: 'big', date: '2026-12-05', amount: 1500, sourceAccountId: 'ab' }),
      payment({ id: 'anthropic', date: '2026-12-09', amount: 200, sourceAccountId: 'wise' }),
      payment({ id: 'termius', date: '2026-12-27', amount: 50, sourceAccountId: 'wise' }),
    ] as Item[],
    d: { accounts: [account({ id: 'ab', name: 'ABANCA', currentBalance: 0 }), account({ id: 'wise', name: 'Wise', currentBalance: 1000 })] },
    c: accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'], ...extra }),
  })

  it('keeps what the income account will pay itself until the end of the month', () => {
    const { items, d, c } = base()
    const r = run(items, d, c)
    expectInvariant(r)
    // 1000 − (200 + 50 still to pay this month) = 750 available on Dec 5.
    expect(r.accountBalances.transfers).toEqual([{ date: '2026-12-05', fromId: 'wise', toId: 'ab', amountPrimary: 750, reason: 'autoTopUp' }])
    expect(row(r, 'wise').minPrimary).toBe(0)
    expect(row(r, 'wise').endOfMonthPrimary[1]).toBe(0)
    expect(row(r, 'ab').endOfMonthPrimary[1]).toBe(-750)
    const od = r.warnings.filter((w) => w.code === 'overdraft')
    expect(od.map((w) => [w.accountId, w.cause])).toEqual([['ab', 'insufficientFunds']])
  })

  it('reserves card payments made from the income account', () => {
    const { d } = base({ cards: [{ accountId: 'card', cutDay: 1, payDay: 20, fromAccountId: 'wise', rule: 'fixed', fixedAmount: 300 }] })
    const r = run(
      [payment({ id: 'big', date: '2026-12-05', amount: 1500, sourceAccountId: 'ab' })],
      { accounts: [...d.accounts, account({ id: 'card', name: 'Visa', role: 'ccAsset', currentBalance: -2000 })] },
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'], cards: [{ accountId: 'card', cutDay: 1, payDay: 20, fromAccountId: 'wise', rule: 'fixed', fixedAmount: 300 }] }),
    )
    expectInvariant(r)
    // Wise pays 300 to the card on Dec 20: only 700 can go to ABANCA on Dec 5.
    expect(r.accountBalances.transfers.filter((t) => t.reason === 'autoTopUp')).toEqual([
      { date: '2026-12-05', fromId: 'wise', toId: 'ab', amountPrimary: 700, reason: 'autoTopUp' },
    ])
    // Dec ends at 0 (not below); January's payment has no top-up because Wise is not an operating account.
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

describe('aggregated top-up transfers', () => {
  it('one transfer per receiving account and month, dated at the first top-up', () => {
    const r = run(
      [
        payment({ id: 'a', date: '2026-12-05', amount: 300, sourceAccountId: 'ab' }),
        payment({ id: 'b', date: '2026-12-12', amount: 200, sourceAccountId: 'ab' }),
        payment({ id: 'c', date: '2026-12-20', amount: 100, sourceAccountId: 'ab' }),
        payment({ id: 'd', date: '2027-01-03', amount: 50, sourceAccountId: 'ab' }),
      ],
      { accounts: [account({ id: 'ab', name: 'ABANCA' }), account({ id: 'wise', name: 'Wise', currentBalance: 5000 })] },
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'] }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers).toEqual([
      { date: '2026-12-05', fromId: 'wise', toId: 'ab', amountPrimary: 600, reason: 'autoTopUp' },
      { date: '2027-01-03', fromId: 'wise', toId: 'ab', amountPrimary: 50, reason: 'autoTopUp' },
    ])
    expect(row(r, 'ab').minPrimary).toBe(0)
    expect(row(r, 'wise').endOfMonthPrimary).toEqual([5000, 4400, 4350])
  })
})

describe('overdraft causes', () => {
  const pay = [payment({ id: 'p', date: '2026-12-10', amount: 100, sourceAccountId: 'ab' })]
  const accs = { accounts: [account({ id: 'ab', name: 'ABANCA' }), account({ id: 'wise', name: 'Wise USD' })] }
  const od = (r: ProjectionResult) => r.warnings.filter((w) => w.code === 'overdraft')

  it('operating with an income account: insufficientFunds', () => {
    const w = od(run(pay, accs, accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'] })))
    expect(w).toHaveLength(1)
    expect(w[0]!.cause).toBe('insufficientFunds')
    expect(w[0]!.message.endsWith('— not enough funds overall: the income account (Wise USD) had nothing available after its own payments this month')).toBe(true)
  })

  it('not operating: notOperating', () => {
    const w = od(run(pay, accs, accounts({ incomeAccountId: 'wise' })))
    expect(w[0]!.cause).toBe('notOperating')
    expect(w[0]!.message.endsWith('— not in operatingAccountIds, so no automatic top-ups')).toBe(true)
  })

  it('operating without an income account: noIncomeAccount', () => {
    const w = od(run(pay, accs, accounts({ operatingAccountIds: ['ab'] })))
    expect(w[0]!.cause).toBe('noIncomeAccount')
    expect(w[0]!.message).toContain('no income account configured')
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
    const old = parseConfig({ accounts: { incomeAccountId: 'w', operatingAccountIds: ['a'], cards: [] } })
    expect(old.accounts).toEqual({ incomeAccountId: 'w', operatingAccountIds: ['a'], cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} })
    const mixed = parseConfig({ accounts: { operatingAccountIds: ['a'], nonSpendingAccountIds: 'x', categoryAccounts: { Ropa: 'B', Bad: '' }, billAccounts: { b: 3, c: '7' } } })
    expect(mixed.accounts).toMatchObject({ operatingAccountIds: ['a'], nonSpendingAccountIds: [], categoryAccounts: { Ropa: 'B' }, billAccounts: { c: '7' } }) // bad entries dropped one by one
    const { accounts: _omit, ...legacy } = defaultConfig()
    expect(CashflowConfigSchema.safeParse(legacy).success).toBe(true)
    const strictOld = CashflowConfigSchema.safeParse({ ...legacy, accounts: { operatingAccountIds: [], cards: [] } })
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
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'], cards: [{ accountId: 'card', cutDay: 1, payDay: 20, fromAccountId: 'wise', rule: 'fixed', fixedAmount: 300 }] }),
    )
    expectInvariant(r)
    // The card owes nothing, so nothing is reserved for it: the whole 500 is topped up on Dec 5.
    expect(r.accountBalances.transfers.filter((t) => t.reason === 'autoTopUp')).toEqual([{ date: '2026-12-05', fromId: 'wise', toId: 'ab', amountPrimary: 500, reason: 'autoTopUp' }])
    expect(r.warnings.some((w) => w.code === 'overdraft')).toBe(false)
  })
})

describe('surplus account', () => {
  const accs = (wise = 1000) => ({
    accounts: [account({ id: 'wise', name: 'Wise', currentBalance: wise }), account({ id: 'sav', name: 'Savings', currentBalance: 0 }), account({ id: 'ab', name: 'ABANCA', currentBalance: 0 })],
  })
  const surplus = (r: ProjectionResult) => r.accountBalances.transfers.filter((t) => t.reason === 'surplus')

  it('moves the leftover on the last day of each month; the income account ends at the buffer', () => {
    const r = run(
      [income({ id: 'sal', date: '2026-12-01', amount: 500, destinationAccountId: 'wise' }), payment({ id: 'p', date: '2026-12-10', amount: 100, sourceAccountId: 'wise' })],
      accs(),
      accounts({ incomeAccountId: 'wise', surplusAccountId: 'sav', incomeBuffer: 200 }),
    )
    expectInvariant(r)
    expect(surplus(r)).toEqual([
      { date: '2026-11-30', fromId: 'wise', toId: 'sav', amountPrimary: 800, reason: 'surplus' },
      { date: '2026-12-31', fromId: 'wise', toId: 'sav', amountPrimary: 400, reason: 'surplus' },
    ])
    expect(row(r, 'wise').endOfMonthPrimary).toEqual([200, 200, 200])
    expect(row(r, 'sav').endOfMonthPrimary).toEqual([800, 1200, 1200])
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig')).toEqual([])
  })

  it('surplusDay mid-month reserves the income account own later payments', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-20', amount: 300, sourceAccountId: 'wise' })],
      accs(),
      accounts({ incomeAccountId: 'wise', surplusAccountId: 'sav', surplusDay: 15 }),
    )
    expectInvariant(r)
    // Nov 15 is past: first move is Dec 15, keeping the 300 still to pay on Dec 20; the payment is then covered.
    expect(surplus(r)).toEqual([{ date: '2026-12-15', fromId: 'wise', toId: 'sav', amountPrimary: 700, reason: 'surplus' }])
    expect(row(r, 'wise').endOfMonthPrimary).toEqual([1000, 0, 0])
    expect(row(r, 'sav').endOfMonthPrimary).toEqual([0, 700, 700])
    expect(row(r, 'wise').minPrimary).toBe(0)
  })

  it('surplusDay is clamped to the month length and counts today', () => {
    const r = run([], accs(), accounts({ incomeAccountId: 'wise', surplusAccountId: 'sav', surplusDay: 29 }), 3)
    expect(surplus(r).map((t) => t.date)).toEqual(['2026-11-29'])
    const r2 = run([payment({ id: 'x', date: '2027-02-02', amount: 10, sourceAccountId: 'ab' })], { accounts: accs(0).accounts }, accounts({ incomeAccountId: 'wise', surplusAccountId: 'sav', surplusDay: 31 }), 3)
    expect(surplus(r2)).toEqual([])
    const r3 = run([income({ id: 'i', date: '2027-02-01', amount: 100, destinationAccountId: 'wise' })], { accounts: accs(0).accounts }, accounts({ incomeAccountId: 'wise', surplusAccountId: 'sav', surplusDay: 31 }), 3)
    expectInvariant(r3)
    expect(surplus(r3).map((t) => t.date)).toEqual(['2027-02-28'])
  })

  it('the buffer is in the income account currency (USD income, EUR primary)', () => {
    const r = run(
      [],
      { accounts: [account({ id: 'wise', name: 'Wise USD', currency: 'USD', currentBalance: 1000, pcCurrentBalance: 900 }), account({ id: 'sav', name: 'Savings' })] },
      accounts({ incomeAccountId: 'wise', surplusAccountId: 'sav', incomeBuffer: 100 }),
      1,
    )
    expectInvariant(r)
    // factor 0.9: 100 USD = 90 EUR stay behind.
    expect(surplus(r)).toEqual([{ date: '2026-11-30', fromId: 'wise', toId: 'sav', amountPrimary: 810, reason: 'surplus' }])
    expect(row(r, 'wise').endOfMonthPrimary[0]).toBe(90)
    expect(row(r, 'wise').endOfMonth[0]).toBe(100)
  })

  it('without an income account there is no surplus', () => {
    const r = run([], accs(), accounts({ surplusAccountId: 'sav' }))
    expect(surplus(r)).toEqual([])
    expectInvariant(r)
  })

  it('an invalid surplus account warns and turns the feature off', () => {
    for (const id of ['ghost', 'wise', 'card']) {
      const r = run(
        [],
        { accounts: [...accs().accounts, account({ id: 'card', name: 'Visa', role: 'ccAsset' })] },
        accounts({ incomeAccountId: 'wise', surplusAccountId: id }),
      )
      expect(surplus(r)).toEqual([])
      expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig').map((w) => w.accountId)).toEqual([id])
      expectInvariant(r)
    }
  })

  it('a surplus account that is also operating gets top-ups when short and the surplus at month end', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-05', amount: 300, sourceAccountId: 'sav' })],
      accs(),
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['sav'], surplusAccountId: 'sav' }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers).toEqual([
      { date: '2026-11-30', fromId: 'wise', toId: 'sav', amountPrimary: 1000, reason: 'surplus' },
    ])
    // Dec 5: Savings pays 300 from the 1000 it already holds; no top-up needed.
    expect(row(r, 'sav').endOfMonthPrimary).toEqual([1000, 700, 700])
    const r2 = run(
      [payment({ id: 'p', date: '2026-12-05', amount: 300, sourceAccountId: 'sav' }), income({ id: 'i', date: '2026-12-02', amount: 100, destinationAccountId: 'wise' })],
      accs(0),
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['sav'], surplusAccountId: 'sav' }),
    )
    expectInvariant(r2)
    // Wise has 100 on Dec 2: it tops up Savings (100 of the 300) on Dec 5; nothing left for the surplus at month end.
    expect(r2.accountBalances.transfers).toEqual([{ date: '2026-12-05', fromId: 'wise', toId: 'sav', amountPrimary: 100, reason: 'autoTopUp' }])
    // Later income first covers what Savings still lacks (aggregated into the Dec 5 top-up: 100 + 200); the rest is surplus at month end.
    const r3 = run(
      [payment({ id: 'p', date: '2026-12-05', amount: 300, sourceAccountId: 'sav' }), income({ id: 'i', date: '2026-12-02', amount: 100, destinationAccountId: 'wise' }), income({ id: 'j', date: '2026-12-20', amount: 250, destinationAccountId: 'wise' })],
      accs(0),
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['sav'], surplusAccountId: 'sav' }),
    )
    expectInvariant(r3)
    expect(r3.accountBalances.transfers.map((t) => [t.date, t.reason, t.amountPrimary])).toEqual([
      ['2026-12-05', 'autoTopUp', 300],
      ['2026-12-31', 'surplus', 50],
    ])
  })

  it('configs without the new fields still parse; the new fields fall back on their own', () => {
    const old = parseConfig({ accounts: { incomeAccountId: 'w', operatingAccountIds: [], cards: [] } })
    expect(old.accounts.surplusAccountId).toBeUndefined()
    const bad = parseConfig({ accounts: { incomeAccountId: 'w', surplusAccountId: 'sav', surplusDay: 40, incomeBuffer: -5 } })
    expect(bad.accounts).toMatchObject({ incomeAccountId: 'w', surplusAccountId: 'sav' })
    expect(bad.accounts.surplusDay).toBeUndefined()
    expect(bad.accounts.incomeBuffer).toBeUndefined()
    const ok = parseConfig({ accounts: { surplusAccountId: 'sav', surplusDay: 15, incomeBuffer: 50 } })
    expect(ok.accounts).toMatchObject({ surplusAccountId: 'sav', surplusDay: 15, incomeBuffer: 50 })
    expect(CashflowConfigSchema.safeParse({ ...defaultConfig(), accounts: { operatingAccountIds: [], cards: [], surplusDay: 32 } }).success).toBe(false)
    expect(CashflowConfigSchema.safeParse({ ...defaultConfig(), accounts: { operatingAccountIds: [], cards: [], surplusAccountId: 'a', surplusDay: 31, incomeBuffer: 0 } }).success).toBe(true)
  })
})
