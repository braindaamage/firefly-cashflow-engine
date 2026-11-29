import { describe, expect, it } from 'vitest'
import { CashflowConfigSchema, computeProjection, defaultConfig, IncomeItemSchema, incomeOccurrences, lastBusinessDay, parseConfig, round2 } from '../src/index.js'
import type { AccountsConfig, CashflowConfig, IncomeItem, Item, ProjectionData, ProjectionResult } from '../src/index.js'
import { account, config, data, income, payment } from './helpers.js'

const TODAY = '2026-11-29'

function run(items: Item[], d: Partial<ProjectionData>, c: Partial<CashflowConfig> = {}, horizonMonths = 2) {
  return computeProjection({ today: TODAY, data: data(d), config: config({ horizonMonths, ...c }), items })
}
function accounts(p: Partial<AccountsConfig>): { accounts: AccountsConfig } {
  return { accounts: { operatingAccountIds: [], cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {}, ...p } }
}
const row = (r: ProjectionResult, id: string) => r.accountBalances.rows.find((a) => a.id === id)!
function expectInvariant(r: ProjectionResult) {
  expect(r.accountBalances.check).toEqual(r.months.map(() => 0))
  r.months.forEach((_, i) => {
    expect(round2(r.accountBalances.rows.reduce((s, a) => s + a.endOfMonthPrimary[i]!, 0))).toBe(r.balance[i])
  })
}
const salary = (p: Partial<IncomeItem> = {}) =>
  income({ id: 'salary', date: '2026-12-15', amount: 3000, repeat: { every: 'month', day: 'lastBusinessDay' }, ...p })

describe('lastBusinessDay', () => {
  it('month ending on a weekday is that day', () => {
    expect(lastBusinessDay('2027-03')).toBe('2027-03-31') // Wed, 31 days
    expect(lastBusinessDay('2027-04')).toBe('2027-04-30') // Fri, 30 days
    expect(lastBusinessDay('2026-12')).toBe('2026-12-31') // Thu
  })
  it('steps back over Saturday and Sunday', () => {
    expect(lastBusinessDay('2026-10')).toBe('2026-10-30') // 31 = Sat
    expect(lastBusinessDay('2027-01')).toBe('2027-01-29') // 31 = Sun
    expect(lastBusinessDay('2027-07')).toBe('2027-07-30') // 31 = Sat
  })
  it('February, common and leap', () => {
    expect(lastBusinessDay('2027-02')).toBe('2027-02-26') // 28 = Sun
    expect(lastBusinessDay('2028-02')).toBe('2028-02-29') // leap, Tue
    expect(lastBusinessDay('2026-02')).toBe('2026-02-27') // 28 = Sat
  })
  it('skips holidays, also chained with a weekend', () => {
    expect(lastBusinessDay('2026-12', ['2026-12-31'])).toBe('2026-12-30')
    expect(lastBusinessDay('2026-10', ['2026-10-30'])).toBe('2026-10-29') // Sat 31, Fri 30 holiday
    expect(lastBusinessDay('2026-12', ['2026-12-31', '2026-12-30', '2026-12-29'])).toBe('2026-12-28')
    expect(lastBusinessDay('2026-12', ['2026-11-30'])).toBe('2026-12-31') // other months do not matter
  })
})

describe('income with repeat.day = lastBusinessDay', () => {
  const item = income({ id: 'i', date: '2026-01-15', amount: 1, repeat: { every: 'month', day: 'lastBusinessDay' } })
  it('places each month on its last business day across a year', () => {
    expect(incomeOccurrences(item, '2027-01-01', '2027-12-31')).toEqual([
      '2027-01-29', '2027-02-26', '2027-03-31', '2027-04-30', '2027-05-31', '2027-06-30',
      '2027-07-30', '2027-08-31', '2027-09-30', '2027-10-29', '2027-11-30', '2027-12-31',
    ])
  })
  it('holidays move the day; until and the window apply to the mapped date', () => {
    expect(incomeOccurrences(item, '2027-12-01', '2027-12-31', { holidays: ['2027-12-31'] })).toEqual(['2027-12-30'])
    expect(incomeOccurrences({ ...item, repeat: { every: 'month', day: 'lastBusinessDay', until: '2027-03-30' } }, '2027-01-01', '2027-12-31')).toEqual(['2027-01-29', '2027-02-26'])
    // window ending before the mapped date: Jan 29 is out of [.., Jan 28]
    expect(incomeOccurrences(item, '2027-01-01', '2027-01-28')).toEqual([])
  })
  it('quarterly and yearly keep their period months', () => {
    const q = income({ id: 'q', date: '2026-11-10', amount: 1, repeat: { every: 'quarter', day: 'lastBusinessDay' } })
    expect(incomeOccurrences(q, '2026-11-01', '2027-12-31')).toEqual(['2026-11-30', '2027-02-26', '2027-05-31', '2027-08-31', '2027-11-30'])
    const y = income({ id: 'y', date: '2026-01-15', amount: 1, repeat: { every: 'year', day: 'lastBusinessDay' } })
    expect(incomeOccurrences(y, '2026-01-01', '2028-12-31')).toEqual(['2026-01-30', '2027-01-29', '2028-01-31'])
  })
  it('without repeat.day nothing changes', () => {
    const plain = income({ id: 'p', date: '2026-01-15', amount: 1, repeat: { every: 'month' } })
    expect(incomeOccurrences(plain, '2027-01-01', '2027-03-31')).toEqual(['2027-01-15', '2027-02-15', '2027-03-15'])
  })
  it('the projection uses it, with the configured holidays', () => {
    const accs = { accounts: [account({ id: 'main', currentBalance: 0 })] }
    const r = run([salary()], accs, {}, 3)
    expect(r.minBeforeIncome.incomeDate).toEqual([null, '2026-12-31', '2027-01-29', '2027-02-26'])
    const h = run([salary()], accs, { holidays: ['2026-12-31', '2027-01-29'] }, 3)
    expect(h.minBeforeIncome.incomeDate).toEqual([null, '2026-12-30', '2027-01-28', '2027-02-26'])
    expect(h.balance).toEqual(r.balance)
  })
  it('schemas and parsing', () => {
    const base = { kind: 'income', id: 'i', status: 'fixed', date: '2026-01-15', amount: 1, currency: 'EUR', description: 'x' }
    expect(IncomeItemSchema.safeParse({ ...base, repeat: { every: 'month', day: 'lastBusinessDay' } }).success).toBe(true)
    expect(IncomeItemSchema.safeParse({ ...base, repeat: { every: 'month' } }).success).toBe(true)
    expect(IncomeItemSchema.safeParse({ ...base, repeat: { every: 'month', day: 'firstBusinessDay' } }).success).toBe(false)
    expect(IncomeItemSchema.safeParse(base).success).toBe(true)
  })
})

describe('holidays config', () => {
  it('defaults to [] and old configs parse', () => {
    expect(defaultConfig().holidays).toEqual([])
    const { holidays: _h, ...old } = defaultConfig()
    expect(CashflowConfigSchema.parse(old).holidays).toEqual([])
    expect(parseConfig(old).holidays).toEqual([])
    expect(parseConfig({ version: 1 }).holidays).toEqual([])
  })
  it('strict rejects invalid dates; lenient filters entry by entry', () => {
    expect(CashflowConfigSchema.safeParse({ ...defaultConfig(), holidays: ['2027-01-01'] }).success).toBe(true)
    expect(CashflowConfigSchema.safeParse({ ...defaultConfig(), holidays: ['2027-02-30'] }).success).toBe(false)
    expect(parseConfig({ holidays: ['2027-01-01', 'nope', '2027-02-30', 5, '2027-12-25'] }).holidays).toEqual(['2027-01-01', '2027-12-25'])
    expect(parseConfig({ holidays: 'x', horizonMonths: 5 })).toMatchObject({ holidays: [], horizonMonths: 5 })
  })
})

describe('reserve until the next income', () => {
  const accs = {
    accounts: [
      account({ id: 'wise', name: 'Wise USD', currentBalance: 3000 }),
      account({ id: 'tr', name: 'Trade Republic', currentBalance: 0 }),
    ],
  }
  const bills = [
    payment({ id: 'p1', date: '2026-12-01', amount: 100, sourceAccountId: 'wise' }),
    payment({ id: 'p9', date: '2026-12-09', amount: 200, sourceAccountId: 'wise' }),
    payment({ id: 'p27', date: '2026-12-27', amount: 300, sourceAccountId: 'wise' }),
  ]
  const cfg = accounts({ incomeAccountId: 'wise', surplusAccountId: 'tr' })

  it('the month-end surplus keeps what the account pays until the next salary', () => {
    const r = run([salary({ destinationAccountId: 'wise' }), ...bills], accs, cfg)
    expectInvariant(r)
    const surplus = r.accountBalances.transfers.filter((t) => t.reason === 'surplus')
    // 3000 − (100 + 200 + 300) paid in December before the salary of Dec 31
    expect(surplus[0]).toMatchObject({ date: '2026-11-30', fromId: 'wise', toId: 'tr', amountPrimary: 2400 })
    expect(row(r, 'wise').minPrimary).toBe(0)
    expect(r.warnings.filter((w) => w.code === 'overdraft')).toEqual([])
  })
  it('a source without own income keeps the end-of-month reserve', () => {
    // Only the Nov-30 payment is reserved: nothing is paid later this month, so 3000 is all available.
    const r = run([payment({ id: 'dec', date: '2026-12-05', amount: 100, sourceAccountId: 'wise' })], accs, cfg)
    expect(r.accountBalances.transfers.find((t) => t.reason === 'surplus')).toMatchObject({ date: '2026-11-30', amountPrimary: 3000 })
  })
  it('incomeBuffer still adds to the reserve', () => {
    const r = run([salary({ destinationAccountId: 'wise' }), ...bills], accs, accounts({ incomeAccountId: 'wise', surplusAccountId: 'tr', incomeBuffer: 400 }))
    expect(r.accountBalances.transfers.find((t) => t.reason === 'surplus')).toMatchObject({ amountPrimary: 2000 })
  })
  it('top-ups from the income account also respect it', () => {
    const r = run(
      [salary({ destinationAccountId: 'wise' }), ...bills, payment({ id: 'big', date: '2026-11-30', amount: 5000, sourceAccountId: 'ab' })],
      { accounts: [...accs.accounts, account({ id: 'ab', name: 'BBVA', currentBalance: 0 })] },
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'] }),
    )
    expectInvariant(r)
    const t = r.accountBalances.transfers.find((x) => x.reason === 'autoTopUp')!
    expect(t.amountPrimary).toBe(2400) // not 3000: Dec 1/9/27 payments are reserved
    expect(row(r, 'wise').minPrimary).toBe(0)
  })
})

describe('minBeforeIncome', () => {
  const accs = { accounts: [account({ id: 'main', currentBalance: 1000 })] }
  const out = (id: string, date: string, amount: number) => payment({ id, date, amount, sourceAccountId: 'main' })

  it('salary at month end and charges before it', () => {
    const r = run([salary(), out('a', '2026-12-05', 800), out('b', '2026-12-20', 900)], accs, {}, 2)
    expectInvariant(r)
    expect(r.minBeforeIncome).toEqual({
      value: [1000, -700, 2300],
      date: [null, '2026-12-20', null],
      incomeDate: [null, '2026-12-31', '2027-01-29'],
    })
    const w = r.warnings.filter((x) => x.code === 'shortBeforeIncome')
    expect(w).toHaveLength(1)
    expect(w[0]).toMatchObject({ month: '2026-12', amount: -700, date: '2026-12-20' })
    expect(w[0]!.message).toBe('Not enough money before the income of 2026-12-31: short 700.00 EUR (minimum on 2026-12-20)')
  })
  it('the opening balance counts, and income on the first day leaves only it', () => {
    // Current month: today starts at −50 (before today flows); the income of today does not count as "before".
    const r = run([income({ id: 'today', date: TODAY, amount: 500 })], { accounts: [account({ id: 'main', currentBalance: -50 })] }, {}, 1)
    expect(r.minBeforeIncome.incomeDate[0]).toBe(TODAY)
    expect(r.minBeforeIncome.value[0]).toBe(-50)
    expect(r.minBeforeIncome.date[0]).toBeNull()
    expect(r.warnings.find((x) => x.code === 'shortBeforeIncome')!.message).toBe('Not enough money before the income of 2026-11-29: short 50.00 EUR (minimum at the start of the month)')
  })
  it('the largest income of the month defines the date; ties go to the earliest', () => {
    const r = run(
      [income({ id: 'small', date: '2026-12-02', amount: 100 }), income({ id: 'big', date: '2026-12-20', amount: 900 }), out('c', '2026-12-10', 600), income({ id: 'big2', date: '2026-12-25', amount: 900 })],
      accs,
      {},
      1,
    )
    expect(r.minBeforeIncome.incomeDate[1]).toBe('2026-12-20')
    expect(r.minBeforeIncome.value[1]).toBe(500) // 1000 +100 −600 at Dec 10; opening 1000; Dec 2 → 1100
    expect(r.minBeforeIncome.date[1]).toBe('2026-12-10')
  })
  it('a month without income uses the whole month', () => {
    const r = run([out('d', '2027-01-15', 300)], accs, {}, 2)
    expect(r.minBeforeIncome.incomeDate).toEqual([null, null, null])
    expect(r.minBeforeIncome.value).toEqual([1000, 1000, 700])
    expect(r.minBeforeIncome.date).toEqual([null, null, '2027-01-15'])
  })
  it('equals the total of all rows (cards and top-ups do not change it) and the invariant holds', () => {
    const r = run(
      [salary({ destinationAccountId: 'main' }), out('e', '2026-12-10', 400)],
      { accounts: [account({ id: 'main', currentBalance: 100 }), account({ id: 'ab', name: 'BBVA', currentBalance: 0 })] },
      accounts({ incomeAccountId: 'main', operatingAccountIds: ['ab'] }),
      1,
    )
    expectInvariant(r)
    expect(r.minBeforeIncome.value[1]).toBe(-300)
  })
  it('without accounts it is still produced from the total', () => {
    const r = run([salary(), payment({ id: 'x', date: '2026-12-10', amount: 250 })], { accounts: [] }, {}, 1)
    expect(r.minBeforeIncome).toEqual({ value: [0, -250], date: [null, '2026-12-10'], incomeDate: [null, '2026-12-31'] })
    expect(r.accountBalances.check).toEqual([0, 0])
  })
  it('no warning when never negative', () => {
    const r = run([salary(), out('f', '2026-12-10', 100)], accs, {}, 2)
    expect(r.warnings.some((x) => x.code === 'shortBeforeIncome')).toBe(false)
  })
})

describe('shortBeforeIncome aggregation', () => {
  const accs = { accounts: [account({ id: 'main', currentBalance: 1000 })] }
  const out = (id: string, date: string, amount: number) => payment({ id, date, amount, sourceAccountId: 'main' })

  it('one warning per run of consecutive negative months', () => {
    const r = run([salary(), out('a', '2026-12-05', 1500), out('b', '2027-01-10', 3200)], accs, {}, 3)
    expect(r.minBeforeIncome.value).toEqual([1000, -500, -700, 2300])
    const w = r.warnings.filter((x) => x.code === 'shortBeforeIncome')
    expect(w).toHaveLength(1)
    expect(w[0]).toMatchObject({ month: '2026-12', amount: -700, date: '2027-01-10' })
    expect(w[0]!.message).toBe(
      'Not enough money before the income of 2026-12-31: short 500.00 EUR (minimum on 2026-12-05) (also in 1 following month, worst 700.00 EUR on 2027-01-10)',
    )
  })
  it('separate runs give separate warnings; longer runs say "months"', () => {
    const r = run([salary(), out('a', '2026-12-05', 1500), out('b', '2027-01-10', 100), out('c', '2027-02-05', 7000)], accs, {}, 3)
    const w = r.warnings.filter((x) => x.code === 'shortBeforeIncome')
    expect(w.map((x) => x.month)).toEqual(['2026-12', '2027-02'])
    const r2 = run([salary(), out('a', '2026-12-05', 1500), out('b', '2027-01-10', 4500), out('c', '2027-02-05', 4500)], accs, {}, 3)
    const w2 = r2.warnings.filter((x) => x.code === 'shortBeforeIncome')
    expect(w2).toHaveLength(1)
    expect(w2[0]!.message).toContain('(also in 2 following months, worst ')
  })
})

describe('reserve window: review fixes', () => {
  it('a far one-off income into a source does not stretch its reserve (no false overdraft)', () => {
    const r = run(
      [
        income({ id: 'interest', date: '2027-10-15', amount: 5, destinationAccountId: 'tr' }),
        payment({ id: 'trBill', date: '2026-12-20', amount: 400, sourceAccountId: 'tr' }),
        payment({ id: 'need', date: '2026-12-03', amount: 1000, sourceAccountId: 'ab' }),
      ],
      { accounts: [account({ id: 'ab', name: 'ABANCA', currentBalance: 0 }), account({ id: 'tr', name: 'Trade Republic', currentBalance: 2000 }), account({ id: 'wise', name: 'Wise', currentBalance: 0 })] },
      accounts({ incomeAccountId: 'wise', operatingAccountIds: ['ab'], topUpSourcesByAccount: { ab: ['tr'] } }),
      12,
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers.filter((t) => t.reason === 'autoTopUp')[0]).toMatchObject({ date: '2026-12-03', fromId: 'tr', toId: 'ab', amountPrimary: 1000 })
    expect(r.warnings.some((w) => w.code === 'overdraft' && w.accountId === 'ab')).toBe(false)
  })

  it('a small refund mid-month does not shorten the reserve before the next salary', () => {
    const r = run(
      [
        salary({ destinationAccountId: 'wise' }),
        income({ id: 'refund', date: '2026-12-05', amount: 10, destinationAccountId: 'wise' }),
        payment({ id: 'p1', date: '2026-12-01', amount: 100, sourceAccountId: 'wise' }),
        payment({ id: 'p9', date: '2026-12-09', amount: 200, sourceAccountId: 'wise' }),
        payment({ id: 'p27', date: '2026-12-27', amount: 300, sourceAccountId: 'wise' }),
      ],
      { accounts: [account({ id: 'wise', name: 'Wise USD', currentBalance: 3000 }), account({ id: 'tr', name: 'Trade Republic', currentBalance: 0 })] },
      accounts({ incomeAccountId: 'wise', surplusAccountId: 'tr' }),
    )
    expectInvariant(r)
    expect(r.accountBalances.transfers.filter((t) => t.reason === 'surplus')[0]).toMatchObject({ date: '2026-11-30', amountPrimary: 2400 })
    expect(row(r, 'wise').minPrimary).toBeGreaterThanOrEqual(0)
  })
})
