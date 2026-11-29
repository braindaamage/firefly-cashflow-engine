import { describe, expect, it } from 'vitest'
import { computeProjection, loadProjectionData } from '../src/index.js'
import type { CardConfig, CardInstallmentsItem, CurrentMonthTransfer, Item } from '../src/index.js'
import { account, config, data, fakeFetch, page } from './helpers.js'

const TODAY = '2026-11-29'

function plan(p: Partial<CardInstallmentsItem> & { id: string; firstMonth: string; count: number; amount: number }): CardInstallmentsItem {
  return { kind: 'cardInstallments', status: 'fixed', cardAccountId: '2', description: `Cuotas ${p.id}`, feeAlreadyCharged: true, ...p }
}
function card(p: Partial<CardConfig> = {}): CardConfig {
  return { accountId: '2', cutDay: 19, payDay: 1, fromAccountId: '1', rule: 'statement', ...p }
}
function transfer(p: Partial<CurrentMonthTransfer> & { amount: number }): CurrentMonthTransfer {
  return { journalId: 't1', groupId: 'g1', date: '2026-11-05', currency: 'EUR', pcAmount: null, sourceId: '1', destinationId: '2', description: 'Pago tarjeta', ...p }
}
function run(items: Item[], c: CardConfig, transfers: CurrentMonthTransfer[], balance = -1000) {
  return computeProjection({
    today: TODAY,
    data: data({
      currentMonthTransfers: transfers,
      accounts: [
        account({ id: '1', name: 'ABANCA', currentBalance: 10000 }),
        account({ id: '2', name: 'ABANCA TC', role: 'ccAsset', currentBalance: balance }),
      ],
    }),
    config: config({ horizonMonths: 4, accounts: { cards: [c], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} } }),
    items,
  })
}
const cardOf = (r: ReturnType<typeof run>) => r.accountBalances.rows.find((x) => x.id === '2')!.card!

describe('actual card payments (0.16.0)', () => {
  it('actual transfers + projected payment still to come', () => {
    // Pay day 30: this month's payment is still ahead of today (29th).
    const base = run([], card({ payDay: 30 }), [])
    const projected = cardOf(base).payment[0]!
    expect(projected).toBeGreaterThan(0)
    expect(cardOf(base).paymentActual[0]).toBe(0)
    const c = cardOf(run([], card({ payDay: 30 }), [transfer({ amount: 300 }), transfer({ amount: 50.5, journalId: 't2' }), transfer({ amount: 99, destinationId: '77' })]))
    expect(c.paymentActual).toEqual([350.5, 0, 0, 0, 0].slice(0, c.paymentActual.length))
    expect(c.paymentActualPrimary[0]).toBe(350.5)
    expect(c.payment[0]).toBeCloseTo(350.5 + projected, 2)
    expect(c.payment.slice(1)).toEqual(cardOf(base).payment.slice(1))
  })

  it('uses pcAmount, else the rate, for the primary amount and the card currency for the card amount', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({
        ratesUsed: { USD: { factor: 0.8, date: null, source: 'override' } },
        currentMonthTransfers: [transfer({ amount: 100, currency: 'USD' }), transfer({ amount: 100, currency: 'USD', pcAmount: 70, journalId: 't2' })],
        accounts: [account({ id: '1', currentBalance: 10000 }), account({ id: '2', role: 'ccAsset', currency: 'USD', currentBalance: -1000 })],
      }),
      config: config({ horizonMonths: 3, accounts: { cards: [card()], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} } }),
      items: [],
    })
    const c = r.accountBalances.rows.find((x) => x.id === '2')!.card!
    expect(c.paymentActualPrimary[0]).toBe(150)
    expect(c.paymentActual[0]).toBe(187.5)
  })

  it('installment of the current month with the pay day already passed counts as paid', () => {
    const items = [plan({ id: 'a', firstMonth: '2026-11', count: 3, amount: 100 }), plan({ id: 'b', firstMonth: '2026-12', count: 1, amount: 50 })]
    const r = run(items, card(), [transfer({ amount: 500 })])
    const c = cardOf(r)
    // Nov installment (pay date 2026-11-01 < today) is paid: in installments[0], not projected, not pending.
    expect(c.installments[0]).toBe(100)
    expect(c.payment[0]).toBe(500)
    expect(c.installmentsRemaining.slice(0, 4)).toEqual([200 + 50, 100, 0, 0])
    expect(c.installmentsRemainingPrimary[0]).toBe(250)
    const d = r.debts.find((x) => x.id === 'cardInstallments:2')!
    expect(d.startRemaining).toBe(250)
    expect(d.paidThisMonth).toBe(100)
    expect(d.remaining.slice(0, 4)).toEqual(c.installmentsRemaining.slice(0, 4))
    // No payment is projected twice: only the actual transfer in November.
    expect(r.accountBalances.transfers.filter((t) => t.reason === 'cardPayment' && t.date.startsWith('2026-11'))).toHaveLength(0)
  })

  it('installments[0] never exceeds payment[0]; no paidThisMonth without paid installments', () => {
    const c = cardOf(run([plan({ id: 'a', firstMonth: '2026-11', count: 1, amount: 100 })], card(), []))
    expect(c.installments[0]).toBe(0)
    const r = run([plan({ id: 'z', firstMonth: '2026-12', count: 2, amount: 10 })], card(), [])
    expect(r.debts.find((x) => x.id === 'cardInstallments:2')!.paidThisMonth).toBeUndefined()
  })

  it('ABANCA-like: 2573.44 paid, 677.45 of it installments', () => {
    const items = [plan({ id: 'a', firstMonth: '2026-11', count: 2, amount: 400 }), plan({ id: 'b', firstMonth: '2026-11', count: 1, amount: 277.45 })]
    const r = run(items, card(), [transfer({ amount: 2573.44 })], -900)
    const c = cardOf(r)
    expect(c.payment[0]).toBe(2573.44)
    expect(c.paymentActual[0]).toBe(2573.44)
    expect(c.installments[0]).toBe(677.45)
    expect(c.installmentsRemaining[0]).toBe(400)
    expect(r.debts.find((x) => x.id === 'cardInstallments:2')!.paidThisMonth).toBe(677.45)
  })

  it('without currentMonthTransfers (back-compat) nothing changes', () => {
    const r = computeProjection({
      today: TODAY,
      data: data({ accounts: [account({ id: '1', currentBalance: 10000 }), account({ id: '2', role: 'ccAsset', currentBalance: -100 })] }),
      config: config({ horizonMonths: 3, accounts: { cards: [card()], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} } }),
      items: [],
    })
    expect(r.accountBalances.rows.find((x) => x.id === '2')!.card!.paymentActual[0]).toBe(0)
  })
})

describe('loadProjectionData: currentMonthTransfers', () => {
  it('fetches transfers from the first of the month to today', async () => {
    const { fetch, calls } = fakeFetch((c) => {
      if (/^\/preferences\//.test(c.path)) return { status: 404 }
      switch (c.path) {
        case '/currencies':
          return { status: 200, body: page([{ id: '2', attributes: { code: 'EUR', decimal_places: 2, primary: true } }]) }
        case '/accounts':
        case '/bills':
          return { status: 200, body: page([]) }
        case '/transactions':
          if (c.query['type'] === 'transfer') {
            return {
              status: 200,
              body: page([
                {
                  id: 'g5',
                  attributes: {
                    transactions: [
                      { transaction_journal_id: '55', type: 'transfer', date: '2026-11-05T10:00:00+01:00', amount: '2573.44', currency_code: 'EUR', pc_amount: '2573.44', description: 'Pago TC', source_id: '1', destination_id: 2 },
                    ],
                  },
                },
              ]),
            }
          }
          return { status: 200, body: page([]) }
      }
      return undefined
    })
    const d = await loadProjectionData({ baseUrl: 'https://firefly.example/', token: 't', fetch, today: TODAY })
    const call = calls.find((c) => c.path === '/transactions' && c.query['type'] === 'transfer')!
    expect(call.query).toMatchObject({ start: '2026-11-01', end: TODAY })
    expect(d.currentMonthTransfers).toEqual([
      { journalId: '55', groupId: 'g5', date: '2026-11-05', amount: 2573.44, currency: 'EUR', pcAmount: 2573.44, sourceId: '1', destinationId: '2', description: 'Pago TC' },
    ])
  })
})
