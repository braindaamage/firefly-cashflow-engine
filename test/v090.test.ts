import { describe, expect, it } from 'vitest'
import { computeProjection, round2 } from '../src/index.js'
import type { ProjectionResult } from '../src/index.js'
import { account, config, data, income, payment } from './helpers.js'

const TODAY = '2026-11-29'
const USD = { USD: { factor: 0.9, date: '2026-11-28', source: 'firefly' as const } }

// Salary at the end of each month, charges before it on three accounts (EUR, USD and a card).
function run(): ProjectionResult {
  return computeProjection({
    today: TODAY,
    data: data({
      ratesUsed: USD,
      accounts: [
        account({ id: '1', name: 'Main', currentBalance: 1000 }),
        account({ id: '2', name: 'Wise USD', currency: 'USD', currentBalance: 2000, pcCurrentBalance: 1800 }),
        account({ id: '3', name: 'Visa', role: 'ccAsset', currentBalance: -500 }),
      ],
    }),
    config: config({ horizonMonths: 3 }),
    items: [
      income({ id: 'salary', date: '2026-12-28', amount: 3000, destinationAccountId: '1', repeat: { every: 'month' } }),
      payment({ id: 'rent', date: '2026-12-05', amount: 200, sourceAccountId: '1' }),
      payment({ id: 'usd', date: '2026-12-10', amount: 100, currency: 'USD', sourceAccountId: '2' }),
      payment({ id: 'card', date: '2026-12-15', amount: 80, sourceAccountId: '3' }),
    ],
  })
}

const row = (r: ProjectionResult, id: string) => r.accountBalances.rows.find((a) => a.id === id)!

describe('balance of each account at the minimum before income', () => {
  const r = run()
  const i = r.months.indexOf('2026-12')

  it('takes the end-of-day balances of the day the total reached its minimum', () => {
    expect(r.minBeforeIncome.date[i]).toBe('2026-12-15')
    expect(r.minBeforeIncome.incomeDate[i]).toBe('2026-12-28')
    expect(row(r, '1').minBeforeIncomePrimary[i]).toBe(800)
    expect(row(r, '2').minBeforeIncomePrimary[i]).toBe(1710)
    expect(row(r, '2').minBeforeIncome[i]).toBe(1900)
    expect(row(r, '2').currency).toBe('USD')
    expect(row(r, '3').minBeforeIncomePrimary[i]).toBe(-580)
    expect(r.minBeforeIncome.value[i]).toBe(1930)
  })

  it('uses the opening balance when that is the minimum', () => {
    // January has no charges before its salary: the minimum is the opening balance (end of December).
    const j = r.months.indexOf('2027-01')
    expect(r.minBeforeIncome.date[j]).toBeNull()
    for (const a of r.accountBalances.rows) {
      expect(a.minBeforeIncomePrimary[j]).toBe(a.endOfMonthPrimary[j - 1])
      expect(a.minBeforeIncome[j]).toBe(a.endOfMonth[j - 1])
    }
  })

  it('adds up to minBeforeIncome.value every month, with check at 0', () => {
    expect(r.accountBalances.checkMinBeforeIncome).toEqual(r.months.map(() => 0))
    r.months.forEach((_, k) => {
      expect(round2(r.accountBalances.rows.reduce((s, a) => s + a.minBeforeIncomePrimary[k]!, 0))).toBe(r.minBeforeIncome.value[k])
    })
  })
})
