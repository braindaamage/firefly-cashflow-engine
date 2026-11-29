import { describe, expect, it } from 'vitest'
import { computeProjection, flattenTransactions, loadProjectionData, mapAccount, mapBill } from '../src/index.js'
import type { Item, PaymentItem } from '../src/index.js'
import { account, bill, config, data, fakeFetch, page, payment, tx } from './helpers.js'

const run = (today: string, d: Parameters<typeof data>[0], cfg: Parameters<typeof config>[0] = {}, items: Item[] = []) =>
  computeProjection({ today, data: data({ today, ...d }), config: config({ horizonMonths: 3, ...cfg }), items })

describe('v0.1.1: fxOverrides rule everything', () => {
  const cfg = { fxOverrides: { USD: 3 }, historyMonths: 1 }

  it('ignores Firefly pc_* values for overridden currencies (balance, history, bill)', () => {
    const r = run(
      '2026-11-10',
      {
        accounts: [account({ id: '1', currency: 'USD', currentBalance: 100, pcCurrentBalance: 90 })],
        transactions: [tx({ date: '2026-10-05', amount: 10, currency: 'USD', pcAmount: 5 })],
        bills: [bill({ id: 'b', currency: 'USD', amountMin: 10, amountMax: 10, pcAmountMin: 7, pcAmountMax: 7, startDate: '2026-01-20' })],
      },
      cfg,
    )
    expect(r.startingBalance).toBe(300)
    expect(r.variable.rows[0]!.values[1]).toBe(30)
    expect(r.bills.rows[0]!.values[0]).toBe(30)
  })

  it('currencies without override keep using pc_*', () => {
    const r = run('2026-11-10', { accounts: [account({ id: '1', currency: 'GBP', currentBalance: 100, pcCurrentBalance: 90 })] }, cfg)
    expect(r.startingBalance).toBe(90)
  })
})

describe('v0.1.1: subscriptions paid in the current month go to the nearest due date', () => {
  const b = (paid: string[], extra = {}) => bill({ id: '1', startDate: '2026-01-25', paidDatesThisMonth: paid, ...extra })
  const nov = (paid: string[], extra = {}) => run('2026-11-10', { bills: [b(paid, extra)] }).bills.rows[0]?.values[0] ?? 0

  it('late payment of last month (3-nov for the 25-oct receipt) does not cancel November', () => {
    expect(nov(['2026-11-03'])).toBe(10)
  })
  it('early payment (20-nov for the 25-nov receipt) cancels November', () => {
    expect(nov(['2026-11-20'])).toBe(0)
  })
  it('tie goes to the earlier occurrence', () => {
    const r = run('2026-11-02', { bills: [bill({ id: '1', startDate: '2026-01-01', paidDatesThisMonth: ['2026-11-16'] })] })
    // 1-nov (15 days) vs 1-dec (15 days): tie -> 1-nov, which is in the past anyway; December stays projected
    expect(r.bills.rows[0]!.values).toEqual([0, 10, 10, 10])
  })
  it('weekly bill with two payments', () => {
    const r = run('2026-11-10', {
      bills: [bill({ id: '1', startDate: '2026-11-03', repeatFreq: 'weekly', paidDatesThisMonth: ['2026-11-03', '2026-11-10'] })],
    })
    expect(r.bills.rows[0]!.cells[0]!.dates).toEqual(['2026-11-17', '2026-11-24'])
  })
})

describe('v0.1.1: due today and not paid is projected', () => {
  it('projects the occurrence dated today (like payments)', () => {
    const r = run('2026-11-25', { bills: [bill({ id: '1', startDate: '2026-01-25' })] })
    expect(r.bills.rows[0]!.values[0]).toBe(10)
    expect(r.bills.rows[0]!.cells[0]!.dates).toEqual(['2026-11-25'])
  })
  it('but not when it is already paid', () => {
    const r = run('2026-11-25', { bills: [bill({ id: '1', startDate: '2026-01-25', paidDatesThisMonth: ['2026-11-25'] })] })
    expect(r.bills.rows[0]!.values[0]).toBe(0)
  })
})

describe('v0.1.1: pc_* equal to 0 with a non-zero original is not trusted', () => {
  it('compute converts with the rate', () => {
    const r = run(
      '2026-11-10',
      {
        accounts: [account({ id: '1', currency: 'USD', currentBalance: 100, pcCurrentBalance: 0 })],
        transactions: [tx({ date: '2026-10-05', amount: 10, currency: 'USD', pcAmount: 0 })],
        ratesUsed: { USD: { factor: 0.8, date: '2026-11-09', source: 'firefly' } },
      },
      { historyMonths: 1 },
    )
    expect(r.startingBalance).toBe(80)
    expect(r.variable.rows[0]!.values[1]).toBe(8)
  })
  it('a real zero (original also 0) is kept', () => {
    const r = run('2026-11-10', { accounts: [account({ id: '1', currency: 'USD', currentBalance: 0, pcCurrentBalance: 0 })] })
    expect(r.startingBalance).toBe(0)
    expect(r.warnings.map((w) => w.code)).not.toContain('missingRate')
  })
  it('mappers turn it into null', () => {
    expect(mapAccount({ id: '1', attributes: { name: 'A', currency_code: 'USD', current_balance: '5', pc_current_balance: '0' } }, 'asset', 'EUR').pcCurrentBalance).toBeNull()
    expect(mapBill({ id: '1', attributes: { name: 'B', amount_min: '5', amount_max: '6', pc_amount_min: '0', pc_amount_max: '0.00', date: '2026-01-01' } }, 'EUR')).toMatchObject({ pcAmountMin: null, pcAmountMax: null })
    const [t] = flattenTransactions([{ id: 'g', attributes: { transactions: [{ type: 'withdrawal', date: '2026-10-01', amount: '-9', pc_amount: '0', transaction_journal_id: '1' }] } }], 'EUR')
    expect(t!.pcAmount).toBeNull()
  })
})

describe('v0.1.1: exchange rates', () => {
  const server = (rates: (page: number) => unknown[], pages = 2) =>
    fakeFetch((c) => {
      if (c.path.startsWith('/preferences/')) return { status: 404 }
      switch (c.path) {
        case '/currencies':
          return { status: 200, body: page([{ id: '1', attributes: { code: 'EUR', primary: true } }]) }
        case '/accounts':
          return { status: 200, body: page(c.query['type'] === 'asset' ? [{ id: '1', attributes: { name: 'U', currency_code: 'USD', current_balance: '100' } }] : []) }
        case '/bills':
        case '/transactions':
          return { status: 200, body: page([]) }
        case '/exchange-rates/EUR/USD': {
          const p = Number(c.query['page'])
          return { status: 200, body: page(rates(p), p, pages) }
        }
        case '/exchange-rates/EUR/GBP':
          return { status: 200, body: page([{ id: 'g', attributes: { rate: '0.5', date: '2026-11-01' } }]) }
      }
      return undefined
    })

  it('reads every page of rates and keeps the most recent', async () => {
    const { fetch, calls } = server((p) =>
      p === 1
        ? [{ id: 'a', attributes: { rate: '1.00', date: '2026-01-01' } }]
        : [{ id: 'b', attributes: { rate: '1.25', date: '2026-11-25' } }],
    )
    const d = await loadProjectionData({ baseUrl: 'https://f.example', token: 't', fetch, today: '2026-11-29' })
    expect(d.ratesUsed['USD']).toEqual({ factor: 0.8, date: '2026-11-25', source: 'firefly' })
    expect(calls.filter((c) => c.path === '/exchange-rates/EUR/USD').map((c) => c.query['page'])).toEqual(['1', '2'])
  })

  it('warns staleRate when the rate used is more than 10 days old, not at 10', () => {
    const d = (date: string) => ({
      accounts: [account({ id: '1', currency: 'USD', currentBalance: 100 })],
      ratesUsed: { USD: { factor: 0.8, date, source: 'firefly' as const } },
    })
    const stale = run('2026-11-29', d('2026-11-18'))
    expect(stale.warnings.filter((w) => w.code === 'staleRate')).toMatchObject([{ currency: 'USD' }])
    expect(run('2026-11-29', d('2026-11-19')).warnings.map((w) => w.code)).not.toContain('staleRate')
    const overridden = run('2026-11-29', d('2026-01-01'), { fxOverrides: { USD: 0.9 } })
    expect(overridden.warnings.map((w) => w.code)).not.toContain('staleRate')
  })

  it('extraItems only drives which currencies get a rate loaded', async () => {
    const { fetch, calls } = server(() => [{ id: 'a', attributes: { rate: '1.25', date: '2026-11-25' } }], 1)
    const extra: PaymentItem = payment({ id: 's', date: '2026-12-01', amount: 10, currency: 'GBP' })
    const without = await loadProjectionData({ baseUrl: 'https://f.example', token: 't', fetch, today: '2026-11-29' })
    expect(without.ratesUsed['GBP']).toBeUndefined()
    expect(calls.some((c) => c.path === '/exchange-rates/EUR/GBP')).toBe(false)
    const withExtra = await loadProjectionData({ baseUrl: 'https://f.example', token: 't', fetch, today: '2026-11-29', extraItems: [extra] })
    expect(withExtra.ratesUsed['GBP']).toEqual({ factor: 2, date: '2026-11-01', source: 'firefly' })
    expect(withExtra.itemsDoc.items).toEqual([])
  })
})

describe('v0.1.1: null data', () => {
  it('a bill with an empty or invalid date is ignored with invalidBill (no throw)', () => {
    for (const startDate of ['', 'nonsense', '2026-02-30']) {
      const r = run('2026-11-10', { bills: [bill({ id: 'x', startDate }), bill({ id: 'ok', startDate: '2026-01-20' })] })
      expect(r.warnings.filter((w) => w.code === 'invalidBill')).toMatchObject([{ itemId: 'x' }])
      expect(r.bills.rows.map((x) => x.id)).toEqual(['ok'])
    }
  })

  it('mapBill with null date yields something the engine tolerates', () => {
    const b = mapBill({ id: '7', attributes: { name: 'N', date: null } }, 'EUR')
    expect(run('2026-11-10', { bills: [b] }).warnings.map((w) => w.code)).toContain('invalidBill')
  })

  it('transactions with an empty journalId are not offered as possiblyPaid', () => {
    const p = payment({ id: 'p', date: '2026-11-12', amount: 50, category: 'Supermercado' })
    const t = tx({ date: '2026-11-11', amount: 50 })
    expect(run('2026-11-10', { transactions: [{ ...t, journalId: '' }] }, {}, [p]).warnings.map((w) => w.code)).not.toContain('possiblyPaid')
    expect(run('2026-11-10', { transactions: [t] }, {}, [p]).warnings.map((w) => w.code)).toContain('possiblyPaid')
  })

  it('an empty paidJournals entry does not mark empty-journal movements as used', () => {
    const p = payment({ id: 'p', date: '2026-11-12', amount: 50, category: 'Supermercado' })
    const other = payment({ id: 'q', date: '2026-11-30', amount: 1, paidJournals: [''] } as Partial<PaymentItem> & { id: string; date: string; amount: number })
    const t = tx({ date: '2026-11-11', amount: 50 })
    const r = run('2026-11-10', { transactions: [{ ...t, journalId: '' }] }, {}, [p, other])
    expect(r.warnings.map((w) => w.code)).not.toContain('possiblyPaid')
  })
})

describe('v0.1.2: items doc with updatedAt null (Firefly stores "" as null)', () => {
  it('parses null or missing updatedAt as an empty string', async () => {
    const { ItemsDocSchema } = await import('../src/schemas.js')
    expect(ItemsDocSchema.parse({ version: 1, rev: 0, updatedAt: null, items: [] }).updatedAt).toBe('')
    expect(ItemsDocSchema.parse({ version: 1, rev: 3, items: [] }).updatedAt).toBe('')
  })
})

describe('v0.1.3: readable series labels', () => {
  it('uses the common part of the descriptions', async () => {
    const { seriesLabel } = await import('../src/compute.js')
    expect(seriesLabel(['M100 Renta 2025 - cuota 4/12', 'M100 Renta 2025 - cuota 5/12', 'M100 Renta 2025 - cuota 12/12'])).toBe('M100 Renta 2025')
    expect(seriesLabel(['M130 Q4 2026 - pago parcial', 'M130 Q4 2026 - cuota 1/3'])).toBe('M130 Q4 2026')
    expect(seriesLabel(['Ab 1', 'Xy 2'])).toBeNull()
  })
})

describe('v0.1.5: payments with liabilityId pay down the liability', () => {
  it('a balloon payment plus the linked bill take the liability to 0, with no separate group row', async () => {
    const { account, bill, payment, data, config } = await import('./helpers.js')
    const r = computeProjection({
      today: '2026-11-29',
      data: data({
        accounts: [account({ id: 'L', name: 'BCI Préstamo 30', type: 'liabilities', currentBalance: -350, pcCurrentBalance: -350 })],
        bills: [bill({ id: 'B', startDate: '2026-01-05', amountMin: 100, amountMax: 100, endDate: '2027-01-05' })],
      }),
      config: config({ horizonMonths: 4, debtLinks: [{ liabilityId: 'L', billId: 'B' }] }),
      items: [payment({ id: 'cuoton', date: '2027-02-12', amount: 150, debtGroup: 'BCI Préstamo 30', liabilityId: 'L' })],
    })
    expect(r.debts).toHaveLength(1)
    expect(r.debts[0]).toMatchObject({ id: 'liability:L', remaining: [250, 150, 50, 0, 0], payoffMonth: '2027-02', projectedEndDate: '2027-02-12' })
  })

  it('a liability with only liabilityId payments (no debtLink) still gets a row; unknown liability warns', async () => {
    const { account, payment, data, config } = await import('./helpers.js')
    const r = computeProjection({
      today: '2026-11-29',
      data: data({ accounts: [account({ id: 'L', name: 'Deuda', type: 'liabilities', currentBalance: -100, pcCurrentBalance: -100 })] }),
      config: config({ horizonMonths: 2 }),
      items: [
        payment({ id: 'a', date: '2026-12-10', amount: 100, liabilityId: 'L' }),
        payment({ id: 'b', date: '2026-12-10', amount: 5, liabilityId: 'ZZ' }),
      ],
    })
    expect(r.debts.map((d) => [d.id, d.payoffMonth])).toEqual([['liability:L', '2026-12']])
    expect(r.warnings.some((w) => w.code === 'unknownAccount')).toBe(true)
  })
})
