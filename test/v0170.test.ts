import { describe, expect, it } from 'vitest'
import { applyItemsOperation, CashflowConfigSchema, computeProjection, defaultConfig, emptyItemsDoc, parseConfig } from '../src/index.js'
import type { Item, ItemsDoc } from '../src/index.js'
import { config, data, income, tx } from './helpers.js'

const salary = (paidJournals?: string[]): Item =>
  income({
    id: 'salary',
    date: '2026-10-30',
    amount: 7000,
    repeat: { every: 'month', day: 'lastBusinessDay' },
    ...(paidJournals ? { paidJournals } : {}),
  })

const deposit = (journalId: string, date: string) =>
  tx({ journalId, groupId: journalId, date, amount: 7000, type: 'deposit', sourceType: 'Revenue account', destinationId: '1', destinationType: 'Asset account' })

const run = (today: string, opts: { grace?: number; paidJournals?: string[]; deposits?: ReturnType<typeof deposit>[] } = {}) => {
  const r = computeProjection({
    today,
    data: data({ today, transactions: opts.deposits ?? [] }),
    config: config({ horizonMonths: 2, ...(opts.grace !== undefined ? { incomeGraceDays: opts.grace } : {}) }),
    items: [salary(opts.paidJournals)],
  })
  const row = r.income.rows.find((x) => x.id === 'salary')!
  const warns = r.warnings.filter((w) => w.code === 'expectedIncomeNotReceived')
  return { r, row, warns }
}

describe('0.17.0 grace for overdue repeating income', () => {
  it('(a) salary due Nov 30, not linked, today Dec 2, grace 5: still pending today, warning, rolled into the plan', () => {
    const { row, warns } = run('2026-12-02')
    expect(row.values[0]).toBe(14000) // Nov 30 (grace) + Dec 31
    expect(row.plan).toBe(14000)
    expect(warns).toHaveLength(1)
    expect(warns[0]).toMatchObject({ month: '2026-12', itemId: 'salary', date: '2026-11-30' })
    expect(warns[0]!.message).toContain('until 2026-12-05')
  })

  it('(b) same with today Dec 6: grace is over, no warning', () => {
    const { row, warns } = run('2026-12-06')
    expect(row.values[0]).toBe(7000) // only Dec 31
    expect(row.plan).toBe(7000)
    expect(warns).toHaveLength(0)
  })

  it('(c) grace 0: an overdue occurrence does not count', () => {
    const { row, warns } = run('2026-12-02', { grace: 0 })
    expect(row.values[0]).toBe(7000)
    expect(row.plan).toBe(7000)
    expect(warns).toHaveLength(0)
  })
})

describe('0.17.0 received occurrences of a repeating income', () => {
  it('(d) today Nov 30 with a linked deposit of Nov 30: not pending, actual = 7000', () => {
    const { row, warns } = run('2026-11-30', { paidJournals: ['j1'], deposits: [deposit('j1', '2026-11-30')] })
    expect(row.values[0]).toBe(0)
    expect(row.actual).toBe(7000)
    expect(row.plan).toBe(7000)
    expect(row.values[1]).toBe(7000) // Dec 31 still projected
    expect(warns).toHaveLength(0)
  })

  it('(e) early deposit on Nov 28 (today) covers the occurrence of Nov 30', () => {
    const { row } = run('2026-11-28', { paidJournals: ['j1'], deposits: [deposit('j1', '2026-11-28')] })
    expect(row.values[0]).toBe(0)
    expect(row.actual).toBe(7000)
    expect(row.values[1]).toBe(7000)
  })

  it('(f) due Nov 30, linked deposit of Dec 1, today Dec 2: not pending, no warning', () => {
    const { row, warns } = run('2026-12-02', { paidJournals: ['j1'], deposits: [deposit('j1', '2026-12-01')] })
    expect(row.values[0]).toBe(7000) // only Dec 31
    expect(row.plan).toBe(7000)
    expect(warns).toHaveLength(0)
  })

  it('one deposit covers one occurrence only', () => {
    // Deposit of Nov 30 covers Nov 30; Dec 31 is far away and stays pending.
    const { row } = run('2026-12-02', { paidJournals: ['j1'], deposits: [deposit('j1', '2026-11-30')] })
    expect(row.values[0]).toBe(7000)
  })

  it('grace 0 still matches a deposit one day off', () => {
    const { row } = run('2026-11-30', { grace: 0, paidJournals: ['j1'], deposits: [deposit('j1', '2026-11-29')] })
    expect(row.values[0]).toBe(0)
  })
})

describe('0.17.0 markPaid and config', () => {
  it('(g) markPaid on a repeating income adds journals without duplicates and keeps the status', () => {
    const d: ItemsDoc = { ...emptyItemsDoc(), items: [salary(['j1'])] }
    const { doc } = applyItemsOperation(d, { op: 'markPaid', id: 'salary', journalIds: ['j2', 'j1'] })
    expect(doc.items[0]).toMatchObject({ status: 'fixed', paidJournals: ['j1', 'j2'] })
    expect(() => applyItemsOperation(d, { op: 'markPaid', id: 'salary', journalIds: ['j3'], paidAmount: 100 })).toThrow(/partially/)
  })

  it('(h) tolerant config: invalid incomeGraceDays → 5; strict schema defaults to 5', () => {
    expect(parseConfig({ version: 1, incomeGraceDays: 'x' }).incomeGraceDays).toBe(5)
    expect(parseConfig({ version: 1, incomeGraceDays: 40 }).incomeGraceDays).toBe(5)
    expect(parseConfig({ version: 1 }).incomeGraceDays).toBe(5)
    expect(parseConfig({ version: 1, incomeGraceDays: 0 }).incomeGraceDays).toBe(0)
    expect(defaultConfig().incomeGraceDays).toBe(5)
    const { incomeGraceDays: _drop, ...rest } = defaultConfig()
    expect(CashflowConfigSchema.parse(rest).incomeGraceDays).toBe(5)
  })
})
