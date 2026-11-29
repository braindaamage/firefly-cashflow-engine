import { describe, expect, it } from 'vitest'
import { computeProjection, ItemSchema, round2 } from '../src/index.js'
import type { AccountsConfig, CategoryOverrideItem, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, config, data, tx } from './helpers.js'

const TODAY = '2026-11-29'
const CAT = 'Costos Bancarios'
const RATES = {
  CLP: { factor: 0.001, date: '2026-11-28', source: 'firefly' as const },
  USD: { factor: 0.9, date: '2026-11-28', source: 'firefly' as const },
}
const SPLITS = [
  { accountId: 'bcicard', amount: 4100, currency: 'CLP' },
  { accountId: 'wiseusd', amount: 29, currency: 'USD' },
]
const baseData = (extra: Partial<ProjectionData> = {}): Partial<ProjectionData> => ({
  ratesUsed: RATES,
  accounts: [
    account({ id: 'abcard', name: 'ABANCA TC', role: 'ccAsset', currentBalance: 0 }),
    account({ id: 'bcicard', name: 'BCI Visa', currency: 'CLP', role: 'ccAsset', currentBalance: 0 }),
    account({ id: 'wiseusd', name: 'Wise USD', currency: 'USD', currentBalance: 1000 }),
  ],
  ...extra,
})
const accountsCfg = (): { accounts: AccountsConfig } => ({
  accounts: { cards: [], nonSpendingAccountIds: [], categoryAccounts: { [CAT]: 'abcard' }, billAccounts: {} },
})
const override = (p: Partial<CategoryOverrideItem> = {}): CategoryOverrideItem =>
  ({ id: 'cb', kind: 'categoryOverride', status: 'fixed', category: CAT, from: '2026-12', to: '2027-03', amount: 35, currency: 'EUR', ...p }) as CategoryOverrideItem

function run(items: Item[], d: Partial<ProjectionData> = baseData()): ProjectionResult {
  return computeProjection({ today: TODAY, data: data(d), config: config({ horizonMonths: 5, ...accountsCfg() }), items })
}
/** Monthly movement (primary) of an account: end of month minus the previous one. */
function movement(r: ProjectionResult, id: string): number[] {
  const row = r.accountBalances.rows.find((x) => x.id === id)
  if (!row) throw new Error(`no row ${id}`)
  return row.endOfMonthPrimary.map((v, i) => round2(v - (i === 0 ? row.startPrimary : row.endOfMonthPrimary[i - 1]!)))
}
const noChecks = (r: ProjectionResult) => expect(r.accountBalances.check).toEqual(r.months.map(() => 0))
const assignmentsOf = (r: ProjectionResult) => r.accountBalances.assignments.filter((a) => a.key === CAT)

describe('accountSplits (0.7.0)', () => {
  it('real case: splits to the card and Wise, remainder to ABANCA TC, everything else unchanged', () => {
    const plain = run([override()])
    const split = run([override({ accountSplits: SPLITS })])
    // 35 − 4.1 − 26.1 = 4.8 left for ABANCA TC in each month of the override.
    expect(movement(split, 'bcicard').slice(1, 5)).toEqual([-4.1, -4.1, -4.1, -4.1])
    expect(movement(split, 'wiseusd').slice(1, 5)).toEqual([-26.1, -26.1, -26.1, -26.1])
    expect(movement(split, 'abcard').slice(1, 5)).toEqual([-4.8, -4.8, -4.8, -4.8])
    expect(movement(split, 'abcard')[5]).toBe(0)
    expect(movement(plain, 'abcard').slice(1, 5)).toEqual([-35, -35, -35, -35])
    // Category rows, totals, balance, plan/actual: identical.
    expect(split.variable).toEqual(plain.variable)
    expect(split.balance).toEqual(plain.balance)
    expect(split.net).toEqual(plain.net)
    expect(split.outflow).toEqual(plain.outflow)
    expect(split.currentMonth).toEqual(plain.currentMonth)
    // The sum of the three accounts is what ABANCA alone paid.
    const sum = (r: ProjectionResult, ids: string[]) => movement(r, ids[0]!).map((_, i) => round2(ids.reduce((s, id) => s + movement(r, id)[i]!, 0)))
    expect(sum(split, ['abcard', 'bcicard', 'wiseusd'])).toEqual(sum(plain, ['abcard', 'bcicard', 'wiseusd']))
    noChecks(split)
    expect(split.warnings.filter((w) => w.code === 'splitsExceedCategory')).toEqual([])
  })

  it('assignments list one entry per split plus the normal one', () => {
    const r = run([override({ accountSplits: SPLITS })])
    expect(assignmentsOf(r).map((a) => [a.accountId, a.source]).sort()).toEqual([
      ['abcard', 'config'],
      ['bcicard', 'split'],
      ['wiseusd', 'split'],
    ])
    expect(assignmentsOf(run([override()])).map((a) => a.source)).toEqual(['config'])
  })

  it('current month: splits follow the pending fraction (plan − actual)', () => {
    const d = baseData({ transactions: [tx({ date: '2026-11-10', amount: 14, category: CAT, sourceId: 'abcard' })] })
    const r = run([override({ from: '2026-11', accountSplits: SPLITS })], d)
    const plain = run([override({ from: '2026-11' })], d)
    // pending 21 of 35 → splits scaled by 0.6
    expect(movement(r, 'bcicard')[0]).toBe(-2.46)
    expect(movement(r, 'wiseusd')[0]).toBe(-15.66)
    expect(movement(r, 'abcard')[0]).toBe(-2.88)
    expect(r.variable).toEqual(plain.variable)
    expect(r.balance).toEqual(plain.balance)
    noChecks(r)
  })

  it('splits exceeding the category: warning once per item, remainder 0, proportional scale-down', () => {
    const r = run([override({ amount: 20, accountSplits: SPLITS })])
    const w = r.warnings.filter((x) => x.code === 'splitsExceedCategory')
    expect(w).toHaveLength(1)
    expect(w[0]).toMatchObject({ itemId: 'cb', month: '2026-12' })
    // 4.1 + 26.1 = 30.2 scaled to 20
    expect(movement(r, 'bcicard')[1]).toBe(round2((20 * 4.1) / 30.2) * -1)
    expect(round2(movement(r, 'bcicard')[1]! + movement(r, 'wiseusd')[1]!)).toBe(-20)
    expect(movement(r, 'abcard')[1]).toBe(0)
    expect(r.balance).toEqual(run([override({ amount: 20 })]).balance)
    noChecks(r)
  })

  it('split from/to window limits the months', () => {
    const r = run([override({ accountSplits: [{ ...SPLITS[0]!, from: '2027-01', to: '2027-02' }] })])
    expect(movement(r, 'bcicard').slice(1, 5)).toEqual([0, -4.1, -4.1, 0])
    expect(movement(r, 'abcard').slice(1, 5)).toEqual([-35, -30.9, -30.9, -35])
    noChecks(r)
  })

  it('invalid split account falls back into the remainder with invalidAccountsConfig', () => {
    const r = run([override({ accountSplits: [{ accountId: 'nope', amount: 10, currency: 'EUR' }, SPLITS[0]!] })])
    expect(movement(r, 'abcard').slice(1, 5)).toEqual([-30.9, -30.9, -30.9, -30.9])
    expect(r.warnings.filter((w) => w.code === 'invalidAccountsConfig' && w.accountId === 'nope')).toHaveLength(1)
    expect(assignmentsOf(r).some((a) => a.accountId === 'nope')).toBe(false)
    noChecks(r)
  })

  it('missing rate skips that split and reports missingRate', () => {
    const r = run([override({ accountSplits: [{ accountId: 'wiseusd', amount: 29, currency: 'GBP' }] })])
    expect(movement(r, 'wiseusd').every((v) => v === 0)).toBe(true)
    expect(movement(r, 'abcard')[1]).toBe(-35)
    expect(r.warnings.some((w) => w.code === 'missingRate' && w.currency === 'GBP')).toBe(true)
    noChecks(r)
  })

  it('schedule on the override still works: splits stay fixed, the remainder follows the schedule', () => {
    const r = run([override({ schedule: [{ from: '2027-01', amount: 50 }], accountSplits: SPLITS })])
    expect(movement(r, 'abcard').slice(1, 5)).toEqual([-4.8, -19.8, -19.8, -19.8])
    expect(movement(r, 'bcicard').slice(1, 5)).toEqual([-4.1, -4.1, -4.1, -4.1])
    noChecks(r)
  })

  describe('validation', () => {
    const parse = (p: Partial<CategoryOverrideItem>) => ItemSchema.safeParse(override(p))
    it('accepts valid splits and strict entries', () => {
      expect(parse({ accountSplits: SPLITS }).success).toBe(true)
      expect(parse({ accountSplits: [{ ...SPLITS[0]!, extra: 1 } as never] }).success).toBe(false)
      expect(parse({ accountSplits: [{ ...SPLITS[0]!, amount: 0 }] }).success).toBe(false)
    })
    it('rejects to < from and entries outside the override window', () => {
      expect(parse({ accountSplits: [{ ...SPLITS[0]!, from: '2027-02', to: '2027-01' }] }).success).toBe(false)
      expect(parse({ accountSplits: [{ ...SPLITS[0]!, from: '2026-11' }] }).success).toBe(false)
      expect(parse({ accountSplits: [{ ...SPLITS[0]!, to: '2027-04' }] }).success).toBe(false)
    })
    it('rejects duplicate accounts with overlapping months, accepts disjoint ones', () => {
      expect(parse({ accountSplits: [{ ...SPLITS[0]! }, { ...SPLITS[0]!, from: '2027-02' }] }).success).toBe(false)
      expect(parse({ accountSplits: [{ ...SPLITS[0]!, to: '2027-01' }, { ...SPLITS[0]!, from: '2027-02' }] }).success).toBe(true)
    })
  })
})
