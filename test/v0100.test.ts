import { describe, expect, it } from 'vitest'
import { computeProjection } from '../src/index.js'
import type { CardConfig, CardInstallmentsItem, Item, ProjectionResult } from '../src/index.js'
import { account, config, data } from './helpers.js'

const TODAY = '2026-11-29'

function plan(p: Partial<CardInstallmentsItem> & { id: string; firstMonth: string; count: number; amount: number }): CardInstallmentsItem {
  return { kind: 'cardInstallments', status: 'fixed', cardAccountId: '2', description: `Cuotas ${p.id}`, ...p }
}

function card(p: Partial<CardConfig> = {}): CardConfig {
  return { accountId: '2', cutDay: 19, payDay: 1, fromAccountId: '1', rule: 'statement', ...p }
}

function run(items: Item[], cards: CardConfig[], balance = -3714.1, cardAcc: Partial<Parameters<typeof account>[0]> = {}, ratesUsed = {}): ProjectionResult {
  return computeProjection({
    today: TODAY,
    data: data({
      ratesUsed,
      accounts: [
        account({ id: '1', name: 'ABANCA', currentBalance: 10000 }),
        account({ id: '2', name: 'ABANCA TC', role: 'ccAsset', currentBalance: balance, ...cardAcc }),
      ],
    }),
    config: config({ horizonMonths: 5, accounts: { cards, nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} } }),
    items,
  })
}

const cardRow = (r: ProjectionResult, id = '2') => r.accountBalances.rows.find((x) => x.id === id)!

const REAL: Item[] = [
  plan({ id: 'francia', firstMonth: '2027-01', count: 2, amount: 252.07, feeAlreadyCharged: true }),
  plan({ id: 'kyriad', firstMonth: '2027-01', count: 3, amount: 51.73, feeAlreadyCharged: true }),
  plan({ id: 'ticketmaster', firstMonth: '2027-01', count: 1, amount: 68.66, feeAlreadyCharged: true }),
  plan({ id: 'tutatis', firstMonth: '2027-01', count: 1, amount: 48.57, feeAlreadyCharged: true }),
]

describe('card detail (0.10.0)', () => {
  it('real case: installments billed per month and pending principal', () => {
    const r = run(REAL, [card({ paymentOverrides: [{ month: '2026-12', amount: 2502.49 }] })])
    const c = cardRow(r).card!
    expect(r.months.slice(0, 6)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04'])
    expect(c.payment[1]).toBe(2502.49)
    expect(c.installments).toEqual([0, 0, 421.03, 303.8, 51.73, 0])
    expect(c.installmentsPrimary).toEqual(c.installments)
    expect(c.installmentsRemaining).toEqual([776.56, 776.56, 355.53, 51.73, 0, 0])
    expect(c.installmentsRemainingPrimary).toEqual(c.installmentsRemaining)
    expect(c.hasInstallments).toBe(true)
    // Same figures as the debts row.
    expect(r.debts.find((d) => d.id === 'cardInstallments:2')!.remaining).toEqual(c.installmentsRemaining)
    // Payments in the card detail match the cardPayment transfers.
    const byMonth = (m: string) => r.accountBalances.transfers.filter((t) => t.reason === 'cardPayment' && t.date.startsWith(m)).reduce((s, t) => s + t.amountPrimary, 0)
    r.months.forEach((m, i) => expect(c.payment[i]).toBeCloseTo(byMonth(m), 2))
  })

  it('a card without plans: hasInstallments false and zeros; asset rows have no card detail', () => {
    const r = run([], [card()])
    const c = cardRow(r).card!
    expect(c.hasInstallments).toBe(false)
    expect(c.installments.every((v) => v === 0)).toBe(true)
    expect(c.installmentsRemaining.every((v) => v === 0)).toBe(true)
    expect(c.payment.some((v) => v > 0)).toBe(true)
    expect(cardRow(r, '1').card).toBeUndefined()
  })

  it('the fixed rule ignores installments', () => {
    const r = run(REAL, [card({ rule: 'fixed', fixedAmount: 300 })])
    expect(cardRow(r).card!.installments.every((v) => v === 0)).toBe(true)
  })

  it('caps the installment part at the payment when the payment is capped at the debt', () => {
    const r = run([plan({ id: 'stale', firstMonth: '2026-12', count: 2, amount: 150 })], [card()], -100)
    const c = cardRow(r).card!
    expect(c.payment[1]).toBe(100)
    expect(c.installments[1]).toBe(100)
    expect(c.installmentsRemaining).toEqual([300, 150, 0, 0, 0, 0])
  })

  it('includes the fee billed with the installments', () => {
    const r = run([plan({ id: 'fee', firstMonth: '2027-01', count: 2, amount: 100, fee: 12 })], [card()])
    const c = cardRow(r).card!
    expect(c.installments[2]).toBe(112)
    expect(c.installments[3]).toBe(100)
  })

  it('non-primary currency card: card currency and primary', () => {
    const rates = { USD: { factor: 0.9, date: '2026-11-28', source: 'firefly' as const } }
    const r = run([plan({ id: 'usd', firstMonth: '2027-01', count: 2, amount: 100 })], [card()], -1000, { currency: 'USD' }, rates)
    const row = cardRow(r)
    const c = row.card!
    expect(row.currency).toBe('USD')
    expect(c.installments[2]).toBe(100)
    expect(c.installmentsPrimary[2]).toBe(90)
    expect(c.installmentsRemaining[1]).toBe(200)
    expect(c.installmentsRemainingPrimary[1]).toBe(180)
    expect(c.installmentsRemaining[2]).toBe(100)
    c.payment.forEach((v, i) => expect(v).toBeCloseTo(c.paymentPrimary[i]! / 0.9, 2))
  })
})
