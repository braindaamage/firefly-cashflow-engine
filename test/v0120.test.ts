import { describe, expect, it } from 'vitest'
import { compareScenarios, computeProjection } from '../src/index.js'
import type { AccountsConfig, CashflowConfig, IncomeItem, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, config, data, income, payment } from './helpers.js'

const TODAY = '2026-11-29'

function run(items: Item[], d: Partial<ProjectionData>, c: Partial<CashflowConfig> = {}, horizonMonths = 2) {
  return computeProjection({ today: TODAY, data: data(d), config: config({ horizonMonths, ...c }), items })
}
function accounts(p: Partial<AccountsConfig>): { accounts: AccountsConfig } {
  return { accounts: { cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {}, ...p } }
}
const salary = (p: Partial<IncomeItem> = {}) => income({ id: 'salary', date: '2026-12-15', amount: 3000, repeat: { every: 'month', day: 'lastBusinessDay' }, ...p })

describe('cashBeforeIncome', () => {
  const withCard = {
    accounts: [account({ id: 'main', name: 'Main', currentBalance: 1000 }), account({ id: 'c', name: 'Card', role: 'ccAsset', currentBalance: 0 })],
  }
  const cardCfg = accounts({ cards: [{ accountId: 'c', cutDay: 25, payDay: 6, fromAccountId: 'main', rule: 'statement' }] })

  it('card vs debit with the same total: same minBeforeIncome, different cash', () => {
    const viaCard = run([salary(), payment({ id: 'x', date: '2026-12-05', amount: 800, sourceAccountId: 'c' })], withCard, cardCfg, 3)
    const viaDebit = run([salary(), payment({ id: 'x', date: '2026-12-05', amount: 800, sourceAccountId: 'main' })], withCard, cardCfg, 3)
    expect(viaCard.minBeforeIncome.value).toEqual(viaDebit.minBeforeIncome.value)
    expect(viaCard.minBeforeIncome.value[1]).toBe(200)
    // Debit: cash falls on the 5th. Card: cash stays at 1000 until the card payment on Jan 6.
    expect(viaDebit.cashBeforeIncome.value[1]).toBe(200)
    expect(viaDebit.cashBeforeIncome.date[1]).toBe('2026-12-05')
    expect(viaCard.cashBeforeIncome.value[1]).toBe(1000)
    expect(viaCard.cashBeforeIncome.date[1]).toBeNull()
    expect(viaCard.cashBeforeIncome.value[1]!).toBeGreaterThan(viaDebit.cashBeforeIncome.value[1]!)
    // January: the card payment of Jan 6 is before the Jan income, so cash dips to the same level as the total.
    expect(viaCard.cashBeforeIncome.value[2]).toBe(viaCard.minBeforeIncome.value[2])
    expect(viaCard.cashBeforeIncome.date[2]).toBe('2027-01-06')
  })

  it('opening balance case: date null, no income that month uses the whole month', () => {
    const r = run([], { accounts: [account({ id: 'main', currentBalance: 500 })] }, {}, 1)
    expect(r.cashBeforeIncome).toEqual({ value: [500, 500], date: [null, null] })
    expect(r.warnings.some((w) => w.code === 'shortCashBeforeIncome')).toBe(false)
  })

  it('card debt is not counted, unassigned flows are', () => {
    const r = run(
      [payment({ id: 'u', date: '2026-12-10', amount: 300 })],
      { accounts: [account({ id: 'main', currentBalance: 100 }), account({ id: 'c', role: 'ccAsset', currentBalance: -900 })] },
      accounts({ cards: [{ accountId: 'c', cutDay: 25, payDay: 6, fromAccountId: 'main', rule: 'statement' }] }),
      1,
    )
    expect(r.minBeforeIncome.value[0]).toBe(-800)
    expect(r.cashBeforeIncome.value[0]).toBe(100)
  })

  it('warning aggregated per run of negative months', () => {
    const accs = { accounts: [account({ id: 'main', currentBalance: 1000 })] }
    const out = (id: string, date: string, amount: number) => payment({ id, date, amount, sourceAccountId: 'main' })
    const r = run([salary(), out('a', '2026-12-05', 1500), out('b', '2027-01-10', 3200)], accs, {}, 3)
    expect(r.cashBeforeIncome.value).toEqual(r.minBeforeIncome.value)
    const w = r.warnings.filter((x) => x.code === 'shortCashBeforeIncome')
    expect(w).toHaveLength(1)
    expect(w[0]).toMatchObject({ month: '2026-12', amount: -700, date: '2027-01-10' })
    expect(w[0]!.message).toBe(
      'Not enough cash in the accounts before the income of 2026-12-31: short 500.00 EUR (minimum on 2026-12-05) (also in 1 following month, worst 700.00 EUR on 2027-01-10); card debt not counted',
    )
    const r2 = run([salary(), out('a', '2026-12-05', 1500), out('b', '2027-01-10', 100), out('c', '2027-02-05', 7000)], accs, {}, 3)
    expect(r2.warnings.filter((x) => x.code === 'shortCashBeforeIncome').map((x) => x.month)).toEqual(['2026-12', '2027-02'])
  })

  it('opening balance negative: message says start of the month', () => {
    const r = run([income({ id: 'today', date: TODAY, amount: 500 })], { accounts: [account({ id: 'main', currentBalance: -50 })] }, {}, 1)
    expect(r.cashBeforeIncome.value[0]).toBe(-50)
    expect(r.cashBeforeIncome.date[0]).toBeNull()
    expect(r.warnings.find((x) => x.code === 'shortCashBeforeIncome')!.message).toBe(
      'Not enough cash in the accounts before the income of 2026-11-29: short 50.00 EUR (minimum at the start of the month); card debt not counted',
    )
  })

  it('compareScenarios rows carry the cash figures', () => {
    const result = (cash: number[]): ProjectionResult =>
      ({
        months: ['2026-12', '2027-01', '2027-02'],
        balance: [0, 0, 0],
        minBeforeIncome: { value: [0, 0, 0], date: [], incomeDate: [] },
        cashBeforeIncome: { value: cash, date: [] },
        debts: [],
        accountBalances: { rows: [] },
      }) as unknown as ProjectionResult
    const rows = compareScenarios({ name: 'Base', result: result([50, -10, 20]) }, [{ id: 'x', name: 'X', result: result([5, -80, -5]) }])
    expect(rows[0]).toMatchObject({ cashBeforeIncome: [50, -10, 20], worstCash: { value: -10, month: '2027-01' }, negativeCashMonths: 1 })
    expect(rows[1]).toMatchObject({ cashBeforeIncome: [5, -80, -5], worstCash: { value: -80, month: '2027-01' }, negativeCashMonths: 2 })
  })
})
