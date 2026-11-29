import { describe, expect, it } from 'vitest'
import { applyItemsOperation, CardConfigSchema, computeProjection, parseConfig, emptyItemsDoc, exportItems, round2 } from '../src/index.js'
import type { CardConfig, CardInstallmentsItem, Item, ProjectionResult } from '../src/index.js'
import { account, config, data } from './helpers.js'

const TODAY = '2026-11-29'

function plan(p: Partial<CardInstallmentsItem> & { id: string; firstMonth: string; count: number; amount: number }): CardInstallmentsItem {
  return { kind: 'cardInstallments', status: 'fixed', cardAccountId: '2', description: `Cuotas ${p.id}`, ...p }
}

function card(p: Partial<CardConfig> = {}): CardConfig {
  return { accountId: '2', cutDay: 19, payDay: 1, fromAccountId: '1', rule: 'statement', ...p }
}

function run(items: Item[], cards: CardConfig[], horizonMonths = 5, balance = -3714.1): ProjectionResult {
  return computeProjection({
    today: TODAY,
    data: data({ accounts: [account({ id: '1', name: 'ABANCA', currentBalance: 10000 }), account({ id: '2', name: 'ABANCA TC', role: 'ccAsset', currentBalance: balance })] }),
    config: config({
      horizonMonths,
      accounts: { cards, nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} },
    }),
    items,
  })
}

const cardPayments = (r: ProjectionResult) =>
  Object.fromEntries(r.accountBalances.transfers.filter((t) => t.reason === 'cardPayment').map((t) => [t.date.slice(0, 7), round2(t.amountPrimary)]))

function expectInvariant(r: ProjectionResult) {
  expect(r.accountBalances.check).toEqual(r.months.map(() => 0))
  r.months.forEach((_, i) => {
    expect(round2(r.accountBalances.rows.reduce((s, a) => s + a.endOfMonthPrimary[i]!, 0))).toBe(r.balance[i])
  })
}

const REAL: Item[] = [
  plan({ id: 'francia', firstMonth: '2027-01', count: 2, amount: 252.07, feeAlreadyCharged: true }),
  plan({ id: 'kyriad', firstMonth: '2027-01', count: 3, amount: 51.73, feeAlreadyCharged: true }),
  plan({ id: 'ticketmaster', firstMonth: '2027-01', count: 1, amount: 68.66, feeAlreadyCharged: true }),
  plan({ id: 'tutatis', firstMonth: '2027-01', count: 1, amount: 48.57, feeAlreadyCharged: true }),
]
const OVERRIDE = card({ paymentOverrides: [{ month: '2026-12', amount: 2502.49 }] })

describe('card installments: real case', () => {
  it('moves the payment of the deferred principal to the months it is billed', () => {
    const base = run([], [OVERRIDE])
    const r = run(REAL, [OVERRIDE])
    expectInvariant(r)
    expect(cardPayments(base)).toMatchObject({ '2026-12': 2502.49, '2027-01': 1211.61 })
    const p = cardPayments(r)
    // Non-deferred statement of January (435.05) plus the installments billed in each month.
    expect(p['2026-12']).toBe(2502.49)
    expect(p['2027-01']).toBe(856.08)
    expect(p['2027-02']).toBe(303.8)
    expect(p['2027-03']).toBe(51.73)
    expect(round2(p['2027-01']! + p['2027-02']! + p['2027-03']!)).toBe(1211.61)
    // Principal is not new money: same totals, same balance.
    expect(r.balance).toEqual(base.balance)
    expect(r.payments.total).toEqual(base.payments.total)
    expect(r.warnings.filter((w) => w.code === 'missingInstallmentFee')).toEqual([])
  })

  it('debts row: pending principal by month, paid in its payment month', () => {
    const r = run(REAL, [OVERRIDE])
    const d = r.debts.find((x) => x.id === 'cardInstallments:2')!
    expect(d.label).toBe('ABANCA TC (cuotas)')
    expect(d.kind).toBe('installments')
    expect(d.startRemaining).toBe(776.56)
    // months: 2026-11, 12, 2027-01, 02, 03, 04
    expect(d.remaining).toEqual([776.56, 776.56, 355.53, 51.73, 0, 0])
    expect(d.payoffMonth).toBe('2027-03')
  })

  it('rule fixed ignores the plans', () => {
    const fixed = card({ rule: 'fixed', fixedAmount: 500 })
    const a = run(REAL, [fixed])
    const b = run([], [fixed])
    expect(cardPayments(a)).toEqual(cardPayments(b))
    expectInvariant(a)
  })
})

describe('card installments: fees', () => {
  const table = { purchase: [{ count: 6, pct: 2 }], cash: [{ count: 3, pct: 1, minFee: 10 }] }

  it('fee from the table: a payments row in firstMonth, charged on the card and billed in that statement', () => {
    const items = [plan({ id: 'tv', firstMonth: '2027-01', count: 6, amount: 100 })]
    const r = run(items, [card({ installmentFees: table })], 5, -600)
    const base = run([], [card({ installmentFees: table })], 5, -600)
    expectInvariant(r)
    const row = r.payments.rows.find((x) => x.label === 'Comisiones aplazamiento ABANCA TC')!
    expect(row.values).toEqual([0, 0, 12, 0, 0, 0])
    expect(r.payments.total[2]).toBe(12)
    expect(r.balance[2]).toBe(round2(base.balance[2]! - 12))
    // Dec: 600 debt − 600 pending principal = 0 billed; Jan: 0 + 100 principal + 12 fee.
    const p = cardPayments(r)
    expect(p['2027-01']).toBe(112)
    expect(p['2027-02']).toBe(100)
    expect(r.debts.find((x) => x.id === 'cardInstallments:2')!.startRemaining).toBe(600)
  })

  it('cash operation uses its table and minFee; explicit fee wins; feeAlreadyCharged is 0', () => {
    const c = card({ installmentFees: table })
    const feeOf = (it: CardInstallmentsItem) => run([it], [c], 5, -300).payments.total[2]
    // 1% × 100 × 3 = 3 < minFee 10
    expect(feeOf(plan({ id: 'a', firstMonth: '2027-01', count: 3, amount: 100, operation: 'cash' }))).toBe(10)
    expect(feeOf(plan({ id: 'b', firstMonth: '2027-01', count: 3, amount: 100, operation: 'cash', fee: 7.5 }))).toBe(7.5)
    expect(feeOf(plan({ id: 'c', firstMonth: '2027-01', count: 3, amount: 100, operation: 'cash', feeAlreadyCharged: true }))).toBe(0)
  })

  it('missing table entry: warning once per item, no fee', () => {
    const r = run([plan({ id: 'x', firstMonth: '2027-01', count: 4, amount: 100 })], [card({ installmentFees: table })], 5, -400)
    const w = r.warnings.filter((x) => x.code === 'missingInstallmentFee')
    expect(w).toHaveLength(1)
    expect(w[0]!.itemId).toBe('x')
    expect(r.payments.rows.find((x) => x.label.startsWith('Comisiones'))).toBeUndefined()
    expectInvariant(r)
  })

  it('firstMonth in the past: only pending months count and no fee', () => {
    // 2026-10..2027-03 (6 installments): Oct and Nov (paid on the 1st) are past, so 4 are pending; fee ignored.
    const r = run([plan({ id: 'old', firstMonth: '2026-10', count: 6, amount: 100 })], [card({ installmentFees: table })], 5, -500)
    const d = r.debts.find((x) => x.id === 'cardInstallments:2')!
    expect(d.startRemaining).toBe(400)
    expect(d.payoffMonth).toBe('2027-03')
    expect(r.payments.rows.find((x) => x.label.startsWith('Comisiones'))).toBeUndefined()
    expect(r.warnings.filter((x) => x.code === 'missingInstallmentFee')).toEqual([])
    expectInvariant(r)
  })
})

describe('card installments: items', () => {
  it('validates, upserts and exports', () => {
    const item = plan({ id: 'p1', firstMonth: '2027-01', count: 2, amount: 50, fee: 3 })
    expect(() => applyItemsOperation(emptyItemsDoc(), { op: 'upsert', item: { ...item, count: 0 } })).toThrow()
    const { doc } = applyItemsOperation(emptyItemsDoc(), { op: 'upsert', item })
    const md = exportItems(doc, 'markdown')
    expect(md).toContain('## Cuotas de tarjeta')
    expect(md).toContain('2027-01 ×2')
    expect(md).toContain('50.00 · comisión 3.00')
  })
})

describe('card installments: review fixes', () => {
  it('caps the payment at the debt and warns once when pending principal exceeds it', () => {
    const r = run([plan({ id: 'stale', firstMonth: '2026-12', count: 2, amount: 150 })], [card()], 5, -100)
    expectInvariant(r)
    const p = cardPayments(r)
    expect(p['2026-12']).toBe(100)
    expect(r.accountBalances.rows.find((x) => x.id === '2')!.endOfMonthPrimary.every((v) => v <= 0)).toBe(true)
    expect(r.warnings.filter((w) => w.code === 'installmentsExceedDebt')).toHaveLength(1)
    expect(r.warnings.find((w) => w.code === 'installmentsExceedDebt')!.accountId).toBe('2')
  })

  it('no warning when the principal fits in the debt', () => {
    expect(run(REAL, [OVERRIDE]).warnings.filter((w) => w.code === 'installmentsExceedDebt')).toEqual([])
  })

  it('strict card schema rejects a bad fee table; the read path drops invalid entries', () => {
    const base = { accountId: '2', cutDay: 19, payDay: 1, fromAccountId: '1', rule: 'statement' }
    expect(CardConfigSchema.safeParse({ ...base, installmentFees: { purchse: [] } }).success).toBe(false)
    expect(CardConfigSchema.safeParse({ ...base, installmentFees: { purchase: [{ count: 'x', pct: 1 }] } }).success).toBe(false)
    expect(CardConfigSchema.safeParse({ ...base, installmentFees: { purchase: [{ count: 6, pct: 2 }] } }).success).toBe(true)
    const cfg = parseConfig({ accounts: { cards: [{ ...base, installmentFees: { purchase: [{ count: 6, pct: 2 }, { count: 'x', pct: 1 }, null], purchse: [] } }] } })
    expect(cfg.accounts.cards).toHaveLength(1)
    expect(cfg.accounts.cards[0]!.installmentFees).toEqual({ purchase: [{ count: 6, pct: 2 }] })
  })

  it('pending by payment date: pay day already past drops this month, pay day ahead keeps it', () => {
    const it = plan({ id: 'm', firstMonth: '2026-11', count: 2, amount: 100, feeAlreadyCharged: true })
    const past = run([it], [card({ payDay: 1 })], 5, -200).debts.find((x) => x.id === 'cardInstallments:2')!
    expect(past.startRemaining).toBe(100)
    expect(past.remaining[0]).toBe(100)
    const ahead = run([it], [card({ payDay: 30, cutDay: 20 })], 5, -200).debts.find((x) => x.id === 'cardInstallments:2')!
    expect(ahead.startRemaining).toBe(200)
    expect(ahead.remaining[0]).toBe(100)
    // Without card config the month rule applies.
    const none = run([it], [], 5, -200).debts.find((x) => x.id === 'cardInstallments:2')!
    expect(none.startRemaining).toBe(200)
  })

  it('payoffMonth is the last installment month, also beyond the horizon (like group rows)', () => {
    const r = run([plan({ id: 'long', firstMonth: '2027-01', count: 12, amount: 10, feeAlreadyCharged: true })], [card()], 3, -120)
    expect(r.debts.find((x) => x.id === 'cardInstallments:2')!.payoffMonth).toBe('2027-12')
  })
})
