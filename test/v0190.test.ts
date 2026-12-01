import { describe, expect, it } from 'vitest'
import {
  CashflowConfigSchema,
  ItemSchema,
  computeProjection,
  loadProjectionData,
  parseConfig,
  round2,
} from '../src/index.js'
import type {
  BudgetInput,
  BudgetRuleInput,
  CashflowConfig,
  CategoryOverrideItem,
  HistoryTransaction,
  Item,
  ProjectionData,
  ProjectionResult,
  Row,
} from '../src/index.js'
import { account, config, data, fakeFetch, page, tx } from './helpers.js'
import { regressionCases } from './fixtures/regression-inputs.js'
import v0180Accounts from './fixtures/v0180/accounts.json' with { type: 'json' }
import v0180Overrides from './fixtures/v0180/overrides.json' with { type: 'json' }
import v0180Plain from './fixtures/v0180/plain.json' with { type: 'json' }

const V0180: Record<string, unknown> = { plain: v0180Plain, overrides: v0180Overrides, accounts: v0180Accounts }

const TODAY = '2026-12-01'

// ─── Fixtures: production as of 2026-12-01 ────────────────────────────────────

const compras = (p: Partial<BudgetInput> = {}): BudgetInput => ({
  id: '1',
  name: 'Compras',
  active: true,
  autoType: 'rollover',
  autoAmount: 300,
  autoPeriod: 'monthly',
  currency: 'EUR',
  limits: [{ start: '2026-12-01', end: '2026-12-31', amount: 318.05, currency: 'EUR' }],
  ...p,
})
const salidas = (p: Partial<BudgetInput> = {}): BudgetInput => ({
  id: '2',
  name: 'Salidas',
  active: true,
  autoType: 'rollover',
  autoAmount: 200,
  autoPeriod: 'monthly',
  currency: 'EUR',
  limits: [{ start: '2026-12-01', end: '2026-12-31', amount: 200, currency: 'EUR' }],
  ...p,
})
const RULES: BudgetRuleInput[] = [
  { id: '17', active: true, budgetName: 'Compras', categories: ['Compras', 'Ropa', 'Games', 'Hobbies', 'Regalos'] },
  { id: '18', active: true, budgetName: 'Salidas', categories: ['Salidas', 'Conciertos'] },
]

const ov = (id: string, category: string, amount: number, p: Partial<CategoryOverrideItem> = {}): CategoryOverrideItem => ({
  id,
  kind: 'categoryOverride',
  status: 'fixed',
  category,
  from: '2026-12',
  to: '2030-12',
  amount,
  currency: 'EUR',
  ...p,
})
const budgetOv = (id: string, budget: string, amount: number, p: Partial<CategoryOverrideItem> = {}): CategoryOverrideItem => {
  const { category: _c, ...rest } = ov(id, 'x', amount, p)
  return { ...rest, budget }
}
/** Base items of production that override member categories. */
const BASE_ITEMS: Item[] = [
  ov('ropa-en-compras', 'Ropa', 0),
  ov('games-en-compras', 'Games', 0),
  ov('regalos-en-compras', 'Regalos', 0),
  ov('conciertos-en-salidas', 'Conciertos', 0),
  ov('compras-presupuesto', 'Compras', 300),
  ov('salidas-presupuesto', 'Salidas', 200),
]

/** Six months of history (Jun–Nov) plus December up to today. */
function history(extra: HistoryTransaction[] = []): HistoryTransaction[] {
  const out: HistoryTransaction[] = []
  for (const m of ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']) {
    out.push(tx({ date: `${m}-03`, amount: 240, category: 'Supermercado', sourceId: '1' }))
    out.push(tx({ date: `${m}-10`, amount: 90, category: 'Ropa', sourceId: '5', budgetId: '1', budgetName: 'Compras' }))
    out.push(tx({ date: `${m}-12`, amount: 60, category: 'Compras', sourceId: '5', budgetId: '1', budgetName: 'Compras' }))
    out.push(tx({ date: `${m}-20`, amount: 45, category: 'Salidas', sourceId: '1', budgetId: '2', budgetName: 'Salidas' }))
  }
  out.push(tx({ date: '2026-12-01', amount: 149.3, category: 'Ropa', sourceId: '5', budgetId: '1', budgetName: 'Compras' }))
  return [...out, ...extra]
}

function run(
  opts: {
    items?: Item[]
    scenarioItems?: Item[]
    transactions?: HistoryTransaction[]
    budgets?: BudgetInput[] | undefined
    rules?: BudgetRuleInput[]
    cfg?: Partial<CashflowConfig>
    d?: Partial<ProjectionData>
  } = {},
): ProjectionResult {
  const cfg = config({ horizonMonths: 4, ...opts.cfg })
  const d = data({
    today: TODAY,
    accounts: [account({ id: '1', name: 'Main', currentBalance: 20000 }), account({ id: '5', name: 'Shopping', currentBalance: 10000 })],
    transactions: opts.transactions ?? history(),
    historyRange: { from: '2026-06-01', to: TODAY },
    config: cfg,
    ...('budgets' in opts ? (opts.budgets ? { budgets: opts.budgets } : {}) : { budgets: [compras(), salidas()] }),
    budgetRules: opts.rules ?? RULES,
    ...opts.d,
  })
  return computeProjection({
    today: TODAY,
    data: d,
    config: cfg,
    items: opts.items ?? BASE_ITEMS,
    ...(opts.scenarioItems ? { scenarioItems: opts.scenarioItems } : {}),
  })
}
const rowOf = (r: ProjectionResult, id: string): Row => {
  const x = r.variable.rows.find((y) => y.id === id)
  if (!x) throw new Error(`no row ${id}: ${r.variable.rows.map((y) => y.id).join(', ')}`)
  return x
}
const warn = (r: ProjectionResult, code: string) => r.warnings.filter((w) => w.code === code)

// ─── Real December case ───────────────────────────────────────────────────────

describe('budget groups: real December case', () => {
  const r = run()

  it('Compras: plan = limit 318.05, actual 149.30, pending 168.75, rollover 18.05, future months 300', () => {
    const g = rowOf(r, 'budget:1')
    expect(g.kind).toBe('budgetGroup')
    expect(g.label).toBe('Compras')
    expect(g.budget).toEqual({ id: '1', name: 'Compras', autoType: 'rollover', rollover: 18.05 })
    expect(g.plan).toBe(318.05)
    expect(g.actual).toBe(149.3)
    expect(g.values).toEqual([168.75, 300, 300, 300, 300])
    expect(g.children!.map((c) => [c.id, c.actual])).toEqual([
      ['Ropa', 149.3],
      ['Compras', 0],
      ['Games', 0],
      ['Hobbies', 0],
      ['Regalos', 0],
    ])
    for (const c of g.children!) {
      expect(c.plan).toBe(0)
      expect(c.values).toEqual([0, 0, 0, 0, 0])
    }
  })

  it('Salidas: limit equal to the auto amount → rollover 0, pending 200', () => {
    const g = rowOf(r, 'budget:2')
    expect(g.budget).toEqual({ id: '2', name: 'Salidas', autoType: 'rollover', rollover: 0 })
    expect([g.plan, g.actual]).toEqual([200, 0])
    expect(g.values).toEqual([200, 200, 200, 200, 200])
    expect(g.children!.map((c) => c.id)).toEqual(['Conciertos', 'Salidas'])
  })

  it('member categories are not projected on their own and their overrides are ignored with a warning', () => {
    expect(r.variable.rows.map((x) => x.id)).toEqual(['budget:1', 'Supermercado', 'budget:2'])
    const ignored = warn(r, 'memberOverrideIgnored')
    expect(ignored.map((w) => [w.itemId, w.category, w.budget])).toEqual([
      ['ropa-en-compras', 'Ropa', 'Compras'],
      ['games-en-compras', 'Games', 'Compras'],
      ['regalos-en-compras', 'Regalos', 'Compras'],
      ['conciertos-en-salidas', 'Conciertos', 'Salidas'],
      ['compras-presupuesto', 'Compras', 'Compras'],
      ['salidas-presupuesto', 'Salidas', 'Salidas'],
    ])
    expect(warn(r, 'memberWithoutBudget')).toEqual([])
    expect(warn(r, 'memberOtherBudget')).toEqual([])
  })

  it('section totals do not count the children twice', () => {
    const top = r.variable.rows
    r.months.forEach((_, i) => expect(r.variable.total[i]).toBe(round2(top.reduce((s, x) => s + x.values[i]!, 0))))
    expect(r.variable.planTotal).toBe(round2(318.05 + 240 + 200))
    expect(r.variable.actualTotal).toBe(149.3)
    expect(r.variable.total[0]).toBe(round2(168.75 + 240 + 200))
  })

  it('0.18.0 reserved 149.30 more in December (minus the 18.05 of rollover now in the plan)', () => {
    const old = run({ budgets: undefined, rules: [] })
    expect(round2(old.variable.total[0]! - r.variable.total[0]!)).toBe(round2(149.3 - 18.05))
  })
})

// ─── Actual of the group ──────────────────────────────────────────────────────

describe('budget groups: actual of the current month', () => {
  it('a member without budget counts in its group and raises memberWithoutBudget', () => {
    const r = run({
      transactions: history([
        tx({ date: '2026-12-01', amount: 20, category: 'Ropa', sourceId: '5' }),
        tx({ date: '2026-12-01', amount: 5, category: 'Ropa', sourceId: '5' }),
      ]),
    })
    const g = rowOf(r, 'budget:1')
    expect(g.actual).toBe(174.3)
    expect(g.values[0]).toBe(round2(318.05 - 174.3))
    expect(g.children!.find((c) => c.id === 'Ropa')!.actual).toBe(174.3)
    expect(warn(r, 'memberWithoutBudget').map((w) => [w.category, w.budget, w.count, w.month])).toEqual([['Ropa', 'Compras', 2, '2026-12']])
  })

  it('a member with another budget counts in that budget and raises memberOtherBudget', () => {
    const r = run({ transactions: history([tx({ date: '2026-12-01', amount: 30, category: 'Ropa', sourceId: '1', budgetId: '2', budgetName: 'Salidas' })]) })
    expect(rowOf(r, 'budget:1').actual).toBe(149.3)
    const s = rowOf(r, 'budget:2')
    expect(s.actual).toBe(30)
    expect(s.values[0]).toBe(170)
    expect(s.children!.find((c) => c.id === 'Ropa')!.actual).toBe(30)
    expect(warn(r, 'memberOtherBudget').map((w) => [w.category, w.budget, w.count])).toEqual([['Ropa', 'Salidas', 1]])
  })

  it('an active budget without members carried this month forms its own group (its budget rules)', () => {
    const viajes = compras({ id: '3', name: 'Viajes', autoType: 'reset', autoAmount: 500, limits: [] })
    const r = run({ budgets: [compras(), salidas(), viajes], transactions: history([tx({ date: '2026-12-01', amount: 70, category: 'Ropa', sourceId: '5', budgetId: '3', budgetName: 'Viajes' })]) })
    const v = rowOf(r, 'budget:3')
    expect([v.plan, v.actual, v.values[0], v.values[1]]).toEqual([500, 70, 430, 500])
    expect(v.children!.map((c) => [c.id, c.actual])).toEqual([['Ropa', 70]])
    const g = rowOf(r, 'budget:1')
    expect([g.plan, g.actual, g.values[0]]).toEqual([318.05, 149.3, 168.75])
    expect(warn(r, 'memberOtherBudget').map((w) => [w.category, w.budget, w.count])).toEqual([['Ropa', 'Viajes', 1]])
    expect(warn(r, 'memberWithoutBudget')).toEqual([])
    // Its pending amount goes to the account of the category that spent it.
    expect(r.accountBalances.assignments.some((x) => x.kind === 'category' && x.key === 'Ropa' && x.accountId === '5')).toBe(true)
  })

  it('an active budget without members and without spending this month is not a group', () => {
    const r = run({ budgets: [compras(), salidas(), compras({ id: '3', name: 'Viajes', autoAmount: 500, limits: [] })] })
    expect(r.variable.rows.map((x) => x.id)).not.toContain('budget:3')
  })

  it('a budget that is not active counts in the group of its category with inactiveBudget (not memberWithoutBudget)', () => {
    const r = run({
      budgets: [compras(), salidas(), compras({ id: '3', name: 'Viejo', active: false })],
      transactions: history([
        tx({ date: '2026-12-01', amount: 10, category: 'Ropa', budgetId: '3', budgetName: 'Viejo' }),
        tx({ date: '2026-12-01', amount: 7, category: 'Varios', budgetId: '99', budgetName: 'Borrado' }),
      ]),
    })
    expect(rowOf(r, 'budget:1').actual).toBe(159.3)
    expect(rowOf(r, 'Varios').actual).toBe(7)
    expect(r.variable.rows.map((x) => x.id)).not.toContain('budget:3')
    expect(warn(r, 'inactiveBudget').map((w) => [w.category, w.budget, w.count])).toEqual([
      ['Ropa', 'Viejo', 1],
      ['Varios', 'Borrado', 1],
    ])
    expect(warn(r, 'memberWithoutBudget')).toEqual([])
  })

  it('uses the same variable filters: bills, excluded categories and debt payments are not group spending', () => {
    const r = run({
      transactions: history([
        tx({ date: '2026-12-01', amount: 11, category: 'Ropa', billId: 'b1', budgetId: '1' }),
        tx({ date: '2026-12-01', amount: 12, category: 'Impuestos', budgetId: '1' }),
        tx({ date: '2026-12-01', amount: 13, category: 'Ropa', destinationType: 'Loan', budgetId: '1' }),
      ]),
    })
    expect(rowOf(r, 'budget:1').actual).toBe(149.3)
  })
})

// ─── Membership ───────────────────────────────────────────────────────────────

describe('budget groups: membership', () => {
  const members = (r: ProjectionResult, id: string) => rowOf(r, id).children!.map((c) => c.id).sort()

  it('by majority of the transactions with a budget (wins over the rules)', () => {
    const extra = [
      tx({ date: '2026-10-05', amount: 10, category: 'Hobbies', budgetId: '2' }),
      tx({ date: '2026-10-06', amount: 10, category: 'Hobbies', budgetId: '2' }),
      tx({ date: '2026-09-06', amount: 10, category: 'Hobbies', budgetId: '2' }),
      tx({ date: '2026-10-07', amount: 10, category: 'Hobbies', budgetId: '1' }),
      tx({ date: '2026-10-08', amount: 10, category: 'Hobbies' }), // without budget: not counted
    ]
    const r = run({ transactions: history(extra) })
    expect(members(r, 'budget:2')).toContain('Hobbies')
    expect(members(r, 'budget:1')).not.toContain('Hobbies')
    // 3 of 5 with Salidas; the rule backs Compras, so the votes alone decide.
    expect(warn(r, 'memberByVotesOnly').map((w) => [w.category, w.budget])).toEqual([['Hobbies', 'Salidas']])
    expect(warn(r, 'memberAmbiguous')).toEqual([])
  })

  it('one stray budgeted transaction does not move a category: memberAmbiguous and its average stays', () => {
    const r = run({ transactions: history([tx({ date: '2026-08-04', amount: 15, category: 'Supermercado', budgetId: '1' })]) })
    expect(members(r, 'budget:1')).not.toContain('Supermercado')
    expect(rowOf(r, 'Supermercado').values[1]).toBe(round2(240 + 15 / 6))
    expect(warn(r, 'memberAmbiguous').map((w) => [w.category, w.budget, w.count, w.total])).toEqual([['Supermercado', 'Compras', 1, 7]])
    // The December figures do not move.
    const g = rowOf(r, 'budget:1')
    expect([g.plan, g.actual, g.values[0], g.values[1], g.budget!.rollover]).toEqual([318.05, 149.3, 168.75, 300, 18.05])
  })

  it('needs at least 2 votes, and the current month does not vote', () => {
    const r = run({
      rules: [],
      transactions: history([
        tx({ date: '2026-10-04', amount: 50, category: 'Cine', budgetId: '2' }), // 1 of 1: not enough
        tx({ date: '2026-12-01', amount: 20, category: 'Libros', budgetId: '2' }),
        tx({ date: '2026-12-01', amount: 20, category: 'Libros', budgetId: '2' }),
      ]),
    })
    // Libros is a child only because its spending carried the budget (not a member: an override on it would apply).
    expect(members(r, 'budget:2')).toEqual(['Libros', 'Salidas'])
    expect(warn(r, 'memberByVotesOnly').map((w) => w.category)).toEqual(['Ropa'])
    expect(warn(r, 'memberAmbiguous').map((w) => [w.category, w.count, w.total])).toEqual([['Cine', 1, 1]])
    // Their current spending still counts in the budget it carries.
    expect(rowOf(r, 'budget:2').actual).toBe(40)
    expect(rowOf(r, 'Cine').values[1]).toBe(round2(50 / 6))
  })

  it('without a strict majority, the rules decide', () => {
    const extra = [
      tx({ date: '2026-10-05', amount: 10, category: 'Hobbies', budgetId: '2' }),
      tx({ date: '2026-10-07', amount: 10, category: 'Hobbies', budgetId: '1' }),
    ]
    const r = run({ transactions: history(extra) })
    expect(members(r, 'budget:1')).toContain('Hobbies')
  })

  it('by rule when the category has no transactions; inactive rules are ignored', () => {
    const r = run({ rules: [...RULES, { id: '19', active: false, budgetName: 'Salidas', categories: ['Cine'] }] })
    expect(members(r, 'budget:1')).toEqual(['Compras', 'Games', 'Hobbies', 'Regalos', 'Ropa'])
    expect(members(r, 'budget:2')).toEqual(['Conciertos', 'Salidas'])
  })

  it('by the manual fallback in the configuration', () => {
    const r = run({ rules: [], cfg: { budgetGroups: { Salidas: ['Cine', 'Conciertos'], Inexistente: ['Libros'] } } })
    expect(members(r, 'budget:2')).toEqual(['Cine', 'Conciertos', 'Salidas'])
    // Ropa and Compras by their transactions; the principal by its name.
    expect(members(r, 'budget:1')).toEqual(['Compras', 'Ropa'])
    // Ropa only by votes (Compras is backed by its name).
    expect(warn(r, 'memberByVotesOnly').map((w) => [w.category, w.budget])).toEqual([['Ropa', 'Compras']])
  })
})

// ─── Overrides of a group ─────────────────────────────────────────────────────

describe('budget groups: categoryOverride with budget', () => {
  it('replaces the plan from Firefly, also with a schedule', () => {
    const items = [
      ...BASE_ITEMS,
      budgetOv('compras-ov', 'Compras', 250, { status: 'estimated', schedule: [{ from: '2027-02', to: '2027-03', amount: 400 }] }),
    ]
    const g = rowOf(run({ items }), 'budget:1')
    expect(g.plan).toBe(250)
    expect(g.values).toEqual([round2(250 - 149.3), 250, 400, 400, 250])
    expect(g.cells[0]).toEqual({ manual: true, estimated: true, itemIds: ['compras-ov'] })
    expect(g.cells[2]!.scheduleFrom).toEqual(['2027-02'])
    // Rollover is still the informative Firefly figure.
    expect(g.budget!.rollover).toBe(18.05)
  })

  it('works in a scenario and only in its months', () => {
    const r = run({ scenarioItems: [budgetOv('sc-salidas', 'Salidas', 120, { from: '2027-01', to: '2027-02' })] })
    expect(r.meta.scenario).toBe(true)
    expect(rowOf(r, 'budget:2').values).toEqual([200, 120, 120, 200, 200])
  })

  it('an override with an unknown budget is ignored with a warning', () => {
    const r = run({ items: [budgetOv('x', 'Viajes', 100)] })
    expect(warn(r, 'unknownBudget').map((w) => [w.itemId, w.budget])).toEqual([['x', 'Viajes']])
  })

  it('the schema requires exactly one of category or budget', () => {
    const base = { id: 'a', kind: 'categoryOverride', status: 'fixed', from: '2026-12', amount: 1, currency: 'EUR' }
    expect(ItemSchema.safeParse({ ...base, budget: 'Compras' }).success).toBe(true)
    expect(ItemSchema.safeParse({ ...base, category: 'Ropa' }).success).toBe(true)
    expect(ItemSchema.safeParse(base).success).toBe(false)
    expect(ItemSchema.safeParse({ ...base, category: 'Ropa', budget: 'Compras' }).success).toBe(false)
  })
})

// ─── Plan from Firefly ────────────────────────────────────────────────────────

describe('budget groups: plan from Firefly', () => {
  it('without limit, the current month uses the auto amount; future limits win over it', () => {
    const b = compras({
      autoType: 'reset',
      limits: [{ start: '2027-02-01', end: '2027-02-28', amount: 500, currency: 'EUR' }],
    })
    const g = rowOf(run({ budgets: [b, salidas()] }), 'budget:1')
    expect(g.plan).toBe(300)
    expect(g.values).toEqual([round2(300 - 149.3), 300, 500, 300, 300])
    expect(g.budget).toEqual({ id: '1', name: 'Compras', autoType: 'reset', rollover: null })
  })

  it('without limit nor auto-budget: plan 0 and budgetWithoutLimit', () => {
    const r = run({ budgets: [compras({ autoType: null, autoAmount: null, autoPeriod: null, limits: [] }), salidas()] })
    const g = rowOf(r, 'budget:1')
    expect([g.plan, g.actual]).toEqual([0, 149.3])
    expect(g.values).toEqual([0, 0, 0, 0, 0])
    expect(warn(r, 'budgetWithoutLimit').map((w) => [w.budget, w.month])).toEqual([['Compras', '2026-12']])
  })

  it('a non-monthly auto-budget is treated as without auto (budgetPeriodUnsupported)', () => {
    const r = run({ budgets: [compras({ autoPeriod: 'quarterly' }), salidas()] })
    const g = rowOf(r, 'budget:1')
    expect(g.plan).toBe(318.05)
    expect(g.values.slice(1)).toEqual([0, 0, 0, 0])
    expect(g.budget!.rollover).toBeNull()
    expect(warn(r, 'budgetPeriodUnsupported').map((w) => w.budget)).toEqual(['Compras'])
    expect(warn(r, 'budgetWithoutLimit').map((w) => w.month)).toEqual(['2027-01'])
  })

  it('converts limits and auto amounts in another currency', () => {
    const b = compras({ currency: 'USD', autoAmount: 100, limits: [{ start: '2026-12-01', end: '2026-12-31', amount: 200, currency: 'USD' }] })
    const r = run({ budgets: [b, salidas()], d: { ratesUsed: { USD: { factor: 0.9, date: '2026-11-30', source: 'firefly' } } } })
    const g = rowOf(r, 'budget:1')
    expect(g.plan).toBe(180)
    expect(g.values[1]).toBe(90)
    expect(g.budget!.rollover).toBe(90)
  })

  it('inactive budgets are not groups', () => {
    const r = run({ budgets: [compras({ active: false }), salidas()] })
    expect(r.variable.rows.map((x) => x.id)).not.toContain('budget:1')
    expect(rowOf(r, 'Ropa').plan).toBe(0) // its override applies again
  })
})

// ─── Unavailable budgets and no regression ────────────────────────────────────

describe('budget groups: unavailable budgets and no regression', () => {
  it('budgets that could not be loaded: no groups, warning, and the same figures as without budgets', () => {
    const r = run({ d: { budgetsUnavailable: true } })
    const none = run({ budgets: undefined, rules: [] })
    expect(warn(r, 'budgetsUnavailable')).toHaveLength(1)
    expect(r.variable).toEqual(none.variable)
    expect(r.balance).toEqual(none.balance)
    expect(r.warnings.filter((w) => w.code !== 'budgetsUnavailable')).toEqual(none.warnings)
  })

  it('budgets that could not be loaded: a `budget` override is a plan-only row of its own; members go back to their averages', () => {
    const r = run({ d: { budgetsUnavailable: true }, items: [budgetOv('compras-ov', 'Compras', 300)] })
    const g = rowOf(r, 'budget-name:Compras')
    expect(g.kind).toBe('budgetGroup')
    expect(g.budget).toEqual({ id: '', name: 'Compras', autoType: null, rollover: null })
    expect([g.plan, g.actual]).toEqual([300, 0])
    expect(g.values).toEqual([300, 300, 300, 300, 300])
    expect(g.children).toEqual([])
    expect(rowOf(r, 'Ropa').values[1]).toBe(90)
    expect(rowOf(r, 'Ropa').actual).toBe(149.3)
    expect(warn(r, 'unknownBudget')).toEqual([])
    expect(warn(r, 'budgetWithoutLimit')).toEqual([])
    // The plan goes to the account of the category named like the budget.
    expect(r.accountBalances.assignments.some((x) => x.kind === 'category' && x.key === 'Compras' && x.accountId === '5')).toBe(true)
  })

  for (const [name, mk] of Object.entries(regressionCases)) {
    it(`without budgets the output is exactly the 0.18.0 one (${name})`, () => {
      expect(V0180[name]).toBeDefined()
      expect(JSON.parse(JSON.stringify(computeProjection(mk())))).toEqual(V0180[name])
    })
  }

  it('a category outside any budget gives the same figure as before when other categories have budgets', () => {
    const r = run()
    const old = run({ budgets: undefined, rules: [] })
    expect(rowOf(r, 'Supermercado')).toEqual(rowOf(old, 'Supermercado'))
    expect(r.categoryStats).toEqual(old.categoryStats)
  })
})

// ─── Balance and totals ───────────────────────────────────────────────────────

describe('budget groups: balance by account', () => {
  it("the group's pending amount goes to the account of the principal category and accounts add up to the balance", () => {
    const r = run()
    const a = r.accountBalances.assignments.find((x) => x.kind === 'category' && x.key === 'Compras')!
    expect([a.accountId, a.source]).toEqual(['5', 'inferred'])
    const shopping = r.accountBalances.rows.find((x) => x.id === '5')!
    expect(shopping.endOfMonthPrimary[0]).toBe(round2(10000 - 168.75))
    expect(shopping.endOfMonthPrimary[1]).toBe(round2(10000 - 168.75 - 300))
    expect(r.accountBalances.check).toEqual(r.months.map(() => 0))
    r.months.forEach((_, i) => {
      expect(round2(r.accountBalances.rows.reduce((s, x) => s + x.endOfMonthPrimary[i]!, 0))).toBe(r.balance[i])
    })
  })

  it('without a principal, the member that spent most in the history', () => {
    const r = run({ rules: [{ id: '17', active: true, budgetName: 'Compras', categories: ['Ropa'] }], budgets: [compras({ name: 'Ocio' }), salidas()] })
    const g = rowOf(r, 'budget:1')
    expect(g.label).toBe('Ocio')
    expect(g.children!.map((c) => c.id)).toEqual(['Ropa', 'Compras'])
    expect(r.accountBalances.assignments.some((x) => x.kind === 'category' && x.key === 'Ropa' && x.accountId === '5')).toBe(true)
  })
})

// ─── Configuration ────────────────────────────────────────────────────────────

describe('budgetGroups configuration', () => {
  it('strict schema accepts it (optional); tolerant read keeps the valid entries', () => {
    const cfg = { ...config(), budgetGroups: { Compras: ['Ropa'] } }
    expect(CashflowConfigSchema.safeParse(cfg).success).toBe(true)
    expect(CashflowConfigSchema.safeParse({ ...cfg, budgetGroups: { Compras: 'Ropa' } }).success).toBe(false)
    expect(parseConfig({ ...cfg, budgetGroups: { Compras: ['Ropa', 3], Bad: 'x', Empty: [] } }).budgetGroups).toEqual({ Compras: ['Ropa'] })
    expect('budgetGroups' in parseConfig({ version: 1 })).toBe(false)
    expect('budgetGroups' in parseConfig({ version: 1, budgetGroups: 7 })).toBe(false)
  })
})

// ─── Loading ──────────────────────────────────────────────────────────────────

describe('loadProjectionData: budgets', () => {
  const BASE = 'https://firefly.example/'
  const LOAD_TODAY = '2026-12-01'
  function server(opts: { failBudgets?: boolean; failLimits?: boolean; failRules?: boolean } = {}) {
    return fakeFetch((c) => {
      if (c.path === '/currencies') return { status: 200, body: page([{ id: '1', attributes: { code: 'EUR', decimal_places: 2, primary: true } }]) }
      if (c.path === '/accounts') return { status: 200, body: page([]) }
      if (c.path === '/bills') return { status: 200, body: page([]) }
      if (c.path.startsWith('/preferences/')) return { status: 404 }
      if (c.path === '/transactions') {
        if (c.query['type'] !== 'withdrawal') return { status: 200, body: page([]) }
        return {
          status: 200,
          body: page([
            {
              id: '900',
              attributes: {
                transactions: [
                  { transaction_journal_id: '901', type: 'withdrawal', date: '2026-12-01T10:00:00+01:00', amount: '149.30', currency_code: 'EUR', category_name: 'Ropa', budget_id: '1', budget_name: 'Compras' },
                  { transaction_journal_id: '902', type: 'withdrawal', date: '2026-11-20T10:00:00+01:00', amount: '10', currency_code: 'EUR', category_name: 'Super', budget_id: null, budget_name: null },
                ],
              },
            },
          ]),
        }
      }
      if (c.path === '/budgets') {
        if (opts.failBudgets) return { status: 500 }
        return {
          status: 200,
          body: page([
            { id: '1', attributes: { name: 'Compras', active: true, auto_budget_type: 'rollover', auto_budget_amount: '300.00', auto_budget_period: 'monthly', currency_code: 'EUR' } },
            { id: '3', attributes: { name: 'Viejo', active: false, auto_budget_type: null, auto_budget_amount: null, auto_budget_period: null, currency_code: null } },
          ]),
        }
      }
      if (c.path === '/budgets/1/limits') {
        if (opts.failLimits) return { status: 500 }
        return { status: 200, body: page([{ id: '167', attributes: { start: '2026-12-01T00:00:00+01:00', end: '2026-12-31T23:59:59+01:00', amount: '318.05', currency_code: 'EUR' } }]) }
      }
      if (c.path === '/rules') {
        if (opts.failRules) return { status: 500 }
        return {
          status: 200,
          body: page([
            {
              id: '17',
              attributes: {
                active: true,
                triggers: [
                  { type: 'category_is', value: 'Compras', active: true, prohibited: false },
                  { type: 'category_is', value: 'Ropa', active: true, prohibited: false },
                  { type: 'category_is', value: 'Viejo', active: false, prohibited: false },
                  { type: 'category_is', value: 'Nunca', active: true, prohibited: true },
                ],
                actions: [{ type: 'set_budget', value: 'Compras', active: true }],
              },
            },
            { id: '28', attributes: { active: true, triggers: [{ type: 'category_is', value: 'X', active: true }], actions: [{ type: 'link_to_bill', value: 'Netflix', active: true }] } },
          ]),
        }
      }
      return undefined
    })
  }

  it('loads active budgets with their limits up to the end of the horizon, the rules and the budget of each split', async () => {
    const { fetch, calls } = server()
    const d = await loadProjectionData({ baseUrl: BASE, token: 't', fetch, today: LOAD_TODAY })
    expect(d.budgets).toEqual([
      {
        id: '1',
        name: 'Compras',
        active: true,
        autoType: 'rollover',
        autoAmount: 300,
        autoPeriod: 'monthly',
        currency: 'EUR',
        limits: [{ start: '2026-12-01', end: '2026-12-31', amount: 318.05, currency: 'EUR' }],
      },
    ])
    const lim = calls.find((c) => c.path === '/budgets/1/limits')!
    expect([lim.query['start'], lim.query['end']]).toEqual(['2026-12-01', '2027-12-31'])
    expect(calls.some((c) => c.path === '/budgets/3/limits')).toBe(false)
    expect(d.budgetRules).toEqual([{ id: '17', active: true, budgetName: 'Compras', categories: ['Compras', 'Ropa'] }])
    expect(d.budgetsUnavailable).toBeUndefined()
    const ropa = d.transactions.find((t) => t.journalId === '901')!
    expect([ropa.budgetId, ropa.budgetName]).toEqual(['1', 'Compras'])
    const sup = d.transactions.find((t) => t.journalId === '902')!
    expect('budgetId' in sup).toBe(false)

    const r = computeProjection({ today: d.today, data: d, config: d.config, items: [] })
    const g = r.variable.rows.find((x) => x.id === 'budget:1')!
    expect([g.plan, g.actual, g.values[0], g.values[1]]).toEqual([318.05, 149.3, 168.75, 300])
  })

  for (const fail of ['failBudgets', 'failLimits', 'failRules'] as const) {
    it(`a failure (${fail}) does not break the projection: no groups and budgetsUnavailable`, async () => {
      const { fetch } = server({ [fail]: true })
      const d = await loadProjectionData({ baseUrl: BASE, token: 't', fetch, today: LOAD_TODAY })
      expect(d.budgetsUnavailable).toBe(true)
      expect(d.budgets).toEqual([])
      const r = computeProjection({ today: d.today, data: d, config: d.config, items: [] })
      expect(r.variable.rows.some((x) => x.kind === 'budgetGroup')).toBe(false)
      expect(r.warnings.map((w) => w.code)).toContain('budgetsUnavailable')
    })
  }
})
