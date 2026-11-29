import { describe, expect, it } from 'vitest'
import { CashflowConfigSchema, computeProjection, defaultConfig, parseConfig, round2 } from '../src/index.js'
import type { AccountsConfig, CashflowConfig, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, config, data, payment } from './helpers.js'

const TODAY = '2026-11-29'

function run(items: Item[], d: Partial<ProjectionData>, c: Partial<CashflowConfig> = {}, horizonMonths = 2) {
  return computeProjection({ today: TODAY, data: data(d), config: config({ horizonMonths, ...c }), items })
}
function accounts(p: Partial<AccountsConfig>): { accounts: AccountsConfig } {
  return { accounts: { operatingAccountIds: [], cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {}, ...p } }
}
const row = (r: ProjectionResult, id: string) => r.accountBalances.rows.find((a) => a.id === id)!
function expectInvariant(r: ProjectionResult) {
  expect(r.accountBalances.check).toEqual(r.months.map(() => 0))
  r.months.forEach((_, i) => {
    expect(round2(r.accountBalances.rows.reduce((s, a) => s + a.endOfMonthPrimary[i]!, 0))).toBe(r.balance[i])
  })
}
const topUps = (r: ProjectionResult) => r.accountBalances.transfers.filter((t) => t.reason === 'autoTopUp').map((t) => [t.fromId, t.toId, t.amountPrimary])
const od = (r: ProjectionResult) => r.warnings.filter((w) => w.code === 'overdraft')
const accs = (bal: { wise?: number; tr?: number; ab?: number } = {}) => ({
  accounts: [
    account({ id: 'ab', name: 'BBVA', currentBalance: bal.ab ?? 0 }),
    account({ id: 'wise', name: 'Wise USD', currentBalance: bal.wise ?? 0 }),
    account({ id: 'tr', name: 'Trade Republic', currentBalance: bal.tr ?? 0 }),
  ],
})
const big = payment({ id: 'big', date: '2026-12-05', amount: 1500, sourceAccountId: 'ab' })

describe('topUpSources', () => {
  it('two sources: the income account first, then the next one', () => {
    const r = run(
      [big, payment({ id: 'later', date: '2026-12-09', amount: 200, sourceAccountId: 'wise' })],
      accs({ wise: 1000, tr: 5000 }),
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'], topUpSources: ['wise', 'tr'] }),
    )
    expectInvariant(r)
    // Wise keeps 200 for its own payment: 800 from Wise, the remaining 700 from Trade Republic (separate aggregated transfers).
    expect(topUps(r)).toEqual([['wise', 'ab', 800], ['tr', 'ab', 700]])
    expect(row(r, 'ab').minPrimary).toBe(0)
    expect(od(r)).toEqual([])
    const w = r.warnings.find((x) => x.code === 'topUpNeeded')!
    expect(w.message).toBe('BBVA would be at -1500.00 EUR on 2026-12-05: transfer 800.00 EUR from Wise USD and 700.00 EUR from Trade Republic before that day')
  })

  it('without topUpSources it is the income account only (v0.3.0 behaviour)', () => {
    const r = run([big], accs({ wise: 1000, tr: 5000 }), accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'] }))
    expectInvariant(r)
    expect(topUps(r)).toEqual([['wise', 'ab', 1000]])
    expect(row(r, 'tr').endOfMonthPrimary).toEqual([5000, 5000, 5000])
    expect(od(r)[0]!.message.endsWith('the income account (Wise USD) had nothing available after its own payments this month')).toBe(true)
  })

  it('aggregates per source and month', () => {
    const r = run(
      [big, payment({ id: 'b2', date: '2026-12-20', amount: 100, sourceAccountId: 'ab' })],
      accs({ wise: 1000, tr: 5000 }),
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'], topUpSources: ['wise', 'tr'] }),
    )
    expectInvariant(r)
    expect(topUps(r)).toEqual([['wise', 'ab', 1000], ['tr', 'ab', 600]])
  })

  it('surplusMinBalance is kept in the surplus account', () => {
    const r = run([big], accs({ tr: 1200 }), accounts({ operatingAccountIds: ['ab'], topUpSources: ['tr'], surplusAccountId: 'tr', incomeAccountId: 'wise', surplusMinBalance: 1000 }))
    expectInvariant(r)
    expect(topUps(r)).toEqual([['tr', 'ab', 200]])
    expect(row(r, 'tr').minPrimary).toBe(1000)
    expect(od(r)[0]!.cause).toBe('insufficientFunds')
  })

  it("the surplus account's own later bills are reserved", () => {
    const r = run(
      [big, payment({ id: 'trbill', date: '2026-12-20', amount: 300, sourceAccountId: 'tr' })],
      accs({ tr: 1000 }),
      accounts({ operatingAccountIds: ['ab'], topUpSources: ['tr'] }),
    )
    expectInvariant(r)
    expect(topUps(r)).toEqual([['tr', 'ab', 700]])
  })

  it('an invalid source id warns and is skipped', () => {
    const r = run([big], accs({ wise: 1000 }), accounts({ operatingAccountIds: ['ab'], topUpSources: ['nope', 'wise'] }))
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig').map((w) => w.accountId)).toEqual(['nope'])
    expect(topUps(r)).toEqual([['wise', 'ab', 1000]])
  })

  it('overdraft with every source empty: insufficientFunds naming all of them', () => {
    const r = run([payment({ id: 'p', date: '2026-12-10', amount: 100, sourceAccountId: 'ab' })], accs(), accounts({ operatingAccountIds: ['ab'], topUpSources: ['wise', 'tr'] }))
    expect(od(r)[0]!.cause).toBe('insufficientFunds')
    expect(od(r)[0]!.message.endsWith('— not enough funds overall: no top-up source (Wise USD, Trade Republic) had anything available after its own payments')).toBe(true)
  })

  it('an empty list means no top-up source configured (noIncomeAccount code)', () => {
    const r = run([big], accs({ wise: 1000 }), accounts({ operatingAccountIds: ['ab'], incomeAccountId: 'wise', topUpSources: [] }))
    expect(od(r)[0]!.cause).toBe('noIncomeAccount')
    expect(od(r)[0]!.message).toContain('no top-up source configured')
  })

  it('an operating source never tops itself up but receives from the others', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-05', amount: 400, sourceAccountId: 'tr' })],
      accs({ wise: 1000, tr: 100 }),
      accounts({ operatingAccountIds: ['tr'], topUpSources: ['tr', 'wise'] }),
    )
    expectInvariant(r)
    expect(topUps(r)).toEqual([['wise', 'tr', 300]])
  })

  it('old configs parse and the new fields fall back on their own', () => {
    expect(parseConfig({ accounts: { operatingAccountIds: [], cards: [] } }).accounts.topUpSources).toBeUndefined()
    const bad = parseConfig({ accounts: { incomeAccountId: 'w', topUpSources: 'x', topUpSourcesByAccount: [1], surplusMinBalance: -1 } })
    expect(bad.accounts).toMatchObject({ incomeAccountId: 'w' })
    expect(bad.accounts.topUpSources).toBeUndefined()
    expect(bad.accounts.topUpSourcesByAccount).toBeUndefined()
    expect(bad.accounts.surplusMinBalance).toBeUndefined()
    const ok = parseConfig({ accounts: { topUpSources: ['a', 3, 'b'], topUpSourcesByAccount: { x: ['a', 1], y: 'bad' }, surplusMinBalance: 50 } })
    expect(ok.accounts).toMatchObject({ topUpSources: ['a', 'b'], topUpSourcesByAccount: { x: ['a'] }, surplusMinBalance: 50 })
    const strict = { ...defaultConfig(), accounts: { operatingAccountIds: [], cards: [], topUpSources: ['a'], topUpSourcesByAccount: { x: ['a'] }, surplusMinBalance: 0 } }
    expect(CashflowConfigSchema.safeParse(strict).success).toBe(true)
    expect(CashflowConfigSchema.safeParse({ ...strict, accounts: { ...strict.accounts, surplusMinBalance: -1 } }).success).toBe(false)
  })
})

describe('topUpSourcesByAccount', () => {
  const cfg = (extra: Partial<AccountsConfig> = {}) =>
    accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'], topUpSources: ['wise', 'tr'], topUpSourcesByAccount: { ab: ['tr'] }, ...extra })

  it('uses only its own sources even when the default ones have plenty', () => {
    const r = run([big], accs({ wise: 5000, tr: 700 }), cfg())
    expectInvariant(r)
    expect(topUps(r)).toEqual([['tr', 'ab', 700]])
    expect(row(r, 'wise').endOfMonthPrimary[1]).toBe(5000)
    const w = r.warnings.find((x) => x.code === 'topUpNeeded')!
    expect(w.message).toBe('BBVA would be at -1500.00 EUR on 2026-12-05: transfer 700.00 EUR from Trade Republic before that day')
  })

  it('shortfall message names only those sources and never the income account', () => {
    const r = run([big], accs({ wise: 5000, tr: 700 }), cfg())
    expect(od(r)[0]!.cause).toBe('insufficientFunds')
    expect(od(r)[0]!.message.endsWith('— not enough in Trade Republic (the only top-up source for BBVA): short 800.00 EUR on 2026-12-05')).toBe(true)
    expect(od(r)[0]!.message).not.toContain('Wise')
  })

  it('other operating accounts keep the default sources, and a source never tops itself up', () => {
    const r = run(
      [payment({ id: 'p', date: '2026-12-05', amount: 400, sourceAccountId: 'tr' })],
      accs({ wise: 1000, tr: 100 }),
      cfg({ operatingAccountIds: ['ab', 'tr'] }),
    )
    expectInvariant(r)
    expect(topUps(r)).toEqual([['wise', 'tr', 300]])
  })

  it('invalid ids and destinations warn and are skipped', () => {
    const r = run([big], accs({ tr: 2000 }), cfg({ topUpSourcesByAccount: { ab: ['zzz', 'tr'], nope: ['tr'] } }))
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig').map((w) => w.accountId).sort()).toEqual(['nope', 'zzz'])
    expect(topUps(r)).toEqual([['tr', 'ab', 1500]])
  })
})

describe('top-ups after the surplus on the same day', () => {
  it('salary → surplus to Trade Republic → ABANCA fed only by Trade Republic, all on day 1 with no overdraft', async () => {
    const { income } = await import('./helpers.js')
    const r = run(
      [
        income({ id: 'sal', date: '2026-12-01', amount: 5000, destinationAccountId: 'wise' }),
        payment({ id: 'rent', date: '2026-12-01', amount: 3800, sourceAccountId: 'ab' }),
      ],
      accs({ wise: 0, tr: 0, ab: 0 }),
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab', 'tr'], topUpSources: ['wise'], topUpSourcesByAccount: { ab: ['tr'] }, surplusAccountId: 'tr', surplusDay: 1 }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers.filter((t) => t.date === '2026-12-01').map((t) => [t.reason, t.fromId, t.toId, t.amountPrimary])).toEqual([
      ['surplus', 'wise', 'tr', 5000],
      ['autoTopUp', 'tr', 'ab', 3800],
    ])
    expect(od(r)).toEqual([])
    expect(row(r, 'tr').endOfMonthPrimary[1]).toBe(1200)
  })
})
