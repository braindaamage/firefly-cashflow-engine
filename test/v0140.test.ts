import { describe, expect, it } from 'vitest'
import { CashflowConfigSchema, computeProjection, defaultConfig, parseConfig, round2 } from '../src/index.js'
import type { AccountsConfig, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, config, data, income, payment } from './helpers.js'

const TODAY = '2026-11-29'
const CLP = { CLP: { factor: 0.001, date: '2026-11-28', source: 'firefly' as const } }
const MONTHS = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']

// Salary into Wise (last business day); BCI (CLP) needs its instalment; ABANCA and BBVA are funded from the fund (Trade Republic).
const items = (): Item[] => [
  income({ id: 'salary', date: '2026-11-30', amount: 5000, destinationAccountId: 'wise', repeat: { every: 'month', day: 'lastBusinessDay' } }),
  ...MONTHS.flatMap((m) => [
    payment({ id: `bci-${m}`, date: `${m}-01`, amount: 865628, currency: 'CLP', sourceAccountId: 'bci' }),
    payment({ id: `rent-${m}`, date: `${m}-01`, amount: 1300, sourceAccountId: 'ab' }),
    payment({ id: `util-${m}`, date: `${m}-10`, amount: 150, sourceAccountId: 'tr' }),
  ]),
  payment({ id: 'tax', date: '2027-06-15', amount: 2000, sourceAccountId: 'bbva' }),
]
const mkData = (tr = 1000): Partial<ProjectionData> => ({
  ratesUsed: CLP,
  accounts: [
    account({ id: 'wise', name: 'Wise', currentBalance: 0 }),
    account({ id: 'bci', name: 'BCI', currency: 'CLP', currentBalance: 0 }),
    account({ id: 'ab', name: 'ABANCA', currentBalance: 0 }),
    account({ id: 'tr', name: 'Trade Republic', currentBalance: tr }),
    account({ id: 'bbva', name: 'BBVA', currentBalance: 0 }),
  ],
})
function run(p: Partial<AccountsConfig> = {}, tr = 1000, extra: Item[] = []): ProjectionResult {
  const accounts: AccountsConfig = { cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {}, incomeAccountId: 'wise', fundAccountId: 'tr', ...p }
  return computeProjection({ today: TODAY, data: data(mkData(tr)), config: config({ horizonMonths: 7, accounts }), items: [...items(), ...extra] })
}
const moves = (r: ProjectionResult, month: string) =>
  r.accountBalances.transfers.filter((t) => t.date.startsWith(month)).map((t) => [t.date, t.reason, t.fromId, t.toId])
const invalid = (r: ProjectionResult) => r.warnings.filter((w) => w.code === 'invalidAccountsConfig')
const FUNDED = { fundedVia: { ab: 'tr', bbva: 'tr' } }

describe('0.14.0 fundedVia', () => {
  const base = run()
  const via = run(FUNDED)

  it('salary day: Wise→BCI, Wise→fund, fund→ABANCA and fund→BBVA', () => {
    const m = moves(via, '2026-11')
    expect(m).toEqual([
      ['2026-11-30', 'allocation', 'wise', 'bci'],
      ['2026-11-30', 'fund', 'wise', 'tr'],
      ['2026-11-30', 'allocation', 'tr', 'ab'],
    ])
    // BBVA only needs money in June
    expect(moves(via, '2027-05').some((t) => t[2] === 'wise' && t[3] === 'ab')).toBe(false)
    expect(moves(via, '2027-05').some((t) => t[3] === 'bbva' && t[2] === 'tr')).toBe(true)
    expect(via.accountBalances.transfers.some((t) => t.reason !== 'fund' && t.fromId === 'wise' && (t.toId === 'ab' || t.toId === 'bbva'))).toBe(false)
    expect(base.accountBalances.transfers.some((t) => t.fromId === 'wise' && t.toId === 'ab')).toBe(true)
  })

  it('month-end balances are identical to the run without fundedVia and the invariant holds', () => {
    expect(via.accountBalances.rows.map((r) => [r.id, r.endOfMonthPrimary])).toEqual(base.accountBalances.rows.map((r) => [r.id, r.endOfMonthPrimary]))
    expect(via.accountBalances.check).toEqual(via.months.map(() => 0))
    via.months.forEach((_, i) => expect(round2(via.accountBalances.rows.reduce((s, a) => s + a.endOfMonthPrimary[i]!, 0))).toBe(via.balance[i]))
    expect(invalid(via)).toEqual([])
  })

  it('when the fund cannot cover, insufficientFunds is reported and the income account does not step in', () => {
    // Tiny fund and a big extra tax in ABANCA: Wise has money but ab only draws from the fund.
    const r = run(FUNDED, 0, [payment({ id: 'big', date: '2026-12-05', amount: 4000, sourceAccountId: 'ab' })])
    const noVia = run({}, 0, [payment({ id: 'big', date: '2026-12-05', amount: 4000, sourceAccountId: 'ab' })])
    expect(r.warnings.some((w) => w.code === 'insufficientFunds')).toBe(true)
    expect(r.accountBalances.transfers.some((t) => t.fromId === 'wise' && t.toId === 'ab')).toBe(false)
    expect(r.accountBalances.check).toEqual(r.months.map(() => 0))
    expect(noVia.accountBalances.transfers.some((t) => t.fromId === 'wise' && t.toId === 'ab')).toBe(true)
  })

  it('invalid entries are warned and ignored one by one', () => {
    const r = run({ fundedVia: { ab: 'tr', ghost: 'tr', bbva: 'bbva', bci: 'bbva', wise: 'tr' } })
    const ids = invalid(r).map((w) => w.accountId).sort()
    expect(ids).toEqual(['bbva', 'bci', 'ghost'])
    // ab and wise (income account funded by the fund) stay valid
    expect(moves(r, '2026-11').some((t) => t[2] === 'tr' && t[3] === 'ab')).toBe(true)
  })

  it('a source that is not the fund or income account is invalid; no fund account means invalid', () => {
    expect(invalid(run({ fundAccountId: undefined, fundedVia: { ab: 'tr' } })).some((w) => w.accountId === 'ab')).toBe(true)
  })

  it('schema: strict accepts fundedVia, lenient drops bad entries, old configs parse', () => {
    const acc = { cards: [], fundedVia: { ab: 'tr' } }
    expect(CashflowConfigSchema.parse({ ...defaultConfig(), accounts: acc }).accounts.fundedVia).toEqual({ ab: 'tr' })
    const lenient = parseConfig({ ...defaultConfig(), accounts: { cards: [], fundedVia: { ab: 'tr', x: 5, y: '' } } })
    expect(lenient.accounts.fundedVia).toEqual({ ab: 'tr' })
    const old = parseConfig({ ...defaultConfig(), accounts: { cards: [], incomeAccountId: 'wise' } })
    expect(old.accounts).not.toHaveProperty('fundedVia')
    expect(parseConfig({ ...defaultConfig(), accounts: { cards: [], fundedVia: 'bad' } }).accounts).not.toHaveProperty('fundedVia')
  })
})
