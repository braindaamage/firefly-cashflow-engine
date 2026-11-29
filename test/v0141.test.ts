import { describe, expect, it } from 'vitest'
import { computeProjection } from '../src/index.js'
import type { AccountsConfig, Item, ProjectionResult } from '../src/index.js'
import { account, config, data, income, payment } from './helpers.js'

// BCI pays its Visa (card account, cut 5, pay 6) and the card gets a charge on day 2, AFTER the salary-day allocation
// (Nov 30) and before the cut. The allocation must already include that charge, so no cover is needed on day 6.
const TODAY = '2026-11-29'
const CLP = { CLP: { factor: 0.001, date: '2026-11-28', source: 'firefly' as const } }

function run(): ProjectionResult {
  const items: Item[] = [
    income({ id: 'salary', date: '2026-11-30', amount: 5000, destinationAccountId: 'wise', repeat: { every: 'month', day: 'lastBusinessDay' } }),
    payment({ id: 'seguro', date: '2026-12-02', amount: 8250, currency: 'CLP', sourceAccountId: 'visa' }),
  ]
  const accounts: AccountsConfig = {
    incomeAccountId: 'wise',
    fundAccountId: 'tr',
    fundedVia: { bci: 'wise' },
    cards: [{ accountId: 'visa', cutDay: 5, payDay: 6, fromAccountId: 'bci', rule: 'statement' }],
    nonSpendingAccountIds: [],
    categoryAccounts: {},
    billAccounts: {},
  }
  return computeProjection({
    today: TODAY,
    data: data({
      ratesUsed: CLP,
      accounts: [
        account({ id: 'wise', name: 'Wise', currentBalance: 0 }),
        account({ id: 'bci', name: 'BCI', currency: 'CLP', currentBalance: 0 }),
        account({ id: 'visa', name: 'Visa', currency: 'CLP', role: 'ccAsset', currentBalance: -100000 }),
        account({ id: 'tr', name: 'Trade Republic', currentBalance: 1000 }),
      ],
    }),
    config: config({ horizonMonths: 2, accounts }),
    items,
  })
}

describe('0.14.1 card payment estimate includes charges until the cut; fundedVia → income is served before the residual', () => {
  it('the salary-day allocation covers the whole statement (debt + charges before the cut): no cover on the pay day', () => {
    const r = run()
    const dec = r.accountBalances.transfers.filter((t) => t.date.startsWith('2026-1'))
    // 100000 CLP debt + 8250 CLP charged on Dec 2 = 108250 CLP = 108.25 EUR
    expect(dec.find((t) => t.reason === 'allocation' && t.toId === 'bci')).toMatchObject({ date: '2026-11-30', fromId: 'wise', amountPrimary: 108.25 })
    expect(r.accountBalances.transfers.some((t) => t.reason === 'cover' && t.toId === 'bci')).toBe(false)
    expect(r.warnings.some((w) => w.code === 'insufficientFunds')).toBe(false)
  })
})

describe('0.14.2 allocation and fund transfers are listed per day', () => {
  it("today's small residual and the salary-day move are separate rows with their own dates", () => {
    const items: Item[] = [income({ id: 'salary', date: '2026-11-30', amount: 7000, destinationAccountId: 'wise', repeat: { every: 'month', day: 'lastBusinessDay' } })]
    const accounts: AccountsConfig = { incomeAccountId: 'wise', fundAccountId: 'tr', cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} }
    const r = computeProjection({
      today: TODAY,
      data: data({ accounts: [account({ id: 'wise', name: 'Wise', currentBalance: 0.79 }), account({ id: 'tr', name: 'TR', currentBalance: 100 })] }),
      config: config({ horizonMonths: 1, accounts }),
      items,
    })
    const fund = r.accountBalances.transfers.filter((t) => t.reason === 'fund').map((t) => [t.date, t.amountPrimary])
    expect(fund).toEqual([
      ['2026-11-29', 0.79],
      ['2026-11-30', 7000],
      ['2026-12-31', 7000],
    ])
  })
})
