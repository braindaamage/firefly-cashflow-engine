import { describe, expect, it } from 'vitest'
import { CashflowConfigSchema, computeProjection, defaultConfig, parseConfig, round2 } from '../src/index.js'
import type { AccountsConfig, CashflowConfig, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, config, data, income, payment } from './helpers.js'

const TODAY = '2026-11-29'
const CLP = { CLP: { factor: 0.001, date: '2026-11-28', source: 'firefly' as const } }

function run(items: Item[], d: Partial<ProjectionData>, c: Partial<CashflowConfig> = {}, horizonMonths = 7) {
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
    expect(round2(r.accountBalances.rows.reduce((s, a) => s + a.endOfMonthPrimary[i]!, 0))).toBe(r.balance[i])
  })
}
const moves = (r: ProjectionResult, month?: string) =>
  r.accountBalances.transfers.filter((t) => !month || t.date.startsWith(month)).map((t) => [t.date, t.reason, t.fromId, t.toId, t.amountPrimary])

// ── The real case ──
// Salary 5000 into Wise on the last business day (Nov 30 2026). Wise pays 100 (day 1) and 200 (day 9);
// BCI (CLP) pays an instalment of 865628 CLP on day 1 and its card on day 6; ABANCA pays the rent (1300) and
// its card on day 1; the fund (Trade Republic) pays utilities (150) on day 10; BBVA pays a tax of 2000 in June.
const MONTHS = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']
const realItems = (extra: Item[] = []): Item[] => [
  income({ id: 'salary', date: '2026-11-30', amount: 5000, destinationAccountId: 'wise', repeat: { every: 'month', day: 'lastBusinessDay' } }),
  ...MONTHS.flatMap((m) => [
    payment({ id: `w1-${m}`, date: `${m}-01`, amount: 100, sourceAccountId: 'wise' }),
    payment({ id: `w9-${m}`, date: `${m}-09`, amount: 200, sourceAccountId: 'wise' }),
    payment({ id: `bci-${m}`, date: `${m}-01`, amount: 865628, currency: 'CLP', sourceAccountId: 'bci' }),
    payment({ id: `rent-${m}`, date: `${m}-01`, amount: 1300, sourceAccountId: 'ab' }),
    payment({ id: `util-${m}`, date: `${m}-10`, amount: 150, sourceAccountId: 'tr' }),
  ]),
  payment({ id: 'tax', date: '2027-06-15', amount: 2000, sourceAccountId: 'bbva' }),
  ...extra,
]
const realData: Partial<ProjectionData> = {
  ratesUsed: CLP,
  accounts: [
    account({ id: 'wise', name: 'Wise', currentBalance: 0 }),
    account({ id: 'bci', name: 'BCI', currency: 'CLP', currentBalance: 0 }),
    account({ id: 'bcicard', name: 'BCI Visa', currency: 'CLP', role: 'ccAsset', currentBalance: -300000 }),
    account({ id: 'ab', name: 'ABANCA', currentBalance: 0 }),
    account({ id: 'abcard', name: 'ABANCA Visa', role: 'ccAsset', currentBalance: -400 }),
    account({ id: 'tr', name: 'Trade Republic', currentBalance: 1000 }),
    account({ id: 'bbva', name: 'BBVA', currentBalance: 0 }),
  ],
}
const realAccounts = (p: Partial<AccountsConfig> = {}) =>
  accounts({
    incomeAccountId: 'wise',
    fundAccountId: 'tr',
    cards: [
      { accountId: 'bcicard', cutDay: 25, payDay: 6, fromAccountId: 'bci', rule: 'statement' },
      { accountId: 'abcard', cutDay: 25, payDay: 1, fromAccountId: 'ab', rule: 'statement' },
    ],
    ...p,
  })

const short = (r: ProjectionResult) => r.warnings.filter((w) => w.code === 'insufficientFunds')
const assetRows = (r: ProjectionResult) => r.accountBalances.rows.filter((x) => x.kind === 'asset')

describe('0.6.0 single policy: the real case', () => {
  const r = run(realItems(), realData, realAccounts())

  it('the allocation on payday gives each spending account exactly its need until the day before the next salary', () => {
    expectInvariant(r)
    // Today (Nov 29) is also an allocation day, but its window ends on Nov 29 and nobody needs anything yet.
    expect(moves(r, '2026-11')).toEqual([
      ['2026-11-30', 'allocation', 'wise', 'ab', 1700], // rent 1300 + ABANCA card 400 on Dec 1
      ['2026-11-30', 'allocation', 'wise', 'bci', 1165.63], // instalment 865628 CLP on Dec 1 + BCI card 300000 CLP on Dec 6
      ['2026-11-30', 'fund', 'wise', 'tr', 1834.37], // 5000 − 2865.63 − the 300 Wise pays itself before Dec 31
    ])
    expect(row(r, 'bci').currency).toBe('CLP')
    // Shown in CLP from the rounded primary amount (1165.63 / 0.001), as for every account.
    expect(row(r, 'bci').endOfMonth[0]).toBe(1165630)
    // Wise keeps exactly its own payments of Dec 1 and Dec 9; the fund gets the rest.
    expect(row(r, 'wise').endOfMonthPrimary[0]).toBe(300)
    expect(row(r, 'tr').endOfMonthPrimary[0]).toBe(2834.37)
    // Each window ends at exactly 0: at the end of December the accounts only hold January's need.
    expect(moves(r, '2026-12')).toEqual([
      ['2026-12-01', 'cardPayment', 'ab', 'abcard', 400],
      ['2026-12-06', 'cardPayment', 'bci', 'bcicard', 300],
      ['2026-12-31', 'allocation', 'wise', 'ab', 1300],
      ['2026-12-31', 'allocation', 'wise', 'bci', 865.63],
      ['2026-12-31', 'fund', 'wise', 'tr', 2534.37],
    ])
    expect(row(r, 'ab').endOfMonthPrimary[1]).toBe(1300)
    expect(row(r, 'bci').endOfMonthPrimary[1]).toBe(865.63)
  })

  it('no account is ever negative and BBVA gets its June tax on the May payday', () => {
    for (const x of assetRows(r)) expect(x.minPrimary, x.id).toBeGreaterThanOrEqual(0)
    expect(moves(r, '2027-05')).toContainEqual(['2027-05-31', 'allocation', 'wise', 'bbva', 2000])
    expect(row(r, 'bbva').endOfMonthPrimary).toEqual([0, 0, 0, 0, 0, 0, 2000, 0])
    expect(short(r)).toEqual([])
    expect(r.warnings.filter((w) => ['overdraft', 'topUpNeeded', 'invalidAccountsConfig', 'deprecatedConfig'].includes(w.code))).toEqual([])
    expect(r.accountBalances.rows.map((x) => x.id)).toEqual(['wise', 'tr', 'ab', 'bbva', 'bci', 'abcard', 'bcicard'])
  })

  it('the legacy surplusAccountId gives the same result as fundAccountId', () => {
    const legacy = run(realItems(), realData, realAccounts({ fundAccountId: undefined, surplusAccountId: 'tr' }))
    expect(legacy.accountBalances).toEqual(r.accountBalances)
    expect(legacy.warnings).toEqual(r.warnings)
  })
})

describe('0.6.0 single policy: total shortages', () => {
  it('a month where the total is short: one insufficientFunds for the run and minBeforeIncome negative', () => {
    const r = run(realItems([payment({ id: 'big', date: '2027-02-10', amount: 20000, sourceAccountId: 'ab' })]), realData, realAccounts())
    expectInvariant(r)
    expect(short(r)).toEqual([
      {
        code: 'insufficientFunds',
        month: '2027-02',
        accountId: 'ab',
        date: '2027-02-10',
        amount: -12546.88,
        message: 'Not enough money in the income account and the fund from 2027-02-10: ABANCA short 12546.88 EUR (worst total shortfall of all accounts 12546.88 EUR on 2027-02-10). Money sitting in other accounts is not used',
      },
    ])
    expect(r.minBeforeIncome.value[3]).toBe(-12546.88)
    expect(r.minBeforeIncome.date[3]).toBe('2027-02-10')
    // Needs are served in date order: BCI's Feb 1 instalment is not starved by ABANCA's Feb 10 payment
    // (the run starts on Feb 10 and only ABANCA is short that day). The income account never goes below 0.
    expect(row(r, 'wise').minPrimary).toBe(0)
    expect(r.warnings.some((w) => w.code === 'overdraft' || w.code === 'topUpNeeded')).toBe(false)
  })

  it('separate runs of short days give separate warnings', () => {
    const r = run(
      [
        income({ id: 'sal', date: '2026-11-30', amount: 1000, destinationAccountId: 'wise', repeat: { every: 'month', day: 'lastBusinessDay' } }),
        payment({ id: 'a', date: '2026-12-10', amount: 1500, sourceAccountId: 'ab' }),
        payment({ id: 'b', date: '2027-02-10', amount: 1600, sourceAccountId: 'ab' }),
      ],
      { accounts: [account({ id: 'wise', name: 'Wise' }), account({ id: 'ab', name: 'ABANCA' })] },
      accounts({ incomeAccountId: 'wise' }),
      3,
    )
    expectInvariant(r)
    // Dec 10–30 short 500 (the Dec 31 salary covers it and the other 500 stay in Wise, no fund);
    // Feb 10–25 short 100 (the Jan 29 allocation could only give the 1500 Wise had).
    expect(short(r).map((w) => [w.date, w.amount, w.message])).toEqual([
      ['2026-12-10', -500, 'Not enough money in the income account and the fund from 2026-12-10: ABANCA short 500.00 EUR (worst total shortfall of all accounts 500.00 EUR on 2026-12-10). Money sitting in other accounts is not used'],
      ['2027-02-10', -100, 'Not enough money in the income account and the fund from 2027-02-10: ABANCA short 100.00 EUR (worst total shortfall of all accounts 100.00 EUR on 2027-02-10). Money sitting in other accounts is not used'],
    ])
    expect(moves(r).filter((m) => m[1] === 'allocation')).toEqual([
      ['2026-11-30', 'allocation', 'wise', 'ab', 1000],
      ['2026-12-31', 'allocation', 'wise', 'ab', 500],
      ['2027-01-29', 'allocation', 'wise', 'ab', 1500],
      ['2027-02-26', 'allocation', 'wise', 'ab', 100],
    ])
  })

  it('the income account itself is covered by the fund at the end of the day', () => {
    const r = run(
      [payment({ id: 'w', date: '2026-12-03', amount: 400, sourceAccountId: 'wise' })],
      { accounts: [account({ id: 'wise', name: 'Wise', currentBalance: 100 }), account({ id: 'tr', name: 'Trade Republic', currentBalance: 1000 })] },
      accounts({ incomeAccountId: 'wise', fundAccountId: 'tr' }),
      1,
    )
    expectInvariant(r)
    // Today: Wise keeps its 100 for Dec 3 (nothing to the fund); Dec 3: it is 300 short and the fund covers it.
    expect(moves(r)).toEqual([['2026-12-03', 'cover', 'tr', 'wise', 300]])
    expect(short(r)).toEqual([])
  })
})

describe('0.6.0 deprecated configuration', () => {
  const old = {
    operatingAccountIds: ['ab', 'bci'],
    topUpSources: ['wise', 'nope'],
    topUpSourcesByAccount: { ab: ['tr'] },
    incomeBuffer: 200,
    surplusDay: 1,
    surplusMinBalance: 500,
    prefundAccountIds: ['bbva'],
  }

  it('removed options are ignored with one deprecatedConfig warning and no error', () => {
    const base = run(realItems(), realData, realAccounts())
    const r = run(realItems(), realData, realAccounts(old as Partial<AccountsConfig>))
    expect(r.accountBalances).toEqual(base.accountBalances)
    const w = r.warnings.filter((x) => x.code === 'deprecatedConfig')
    expect(w).toEqual([
      {
        code: 'deprecatedConfig',
        message:
          'accounts: operatingAccountIds, topUpSources, topUpSourcesByAccount, incomeBuffer, surplusDay, surplusMinBalance, prefundAccountIds are ignored since 0.6.0 (money between own accounts follows one automatic policy): remove them from the configuration',
      },
    ])
    expect(r.warnings.filter((x) => x.code === 'invalidAccountsConfig')).toEqual([])
    // An empty list was the old default: no warning for it.
    const empty = run([], realData, realAccounts({ operatingAccountIds: [] }), 1)
    expect(empty.warnings.some((x) => x.code === 'deprecatedConfig')).toBe(false)
    const one = run([], realData, realAccounts({ operatingAccountIds: ['ab'] }), 1)
    expect(one.warnings.find((x) => x.code === 'deprecatedConfig')!.message).toBe(
      'accounts: operatingAccountIds is ignored since 0.6.0 (money between own accounts follows one automatic policy): remove it from the configuration',
    )
  })

  it('stored and written configs with removed options still validate', () => {
    const stored = { ...defaultConfig(), accounts: { incomeAccountId: 'wise', surplusAccountId: 'tr', cards: [], ...old } }
    expect(CashflowConfigSchema.safeParse(stored).success).toBe(true)
    // Even with values the old schema rejected (they are never read).
    expect(CashflowConfigSchema.safeParse({ ...stored, accounts: { ...stored.accounts, surplusDay: 40, incomeBuffer: -1 } }).success).toBe(true)
    const parsed = parseConfig(stored)
    expect(parsed.accounts).toMatchObject({ incomeAccountId: 'wise', surplusAccountId: 'tr', ...old })
    expect(parseConfig({ accounts: { cards: [] } }).accounts).toEqual({ cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} })
  })
})
