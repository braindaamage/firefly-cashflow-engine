import { describe, expect, it } from 'vitest'
import { computeProjection } from '../src/index.js'
import type { Row } from '../src/index.js'
import { account, config, data, tx } from './helpers.js'

const rows = (r: ReturnType<typeof computeProjection>): Row[] => [
  ...r.income.rows,
  ...r.variable.rows,
  ...r.bills.rows,
  ...r.payments.rows,
]

describe('breakdown of other-outflows and other-income', () => {
  const result = computeProjection({
    today: '2026-11-29',
    data: data({
      accounts: [
        account({ id: '1', name: 'Wise' }),
        account({ id: '2', name: 'Visa', type: 'liabilities', role: null, liabilityType: 'loan' }),
        account({ id: '3', name: 'Trade Republic' }),
      ],
      transactions: [
        // Excluded category withdrawal
        tx({ journalId: 'a1', date: '2026-11-20', amount: 100.004, category: 'Impuestos', sourceId: '1', description: 'IVA' }),
        // Earlier one in the same category
        tx({ journalId: 'a0', date: '2026-11-05', amount: 50, category: 'Impuestos', sourceId: '3', description: 'IRPF' }),
        // Payment to a debt account, uncategorized
        tx({ journalId: 'b1', date: '2026-11-10', amount: 30, category: null, sourceId: '1', destinationId: '2', destinationType: 'Loan', description: 'Cuota' }),
        // Unlinked deposit
        tx({ journalId: 'c1', date: '2026-11-15', amount: 200, type: 'deposit', category: 'Extra', sourceId: '77', sourceType: 'Revenue account', destinationId: '1', destinationType: 'Asset account', description: 'Regalo' }),
        // Deposit to an unknown account, no category
        tx({ journalId: 'c2', date: '2026-11-16', amount: 10, type: 'deposit', category: null, sourceId: '77', sourceType: 'Revenue account', destinationId: '55', destinationType: 'Asset account', description: 'Otro' }),
      ],
    }),
    config: config({ horizonMonths: 2 }),
    items: [],
  })

  const find = (id: string) => rows(result).find((r) => r.id === id)

  it('other-outflows groups by category, sorted by actual desc and date asc', () => {
    const row = find('other-outflows')!
    expect(row.actual).toBe(180)
    const b = row.breakdown!
    expect(b.map((c) => [c.category, c.actual])).toEqual([
      ['Impuestos', 150],
      ['(sin categoría)', 30],
    ])
    expect(b[0]!.transactions.map((t) => t.journalId)).toEqual(['a0', 'a1'])
    expect(b[0]!.transactions[1]).toEqual({
      journalId: 'a1',
      groupId: expect.any(String),
      date: '2026-11-20',
      description: 'IVA',
      accountId: '1',
      accountName: 'Wise',
      amount: 100.004,
      currency: 'EUR',
      amountPrimary: 100,
    })
    expect(b[0]!.transactions[0]!.accountName).toBe('Trade Republic')
    expect(b[1]!.transactions[0]).toMatchObject({ journalId: 'b1', accountId: '1', accountName: 'Wise' })
    expect(Math.round(b.reduce((s, c) => s + c.actual, 0) * 100) / 100).toBe(row.actual)
  })

  it('other-income uses the destination account, null when unknown', () => {
    const row = find('other-income')!
    expect(row.actual).toBe(210)
    const b = row.breakdown!
    expect(b.map((c) => [c.category, c.actual])).toEqual([
      ['Extra', 200],
      ['(sin categoría)', 10],
    ])
    expect(b[0]!.transactions[0]).toMatchObject({ journalId: 'c1', accountId: '1', accountName: 'Wise' })
    expect(b[1]!.transactions[0]).toMatchObject({ accountId: '55', accountName: null })
    expect(b.reduce((s, c) => s + c.actual, 0)).toBe(row.actual)
  })

  it('other rows have no breakdown', () => {
    for (const r of rows(result)) {
      if (r.id !== 'other-outflows' && r.id !== 'other-income') expect(r.breakdown).toBeUndefined()
    }
  })

  it('rounding residual goes to the largest category', () => {
    const r = computeProjection({
      today: '2026-11-29',
      data: data({
        transactions: [
          tx({ journalId: 'x1', date: '2026-11-01', amount: 0.004, category: 'A' }),
          tx({ journalId: 'x2', date: '2026-11-02', amount: 0.004, category: 'B' }),
          tx({ journalId: 'x3', date: '2026-11-03', amount: 0.004, category: 'C' }),
          tx({ journalId: 'x4', date: '2026-11-04', amount: 1.006, category: 'D' }),
        ],
      }),
      config: config({ horizonMonths: 2, excludedCategories: ['A', 'B', 'C', 'D'] }),
      items: [],
    })
    const row = rows(r).find((x) => x.id === 'other-outflows')!
    const sum = Math.round(row.breakdown!.reduce((s, c) => s + c.actual, 0) * 100) / 100
    expect(sum).toBe(row.actual)
  })
})
