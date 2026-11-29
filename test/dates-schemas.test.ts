import { describe, expect, it } from 'vitest'
import {
  addDays,
  addMonthsClamped,
  addMonthsToMonth,
  dayDiff,
  isValidDate,
  isValidMonth,
  lastDayOfMonth,
  monthDiff,
  ItemSchema,
  ItemsDocSchema,
  CashflowConfigSchema,
  parseConfig,
  defaultConfig,
  DEFAULT_CONFIG,
} from '../src/index.js'

describe('dates', () => {
  it('validates dates and months', () => {
    expect(isValidDate('2026-02-29')).toBe(false)
    expect(isValidDate('2028-02-29')).toBe(true)
    expect(isValidDate('2026-13-01')).toBe(false)
    expect(isValidDate('2026-1-01')).toBe(false)
    expect(isValidMonth('2026-12')).toBe(true)
    expect(isValidMonth('2026-00')).toBe(false)
  })

  it('adds months to months across years', () => {
    expect(addMonthsToMonth('2026-11', 2)).toBe('2027-01')
    expect(addMonthsToMonth('2026-01', -1)).toBe('2025-12')
    expect(addMonthsToMonth('2026-01', -13)).toBe('2024-12')
    expect(monthDiff('2026-11', '2027-02')).toBe(3)
  })

  it('clamps the day without carrying it over', () => {
    expect(addMonthsClamped('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonthsClamped('2026-01-31', 2)).toBe('2026-03-31')
    expect(addMonthsClamped('2028-01-31', 1)).toBe('2028-02-29')
    expect(lastDayOfMonth('2026-04')).toBe('2026-04-30')
  })

  it('adds days and computes differences', () => {
    expect(addDays('2026-11-29', 5)).toBe('2026-12-04')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('1970-01-01', 0)).toBe('1970-01-01')
    expect(dayDiff('2026-12-31', '2027-01-05')).toBe(5)
    expect(dayDiff('2024-01-01', '2025-01-01')).toBe(366)
  })
})

describe('item schemas', () => {
  const base = { id: 'p1', kind: 'payment', status: 'fixed', date: '2026-12-21', amount: 100, currency: 'EUR', description: 'x' }

  it('accepts a valid payment and rejects bad ids', () => {
    expect(ItemSchema.safeParse(base).success).toBe(true)
    expect(ItemSchema.safeParse({ ...base, id: 'Bad Id' }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, id: '-x' }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, id: 'a'.repeat(81) }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, id: 'm100-2025_4.12' }).success).toBe(true)
  })

  it('validates amounts, dates, ranges, partial and series', () => {
    expect(ItemSchema.safeParse({ ...base, amount: 0 }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, date: '2026-02-30' }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, currency: 'eur' }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, range: { min: 90, max: 110 } }).success).toBe(true)
    expect(ItemSchema.safeParse({ ...base, range: { min: 110, max: 120 } }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, range: { min: 120, max: 90 } }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, status: 'partial' }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, status: 'partial', paidAmount: 100 }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, status: 'partial', paidAmount: 40 }).success).toBe(true)
    expect(ItemSchema.safeParse({ ...base, status: 'paid', paidJournals: [] }).success).toBe(true)
    expect(ItemSchema.safeParse({ ...base, series: { id: 's', n: 5, of: 4 } }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, series: { id: 's', n: 4, of: 12 } }).success).toBe(true)
  })

  it('validates income, overrides and bill adjustments', () => {
    const inc = { id: 'i1', kind: 'income', status: 'fixed', date: '2026-12-01', amount: 1, currency: 'EUR', description: 'n' }
    expect(ItemSchema.safeParse({ ...inc, repeat: { every: 'month', until: null } }).success).toBe(true)
    expect(ItemSchema.safeParse({ ...inc, status: 'paid', repeat: { every: 'month' } }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...inc, status: 'partial' }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...inc, repeat: { every: 'month', until: '2026-11-01' } }).success).toBe(false)
    const ov = { id: 'o1', kind: 'categoryOverride', status: 'fixed', category: 'Ocio', from: '2026-12', amount: 0, currency: 'EUR' }
    expect(ItemSchema.safeParse(ov).success).toBe(true)
    expect(ItemSchema.safeParse({ ...ov, to: '2026-11' }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...ov, status: 'paid' }).success).toBe(false)
    const adj = { id: 'a1', kind: 'billAdjustment', status: 'estimated', billId: '5', from: '2027-01-01', amount: 50 }
    expect(ItemSchema.safeParse(adj).success).toBe(true)
    expect(ItemSchema.safeParse({ ...adj, until: '2026-12-31' }).success).toBe(false)
    expect(ItemSchema.safeParse({ ...adj, range: { min: 60, max: 70 } }).success).toBe(false)
  })

  it('rejects duplicate ids in a document', () => {
    const doc = { version: 1, rev: 0, updatedAt: '', items: [base, base] }
    expect(ItemsDocSchema.safeParse(doc).success).toBe(false)
  })
})

describe('config', () => {
  it('fills missing fields with defaults and tolerates invalid ones', () => {
    expect(parseConfig(null)).toEqual(defaultConfig())
    expect(parseConfig('true')).toEqual(defaultConfig())
    const c = parseConfig({ horizonMonths: 24, historyMonths: 99, rangeMode: 'max' })
    expect(c.horizonMonths).toBe(24)
    expect(c.historyMonths).toBe(DEFAULT_CONFIG.historyMonths)
    expect(c.rangeMode).toBe('max')
    expect(c.excludedCategories).toEqual(DEFAULT_CONFIG.excludedCategories)
  })

  it('strict schema enforces limits', () => {
    expect(CashflowConfigSchema.safeParse(defaultConfig()).success).toBe(true)
    expect(CashflowConfigSchema.safeParse({ ...defaultConfig(), horizonMonths: 61 }).success).toBe(false)
    expect(CashflowConfigSchema.safeParse({ ...defaultConfig(), fxOverrides: { CLP: -1 } }).success).toBe(false)
  })

  it('defaultConfig returns independent copies', () => {
    const a = defaultConfig()
    a.excludedCategories.push('X')
    expect(defaultConfig().excludedCategories).not.toContain('X')
  })
})
