import { z } from 'zod'
import { isValidDate, isValidMonth, monthOf } from './dates.js'

// ─── Constants ────────────────────────────────────────────────────────────────

/** Firefly preference that stores the projection items document. */
export const ITEMS_PREFERENCE = 'costExplorer.projectionItems'
/** Firefly preference that stores the cash-flow configuration. */
export const CONFIG_PREFERENCE = 'costExplorer.cashflow'
/** Maximum serialized size of the items document (Firefly column is 64 KB). */
export const MAX_ITEMS_BYTES = 60_000
/** Page size used when paginating the Firefly API. */
export const PAGE_LIMIT = 500
/** Days of tolerance for `possiblyPaid` (window and date distance). */
export const POSSIBLY_PAID_DAYS = 5
/** Relative amount tolerance for `possiblyPaid`. */
export const POSSIBLY_PAID_TOLERANCE = 0.02
/** Remaining debt at or below this is considered paid off. */
/** A debt counts as paid off below this amount (primary currency): absorbs rounding between Firefly pc_* values and our own conversions. */
export const PAYOFF_EPSILON = 0.5
/** Row label used for transactions without category. */
export const UNCATEGORIZED = '(sin categoría)'
/** Destination/source account types treated as debt (never variable spending or income). */
export const DEBT_ACCOUNT_TYPES: readonly string[] = ['Loan', 'Debt', 'Mortgage']

export const DEFAULT_CONFIG = {
  version: 1 as const,
  horizonMonths: 12,
  historyMonths: 6,
  excludedCategories: ['Impuestos', 'Pago de Deudas', 'Autónomo', 'Transferencias'],
  subscriptionOnlyCategories: ['Casa', 'Internet y Telefonía', 'Suscripciones y Software', 'Seguros'],
  excludedAccountIds: [] as string[],
  holidays: [] as string[],
  debtLinks: [] as { liabilityId: string; billId: string }[],
  fxOverrides: {} as Record<string, number>,
  rangeMode: 'mid' as 'min' | 'mid' | 'max',
  incomeGraceDays: 5,
  accounts: {
    cards: [] as CardConfig[],
    nonSpendingAccountIds: [] as string[],
    categoryAccounts: {} as Record<string, string>,
    billAccounts: {} as Record<string, string>,
  } as AccountsConfig,
}

/** A fresh copy of the default `accounts` configuration. */
export function defaultAccountsConfig(): AccountsConfig {
  return { cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} }
}

/**
 * `accounts` options removed in 0.6.0: money between own accounts follows one automatic policy, so the
 * configuration only holds real-world facts. They are still accepted (strict and tolerant schemas) and ignored;
 * the engine emits one `deprecatedConfig` warning listing the ones present.
 */
export const DEPRECATED_ACCOUNT_KEYS = [
  'operatingAccountIds',
  'topUpSources',
  'topUpSourcesByAccount',
  'incomeBuffer',
  'surplusDay',
  'surplusMinBalance',
  'prefundAccountIds',
] as const
export type DeprecatedAccountKey = (typeof DEPRECATED_ACCOUNT_KEYS)[number]

/** Returns a fresh copy of the default configuration. */
export function defaultConfig(): CashflowConfig {
  return {
    ...DEFAULT_CONFIG,
    excludedCategories: [...DEFAULT_CONFIG.excludedCategories],
    subscriptionOnlyCategories: [...DEFAULT_CONFIG.subscriptionOnlyCategories],
    excludedAccountIds: [],
    holidays: [],
    debtLinks: [],
    fxOverrides: {},
    accounts: defaultAccountsConfig(),
  }
}

/** An empty items document (what `readItems` returns when the preference does not exist). */
export function emptyItemsDoc(): ItemsDoc {
  return { version: 1, rev: 0, updatedAt: '', items: [] }
}

// ─── Primitives ───────────────────────────────────────────────────────────────

export const DateSchema = z.string().refine(isValidDate, { message: 'Invalid date (expected YYYY-MM-DD)' })
export const MonthSchema = z.string().refine(isValidMonth, { message: 'Invalid month (expected YYYY-MM)' })
export const CurrencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 code (3 upper-case letters)')
export const ItemIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-_.]{0,79}$/, 'Invalid id: lower-case slug [a-z0-9][a-z0-9-_.]{0,79}')
export const RangeModeSchema = z.enum(['min', 'mid', 'max'])
export type RangeMode = z.infer<typeof RangeModeSchema>

const finite = z.number().finite()
const positive = finite.positive()

export const RangeSchema = z
  .object({ min: finite.nonnegative(), max: finite.nonnegative() })
  .refine((r) => r.min <= r.max, { message: 'range.min must be ≤ range.max' })
export type Range = z.infer<typeof RangeSchema>

const SCHEDULE_DESCRIPTION =
  "Amounts by month range inside this item's window: the entry covering the month wins; months no entry covers use `amount`. Entries must not overlap and must lie inside the item's window; an entry without `to` runs to the end of the window"

const scheduleEntryFields = {
  from: MonthSchema.describe('First month (YYYY-MM) of the stretch'),
  to: MonthSchema.optional().describe('Last month (YYYY-MM, inclusive). If omitted the stretch runs to the end of the item window'),
}

/** Schedule entry of an income: amount positive. */
export const IncomeScheduleEntrySchema = z.object({ ...scheduleEntryFields, amount: positive }).strict()
export type IncomeScheduleEntry = z.infer<typeof IncomeScheduleEntrySchema>

/** Schedule entry of a category override: amount nonnegative. */
export const CategoryOverrideScheduleEntrySchema = z.object({ ...scheduleEntryFields, amount: finite.nonnegative() }).strict()
export type CategoryOverrideScheduleEntry = z.infer<typeof CategoryOverrideScheduleEntrySchema>

/** Schedule entry of a bill adjustment: amount nonnegative (0 = no charge), optional range. */
export const BillAdjustmentScheduleEntrySchema = z.object({
  ...scheduleEntryFields,
  amount: finite.nonnegative(),
  range: RangeSchema.optional(),
}).strict()
export type BillAdjustmentScheduleEntry = z.infer<typeof BillAdjustmentScheduleEntrySchema>

/** Minimal shape shared by every schedule entry (what `scheduleEntryFor` needs). */
export interface ScheduleEntryLike {
  from: string
  to?: string | undefined
}

const commonFields = {
  id: ItemIdSchema,
  notes: z.string().optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional(),
}

// ─── Items ────────────────────────────────────────────────────────────────────

export const PaymentItemSchema = z.object({
  ...commonFields,
  kind: z.literal('payment'),
  status: z.enum(['estimated', 'fixed', 'partial', 'paid']),
  date: DateSchema,
  amount: positive,
  currency: CurrencyCodeSchema,
  description: z.string().min(1),
  category: z.string().min(1).optional(),
  sourceAccountId: z.string().min(1).optional(),
  range: RangeSchema.optional(),
  tax: z.object({ model: z.string(), period: z.string(), file: z.string().optional() }).optional(),
  series: z
    .object({ id: z.string().min(1), n: z.number().int().positive(), of: z.number().int().positive() })
    .refine((s) => s.n <= s.of, { message: 'series.n must be ≤ series.of' })
    .optional(),
  debtGroup: z.string().min(1).optional(),
  /** Liability this payment pays down (e.g. a balloon instalment); it reduces that liability's debt row instead of forming a group. */
  liabilityId: z.string().min(1).optional().describe("Firefly liability account this payment pays down; it reduces that liability's remaining debt"),
  paidJournals: z.array(z.string()).optional(),
  paidAmount: finite.optional(),
})
export type PaymentItem = z.infer<typeof PaymentItemSchema>

export const IncomeItemSchema = z.object({
  ...commonFields,
  kind: z.literal('income'),
  status: z.enum(['estimated', 'fixed', 'paid']),
  date: DateSchema,
  amount: positive,
  currency: CurrencyCodeSchema,
  description: z.string().min(1),
  category: z.string().min(1).optional(),
  destinationAccountId: z.string().min(1).optional(),
  repeat: z
    .object({
      every: z.enum(['month', 'quarter', 'year']),
      until: DateSchema.nullable().optional(),
      day: z
        .literal('lastBusinessDay')
        .optional()
        .describe('Place each occurrence on the last business day (Mon–Fri, not a configured holiday) of its month instead of the day of `date`'),
    })
    .optional(),
  schedule: z.array(IncomeScheduleEntrySchema).min(1).optional().describe(SCHEDULE_DESCRIPTION),
  paidJournals: z.array(z.string()).optional(),
})
export type IncomeItem = z.infer<typeof IncomeItemSchema>

/** Fixed part of a category override paid from another account (balance by account only). */
export const AccountSplitSchema = z
  .object({
    accountId: z.string().min(1),
    amount: positive,
    currency: CurrencyCodeSchema,
    from: MonthSchema.optional().describe('First month (YYYY-MM) of the split; default: the start of the override window'),
    to: MonthSchema.optional().describe('Last month (YYYY-MM, inclusive); default: the end of the override window'),
  })
  .strict()
export type AccountSplit = z.infer<typeof AccountSplitSchema>

export const CategoryOverrideItemSchema = z.object({
  ...commonFields,
  kind: z.literal('categoryOverride'),
  status: z.enum(['estimated', 'fixed']),
  category: z
    .string()
    .min(1)
    .optional()
    .describe('Category whose monthly amount this item replaces. Exactly one of `category` or `budget`. A category that belongs to a Firefly budget group is not projected on its own: an override on it is ignored (warning memberOverrideIgnored); override the group with `budget` instead'),
  budget: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Name of a Firefly budget (budget group of variable spending): replaces the group's plan from Firefly (budget limit or auto-budget amount) in the months it covers. Exactly one of `category` or `budget`; schedule, from/to, accountId and accountSplits work as with `category`",
    ),
  from: MonthSchema.describe('First month (YYYY-MM) the override applies to'),
  to: MonthSchema.optional().describe(
    'Last month (YYYY-MM, inclusive). If omitted the override applies ONLY to the month in `from`; for "from then on" set a far month such as 2030-12',
  ),
  amount: finite.nonnegative(),
  currency: CurrencyCodeSchema,
  schedule: z.array(CategoryOverrideScheduleEntrySchema).min(1).optional().describe(SCHEDULE_DESCRIPTION),
  accountId: z
    .string()
    .min(1)
    .optional()
    .describe('Account this category is paid from in the months this item covers (balance by account)'),
  accountSplits: z
    .array(AccountSplitSchema)
    .min(1)
    .optional()
    .describe("Fixed parts of this category paid from other accounts (balance by account only); the remainder goes to the category's normal account"),
  description: z.string().optional(),
})
export type CategoryOverrideItem = z.infer<typeof CategoryOverrideItemSchema>

const EXTENDS_BILL_DESCRIPTION =
  "Project occurrences inside this adjustment's window (from–until) with the bill's cadence and day even after the bill's end_date in Firefly; requires `until`"

export const BillAdjustmentItemSchema = z.object({
  ...commonFields,
  kind: z.literal('billAdjustment'),
  status: z.enum(['estimated', 'fixed']),
  billId: z.string().min(1),
  from: DateSchema,
  until: DateSchema.optional(),
  amount: finite.nonnegative(),
  currency: CurrencyCodeSchema.optional(),
  range: RangeSchema.optional(),
  extendsBill: z.boolean().optional().describe(EXTENDS_BILL_DESCRIPTION),
  provisional: z.boolean().optional(),
  schedule: z.array(BillAdjustmentScheduleEntrySchema).min(1).optional().describe(SCHEDULE_DESCRIPTION),
  accountId: z
    .string()
    .min(1)
    .optional()
    .describe('Account this bill is paid from in the months this item covers (balance by account)'),
  description: z.string().optional(),
})
export type BillAdjustmentItem = z.infer<typeof BillAdjustmentItemSchema>

/**
 * Pending installments of a credit-card purchase (or cash advance) that the bank deferred. The principal is already in
 * the card balance (purchases are recorded in full): the item only changes WHEN the card debt is paid, plus a one-off fee.
 */
export const CardInstallmentsItemSchema = z.object({
  ...commonFields,
  kind: z.literal('cardInstallments'),
  status: z.enum(['estimated', 'fixed']),
  cardAccountId: z.string().min(1).describe('Firefly asset account of the card'),
  description: z.string().min(1),
  firstMonth: MonthSchema.describe('Month (YYYY-MM) of the PAYMENT of the first pending installment'),
  count: z.number().int().positive().describe('Number of pending installments'),
  amount: positive.describe('Principal of each installment, in the card currency'),
  fee: finite.nonnegative().optional().describe("One-off fee in the card currency; wins over the card's installmentFees table"),
  feeAlreadyCharged: z.boolean().optional().describe('The fee is already in the card balance: no new fee (ignored when `fee` is given)'),
  operation: z.enum(['purchase', 'cash']).optional().describe("Which fee table applies (default 'purchase')"),
})
export type CardInstallmentsItem = z.infer<typeof CardInstallmentsItemSchema>

/**
 * Validates a schedule: `to` ≥ `from`, entry range, no overlap and containment in the item window
 * (`window.end` null = open-ended). `outsideHint` is appended to the out-of-window messages.
 */
function refineSchedule(
  schedule: (ScheduleEntryLike & { amount: number; range?: Range | undefined })[],
  window: { start: string; end: string | null },
  outsideHint: string,
  issue: (message: string, path: (string | number)[]) => void,
): void {
  schedule.forEach((e, i) => {
    if (e.to !== undefined && e.to < e.from) issue('schedule entry: to must be ≥ from', ['schedule', i, 'to'])
    if (e.range && (e.amount < e.range.min || e.amount > e.range.max)) {
      issue('amount must be within range (min ≤ amount ≤ max)', ['schedule', i, 'amount'])
    }
    if (e.from < window.start) {
      issue(`schedule entry starts before the item window (${window.start})${outsideHint}`, ['schedule', i, 'from'])
    }
    if (window.end !== null) {
      if (e.from > window.end) {
        issue(`schedule entry starts after the end of the item window (${window.end})${outsideHint}`, ['schedule', i, 'from'])
      } else if (e.to !== undefined && e.to > window.end) {
        issue(`schedule entry ends after the end of the item window (${window.end})${outsideHint}`, ['schedule', i, 'to'])
      }
    }
  })
  // An inverted entry is already reported; overlap messages on top of it would be misleading.
  if (schedule.some((e) => e.to !== undefined && e.to < e.from)) return
  const sorted = schedule.map((e, i) => ({ e, i })).sort((a, b) => a.e.from.localeCompare(b.e.from))
  for (let k = 1; k < sorted.length; k++) {
    const prev = sorted[k - 1]!.e
    const cur = sorted[k]!
    if (prev.to === undefined) {
      issue('schedule entries overlap: an entry without `to` must be the last one', ['schedule', cur.i, 'from'])
    } else if (cur.e.from <= prev.to) {
      issue(`schedule entries overlap (${prev.from}–${prev.to} and ${cur.e.from})`, ['schedule', cur.i, 'from'])
    }
  }
}

function refineItem(item: Item, ctx: z.RefinementCtx): void {
  const issue = (message: string, path: (string | number)[]) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, message, path })
  switch (item.kind) {
    case 'payment':
      if (item.range && (item.amount < item.range.min || item.amount > item.range.max)) {
        issue('amount must be within range (min ≤ amount ≤ max)', ['amount'])
      }
      if (item.status === 'partial') {
        if (item.paidAmount === undefined) issue('status "partial" requires paidAmount', ['paidAmount'])
        else if (!(item.paidAmount > 0 && item.paidAmount < item.amount)) {
          issue('paidAmount must satisfy 0 < paidAmount < amount', ['paidAmount'])
        }
      } else if (item.paidAmount !== undefined && (item.paidAmount < 0 || item.paidAmount > item.amount)) {
        issue('paidAmount must be between 0 and amount', ['paidAmount'])
      }
      break
    case 'income':
      if (item.status === 'paid' && item.repeat) {
        issue('status "paid" is only allowed for income without repeat', ['status'])
      }
      if (item.repeat?.until && item.repeat.until < item.date) {
        issue('repeat.until must be ≥ date', ['repeat', 'until'])
      }
      if (item.schedule) {
        if (!item.repeat) issue('schedule requires repeat', ['schedule'])
        else {
          const end = item.repeat.until ? monthOf(item.repeat.until) : null
          refineSchedule(item.schedule, { start: monthOf(item.date), end }, '', issue)
        }
      }
      break
    case 'categoryOverride':
      if ((item.category === undefined) === (item.budget === undefined)) {
        issue('exactly one of category or budget is required', [item.category === undefined ? 'category' : 'budget'])
      }
      if (item.to !== undefined && item.to < item.from) issue('to must be ≥ from', ['to'])
      if (item.schedule) {
        const hint = item.to === undefined ? ': the override has no `to` so it covers only its `from` month; set `to` (e.g. 2030-12)' : ''
        refineSchedule(item.schedule, { start: item.from, end: item.to ?? item.from }, hint, issue)
      }
      if (item.accountSplits) {
        const end = item.to ?? item.from
        item.accountSplits.forEach((sp, i) => {
          if (sp.to !== undefined && sp.from !== undefined && sp.to < sp.from) issue('split: to must be ≥ from', ['accountSplits', i, 'to'])
          if (sp.from !== undefined && sp.from < item.from) issue(`split starts before the override window (${item.from})`, ['accountSplits', i, 'from'])
          if (sp.from !== undefined && sp.from > end) issue(`split starts after the end of the override window (${end})`, ['accountSplits', i, 'from'])
          else if (sp.to !== undefined && sp.to > end) issue(`split ends after the end of the override window (${end})`, ['accountSplits', i, 'to'])
        })
        const range = (sp: AccountSplit): [string, string] => [sp.from ?? item.from, sp.to ?? end]
        item.accountSplits.forEach((a, i) => {
          for (let j = 0; j < i; j++) {
            const b = item.accountSplits![j]!
            if (a.accountId !== b.accountId) continue
            const [af, at] = range(a)
            const [bf, bt] = range(b)
            if (at >= af && bt >= bf && af <= bt && bf <= at) {
              issue(`duplicate split for account ${a.accountId} with overlapping months`, ['accountSplits', i, 'accountId'])
              break
            }
          }
        })
      }
      break
    case 'billAdjustment':
      if (item.until !== undefined && item.until < item.from) issue('until must be ≥ from', ['until'])
      if (item.extendsBill && item.until === undefined) issue('extendsBill requires until', ['until'])
      if (item.range && (item.amount < item.range.min || item.amount > item.range.max)) {
        issue('amount must be within range (min ≤ amount ≤ max)', ['amount'])
      }
      if (item.schedule) {
        const end = item.until ? monthOf(item.until) : null
        refineSchedule(item.schedule, { start: monthOf(item.from), end }, '', issue)
      }
      break
  }
}

export const ItemSchema = z
  .discriminatedUnion('kind', [
    PaymentItemSchema,
    IncomeItemSchema,
    CategoryOverrideItemSchema,
    BillAdjustmentItemSchema,
    CardInstallmentsItemSchema,
  ])
  .superRefine(refineItem)
export type Item = PaymentItem | IncomeItem | CategoryOverrideItem | BillAdjustmentItem | CardInstallmentsItem
export type ItemKind = Item['kind']

export const ItemsDocSchema = z
  .object({
    version: z.literal(1),
    rev: z.number().int().nonnegative(),
    // Firefly turns '' into null when storing a preference: accept both and normalise to ''.
    updatedAt: z.string().nullable().optional().transform((v) => v ?? ''),
    items: z.array(ItemSchema),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>()
    doc.items.forEach((item, i) => {
      if (seen.has(item.id)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate item id "${item.id}"`, path: ['items', i, 'id'] })
      }
      seen.add(item.id)
    })
  })
export type ItemsDoc = { version: 1; rev: number; updatedAt: string; items: Item[] }

// ─── Configuration ────────────────────────────────────────────────────────────

export const DebtLinkSchema = z.object({ liabilityId: z.string().min(1), billId: z.string().min(1) })
export type DebtLink = z.infer<typeof DebtLinkSchema>

const DayOfMonthSchema = z.number().int().min(1).max(31)

const InstallmentFeeEntrySchema = z.object({
  count: z.number().int().positive(),
  pct: finite.nonnegative(),
  minFee: finite.nonnegative().optional(),
})
const InstallmentFeeTableSchema = z.array(InstallmentFeeEntrySchema).optional()

/** Read path only: drops invalid fee entries one by one (and unknown keys) from a stored card before the strict parse. */
function sanitizeCardFees(x: unknown): unknown {
  if (x === null || typeof x !== 'object' || Array.isArray(x) || !('installmentFees' in x)) return x
  const { installmentFees, ...rest } = x as Record<string, unknown>
  if (installmentFees === null || typeof installmentFees !== 'object' || Array.isArray(installmentFees)) return rest
  const fees: Record<string, unknown> = {}
  for (const op of ['purchase', 'cash']) {
    const table = (installmentFees as Record<string, unknown>)[op]
    if (Array.isArray(table)) fees[op] = table.filter((e) => InstallmentFeeEntrySchema.safeParse(e).success)
  }
  return { ...rest, installmentFees: fees }
}

/** Credit card modelled by the per-account breakdown. */
export const CardConfigSchema = z
  .object({
    accountId: z.string().min(1).describe('Firefly asset account of the card (usually role ccAsset, negative balance = debt)'),
    cutDay: DayOfMonthSchema.describe('Day of the month the statement is cut (1–31, clamped to the length of the month)'),
    payDay: DayOfMonthSchema.describe(
      'Day of the month the statement is paid (1–31, clamped): the first such day strictly after the cut, so a payDay ≤ cutDay falls in the next month',
    ),
    fromAccountId: z.string().min(1).describe('Asset account the card payment is taken from'),
    rule: z
      .enum(['statement', 'fixed'])
      .describe('statement = pay the whole statement debt at the cut; fixed = pay min(fixedAmount, current debt) on the pay day'),
    fixedAmount: positive.optional().describe("Amount paid each month with rule 'fixed', in the card's currency (required for that rule)"),
    paymentOverrides: z
      .array(
        z
          .object({
            month: MonthSchema.describe('Month (YYYY-MM) in which the payment falls'),
            amount: finite.nonnegative().describe("Amount paid that month instead of the rule's, in the card's currency"),
          })
          .strict(),
      )
      .optional()
      .describe('Payments of specific months that replace the amount given by the rule'),
    installmentFees: z
      .object({ purchase: InstallmentFeeTableSchema, cash: InstallmentFeeTableSchema })
      .strict()
      .optional()
      .describe(
        "Fee of deferring into installments, by operation ('purchase' or 'cash') and exact number of installments: fee = max(minFee ?? 0, pct/100 × amount × count), in the card's currency. Invalid entries are dropped when the stored configuration is read",
      ),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.rule === 'fixed' && c.fixedAmount === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "rule 'fixed' requires fixedAmount", path: ['fixedAmount'] })
    }
    const seen = new Set<string>()
    c.paymentOverrides?.forEach((o, i) => {
      if (seen.has(o.month)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate payment override for ${o.month}`, path: ['paymentOverrides', i, 'month'] })
      }
      seen.add(o.month)
    })
  })
export type CardConfig = z.infer<typeof CardConfigSchema>

const deprecatedField = () => z.unknown().optional().describe('Deprecated, ignored since 0.6.0')

/** Per-account breakdown settings (balance by account and cards): only real-world facts. */
export const AccountsConfigSchema = z
  .object({
    incomeAccountId: z
      .string()
      .min(1)
      .optional()
      .describe('Asset account that receives the salary (income by default); its main income of each month marks the allocation days'),
    fundAccountId: z
      .string()
      .min(1)
      .optional()
      .describe("Asset account (not a card, different from incomeAccountId) where the money not needed by the other accounts is kept (savings / fund); it also backs any shortfall"),
    surplusAccountId: z
      .string()
      .min(1)
      .optional()
      .describe('Legacy alias of fundAccountId (used only when fundAccountId is absent)'),
    fundedVia: z
      .record(z.string().min(1))
      .optional()
      .describe('Destination account id → source account id (the fund account or the income account): the destination is always funded from that source only (allocation and cover), never from the income account by default'),
    defaultAccountId: z
      .string()
      .min(1)
      .optional()
      .describe('Account used for flows whose account cannot be inferred (bills, variable spending, payments, income)'),
    cards: z.array(CardConfigSchema).describe('Credit cards: statement cut day, pay day, paying account and rule'),
    nonSpendingAccountIds: z
      .array(z.string().min(1))
      .optional()
      .describe('Asset accounts the spending inference never picks (e.g. a savings or income-only account)'),
    categoryAccounts: z
      .record(z.string().min(1))
      .optional()
      .describe('Variable-spending category name → account it is paid from (overrides the inference)'),
    billAccounts: z
      .record(z.string().min(1))
      .optional()
      .describe('Bill id → account it is paid from (overrides the inference)'),
    operatingAccountIds: deprecatedField(),
    topUpSources: deprecatedField(),
    topUpSourcesByAccount: deprecatedField(),
    incomeBuffer: deprecatedField(),
    surplusDay: deprecatedField(),
    surplusMinBalance: deprecatedField(),
    prefundAccountIds: deprecatedField(),
  })
  .strict()
export type AccountsConfig = z.infer<typeof AccountsConfigSchema>

/** Keeps only the entries of a stored map whose value is a non-empty string (one bad entry does not drop the map). */
function validEntries(m: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(m)) if (k && typeof v === 'string' && v.length > 0) out[k] = v
  return out
}

const BUDGET_GROUPS_DESCRIPTION =
  'Manual fallback of the budget groups of variable spending: { "<Firefly budget name>": ["<category>", …] }. Only used for categories ' +
  'whose budget cannot be deduced from Firefly (majority of their transactions with a budget, then active rules with set_budget and category_is)'

/** Keeps the valid entries of a stored `budgetGroups` (one bad entry does not drop the map); empty → undefined. */
function validBudgetGroups(m: Record<string, unknown> | undefined): Record<string, string[]> | undefined {
  if (!m) return undefined
  const out: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(m)) {
    if (!k || !Array.isArray(v)) continue
    const cats = v.filter((x): x is string => typeof x === 'string' && x.length > 0)
    if (cats.length > 0) out[k] = cats
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** Strict configuration schema (used when writing). */
export const CashflowConfigSchema = z.object({
  version: z.literal(1),
  horizonMonths: z.number().int().min(1).max(60),
  historyMonths: z.number().int().min(1).max(24),
  excludedCategories: z.array(z.string()),
  subscriptionOnlyCategories: z.array(z.string()),
  excludedAccountIds: z.array(z.string()),
  holidays: z.array(DateSchema).default(() => []).describe('Non-business days for lastBusinessDay (e.g. bank holidays)'),
  debtLinks: z.array(DebtLinkSchema),
  fxOverrides: z.record(CurrencyCodeSchema, positive),
  rangeMode: RangeModeSchema,
  incomeGraceDays: z
    .number()
    .int()
    .min(0)
    .max(31)
    .default(5)
    .describe(
      'Calendar days an overdue, not received occurrence of a repeating income still counts as pending (0 = no grace)',
    ),
  accounts: AccountsConfigSchema.default(() => defaultAccountsConfig()),
  budgetGroups: z
    .record(z.string().min(1), z.array(z.string().min(1)))
    .optional()
    .describe(BUDGET_GROUPS_DESCRIPTION),
})
export type CashflowConfig = z.infer<typeof CashflowConfigSchema>

/**
 * Tolerant `accounts` schema: each field falls back on its own and invalid
 * cards are dropped one by one; a missing or broken section gives the default.
 */
const AccountsConfigReadSchema = z
  .object({
    incomeAccountId: z.string().min(1).optional().catch(undefined),
    fundAccountId: z.string().min(1).optional().catch(undefined),
    surplusAccountId: z.string().min(1).optional().catch(undefined),
    defaultAccountId: z.string().min(1).optional().catch(undefined),
    nonSpendingAccountIds: z.array(z.unknown()).catch(() => []).transform((xs) => xs.filter((x): x is string => typeof x === 'string' && x.length > 0)),
    categoryAccounts: z.record(z.unknown()).catch(() => ({})).transform(validEntries),
    billAccounts: z.record(z.unknown()).catch(() => ({})).transform(validEntries),
    fundedVia: z.record(z.unknown()).optional().catch(undefined).transform((m) => (m ? validEntries(m) : undefined)),
    // Deprecated (ignored since 0.6.0): kept as stored so the engine can say which ones to remove.
    operatingAccountIds: z.unknown().optional(),
    topUpSources: z.unknown().optional(),
    topUpSourcesByAccount: z.unknown().optional(),
    incomeBuffer: z.unknown().optional(),
    surplusDay: z.unknown().optional(),
    surplusMinBalance: z.unknown().optional(),
    prefundAccountIds: z.unknown().optional(),
    cards: z
      .array(z.unknown())
      .catch(() => [])
      .transform((xs) =>
        xs.flatMap((x) => {
          const r = CardConfigSchema.safeParse(sanitizeCardFees(x))
          return r.success ? [r.data] : []
        }),
      ),
  })
  .transform((a): AccountsConfig => {
    const out: AccountsConfig = {
      cards: a.cards,
      nonSpendingAccountIds: a.nonSpendingAccountIds,
      categoryAccounts: a.categoryAccounts,
      billAccounts: a.billAccounts,
    }
    if (a.incomeAccountId !== undefined) out.incomeAccountId = a.incomeAccountId
    if (a.fundAccountId !== undefined) out.fundAccountId = a.fundAccountId
    if (a.surplusAccountId !== undefined) out.surplusAccountId = a.surplusAccountId
    if (a.defaultAccountId !== undefined) out.defaultAccountId = a.defaultAccountId
    if (a.fundedVia !== undefined && Object.keys(a.fundedVia).length > 0) out.fundedVia = a.fundedVia
    for (const k of DEPRECATED_ACCOUNT_KEYS) if (a[k] !== undefined) out[k] = a[k]
    return out
  })
  .catch(() => defaultAccountsConfig())

/**
 * Tolerant configuration schema (used when reading): missing or invalid
 * fields fall back to their default value.
 */
export const CashflowConfigReadSchema = z
  .object({
    version: z.literal(1).catch(1),
    horizonMonths: CashflowConfigSchema.shape.horizonMonths.catch(DEFAULT_CONFIG.horizonMonths),
    historyMonths: CashflowConfigSchema.shape.historyMonths.catch(DEFAULT_CONFIG.historyMonths),
    excludedCategories: CashflowConfigSchema.shape.excludedCategories.catch(() => [...DEFAULT_CONFIG.excludedCategories]),
    subscriptionOnlyCategories: CashflowConfigSchema.shape.subscriptionOnlyCategories.catch(() => [
      ...DEFAULT_CONFIG.subscriptionOnlyCategories,
    ]),
    excludedAccountIds: CashflowConfigSchema.shape.excludedAccountIds.catch(() => []),
    // Invalid entries are dropped one by one; a non-array gives [].
    holidays: z
      .array(z.unknown())
      .catch(() => [])
      .transform((xs) => xs.filter((x): x is string => typeof x === 'string' && isValidDate(x))),
    debtLinks: CashflowConfigSchema.shape.debtLinks.catch(() => []),
    fxOverrides: CashflowConfigSchema.shape.fxOverrides.catch(() => ({})),
    rangeMode: RangeModeSchema.catch(DEFAULT_CONFIG.rangeMode),
    incomeGraceDays: z.number().int().min(0).max(31).catch(DEFAULT_CONFIG.incomeGraceDays),
    accounts: AccountsConfigReadSchema,
    budgetGroups: z.record(z.unknown()).optional().catch(undefined).transform(validBudgetGroups),
  })
  .transform((c): CashflowConfig => {
    const { budgetGroups, ...rest } = c
    return budgetGroups ? { ...rest, budgetGroups } : rest
  })
  .catch(() => defaultConfig())

/** Parses a stored configuration tolerantly (never throws). */
export function parseConfig(raw: unknown): CashflowConfig {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return defaultConfig()
  return CashflowConfigReadSchema.parse(raw)
}

// ─── Loaded data (inputs of computeProjection) ────────────────────────────────

export interface CurrencyInfo {
  code: string
  decimalPlaces: number
}

export interface AccountInput {
  id: string
  name: string
  type: 'asset' | 'liabilities'
  role: string | null
  active: boolean
  currentBalance: number
  currency: string
  pcCurrentBalance: number | null
  liabilityType: string | null
}

export type BillRepeatFreq = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'half-year' | 'yearly'

export interface BillInput {
  id: string
  name: string
  active: boolean
  currency: string
  amountMin: number
  amountMax: number
  pcAmountMin: number | null
  pcAmountMax: number | null
  startDate: string
  repeatFreq: BillRepeatFreq | string
  skip: number
  endDate: string | null
  extensionDate: string | null
  paidDatesThisMonth: string[]
}

export interface HistoryTransaction {
  journalId: string
  groupId: string
  type: 'withdrawal' | 'deposit'
  date: string
  amount: number
  currency: string
  pcAmount: number | null
  category: string | null
  billId: string | null
  sourceId: string | null
  sourceType: string | null
  destinationId: string | null
  destinationType: string | null
  description: string
  /** Firefly budget of the split (only present when it has one). */
  budgetId?: string | null
  budgetName?: string | null
}

/** A Firefly budget limit (`/budgets/{id}/limits`). Dates `YYYY-MM-DD`. */
export interface BudgetLimitInput {
  start: string
  end: string
  amount: number
  currency: string
}

export type BudgetAutoType = 'reset' | 'rollover' | 'adjusted'

/** An active Firefly budget with its limits from the start of the current month to the end of the horizon. */
export interface BudgetInput {
  id: string
  name: string
  active: boolean
  autoType: BudgetAutoType | null
  autoAmount: number | null
  /** `monthly`, `weekly`, `quarterly`, … (only `monthly` is supported). */
  autoPeriod: string | null
  /** Currency of the auto-budget amount (the primary one when the budget has none). */
  currency: string
  limits: BudgetLimitInput[]
}

/** A Firefly rule reduced to what the budget groups need: `category_is` triggers and the budget of its `set_budget` action. */
export interface BudgetRuleInput {
  id: string
  active: boolean
  /** Name of the budget set by the rule's active `set_budget` action. */
  budgetName: string
  /** Values of the rule's active, non-prohibited `category_is` triggers. */
  categories: string[]
}

/** A transfer of the current month (from the first day of the month up to today). */
export interface CurrentMonthTransfer {
  journalId: string
  groupId: string
  date: string
  amount: number
  currency: string
  pcAmount: number | null
  sourceId: string | null
  destinationId: string | null
  description: string
}

export interface RateUsed {
  /** Multiply an amount in this currency by `factor` to get the primary currency. */
  factor: number
  /** Date of the Firefly rate (`YYYY-MM-DD`), or null for overrides. */
  date: string | null
  source: 'firefly' | 'override'
}

export interface ProjectionData {
  today: string
  currency: CurrencyInfo
  accounts: AccountInput[]
  bills: BillInput[]
  transactions: HistoryTransaction[]
  /** Transfers dated from the first day of the current month up to today (default `[]`). Used for the actual card payments of the month. */
  currentMonthTransfers?: CurrentMonthTransfer[]
  ratesUsed: Record<string, RateUsed>
  /** Non-primary currencies that appeared in the data but have no factor. */
  missingRates: string[]
  itemsDoc: ItemsDoc
  config: CashflowConfig
  /** Range of history requested from Firefly. */
  historyRange: { from: string; to: string }
  /** Firefly budgets (default none: no budget groups). */
  budgets?: BudgetInput[]
  /** Firefly rules with a `set_budget` action and `category_is` triggers (budget membership of categories without budgeted transactions). */
  budgetRules?: BudgetRuleInput[]
  /** The budgets, their limits or the rules could not be loaded: no budget groups and warning `budgetsUnavailable`. */
  budgetsUnavailable?: boolean
}

// ─── Result ───────────────────────────────────────────────────────────────────

export type WarningCode =
  | 'overdue'
  | 'overdueIncome'
  | 'possiblyPaid'
  | 'negativeBalance'
  | 'negativeBalanceAtMax'
  | 'noIncome'
  | 'noHistory'
  | 'missingRate'
  | 'unknownBill'
  | 'unknownAccount'
  | 'invalidBill'
  | 'staleRate'
  | 'overdueBill'
  /** @deprecated Not emitted since 0.6.0 (kept so consumers compile). */
  | 'topUpNeeded'
  /** @deprecated Not emitted since 0.6.0: see `insufficientFunds`. */
  | 'overdraft'
  | 'cardDebtGrowing'
  | 'invalidAccountsConfig'
  | 'shortBeforeIncome'
  /** The CASH (non-card accounts, card debt not counted) goes below 0 before the month's main income (one per run of consecutive months). */
  | 'shortCashBeforeIncome'
  /** Some account is still below 0 after every automatic transfer: not enough money overall (one per run of days). */
  | 'insufficientFunds'
  /** The stored `accounts` configuration has options removed in 0.6.0 (listed in the message). */
  | 'deprecatedConfig'
  /** The fixed `accountSplits` of a category override add up to more than the category's projected amount (one per item). */
  | 'splitsExceedCategory'
  /** A `cardInstallments` item has no explicit fee and the card's `installmentFees` has no entry for its operation and count (one per item): no fee is charged. */
  | 'missingInstallmentFee'
  /** At a statement cut, the pending principal of the card's installment plans is greater than the card debt (one per card): the payment is capped at the debt. */
  | 'installmentsExceedDebt'
  /** A repeating income occurrence is overdue and not received (no linked deposit) but still within `incomeGraceDays`: it keeps counting as pending today. */
  | 'expectedIncomeNotReceived'
  /** A reminder points (`itemId`) to an item that is not among the resolved items or is not a payment: it is not shown. */
  | 'reminderItemMissing'
  /** A budget group has neither a budget limit nor a monthly auto-budget in `month` (first such month): its plan is 0. */
  | 'budgetWithoutLimit'
  /** A budget's auto-budget period is not monthly: treated as having no auto-budget. */
  | 'budgetPeriodUnsupported'
  /** Variable spending of the current month in a member category (`category`) without any budget: counted in the group (`budget`); `count` = transactions. */
  | 'memberWithoutBudget'
  /** Variable spending of the current month in a member category (`category`) with another budget: counted in that budget (`budget`); `count` = transactions. */
  | 'memberOtherBudget'
  /** A `categoryOverride` on a category that belongs to a budget group (`itemId`, `category`, `budget`): ignored, override the group with `budget`. */
  | 'memberOverrideIgnored'
  /** Firefly budgets, budget limits or rules could not be loaded: no budget groups (each `budget` override is a row of its own, plan only; members projected by category). */
  | 'budgetsUnavailable'
  /** A category has variable transactions with a budget in the history, but not a strict majority of all of them with at least 2 (`count` with `budget` of `total`): membership left to the rules and the configuration. */
  | 'memberAmbiguous'
  /** A category with a positive average belongs to a group only by the votes of its transactions (no rule set_budget nor budgetGroups entry backs it). */
  | 'memberByVotesOnly'
  /** Variable spending of the current month of `category` carries a budget that is not active (inactive or deleted; `budget` = its name): counted in the category's group, or loose; `count` = transactions. */
  | 'inactiveBudget'
  /** A `categoryOverride` with `budget` names a budget that is not an active Firefly budget (`itemId`, `budget`): ignored. */
  | 'unknownBudget'

/** @deprecated Cause of the old `overdraft` warnings; not emitted since 0.6.0. */
export type WarningCause = 'insufficientFunds' | 'notOperating' | 'noIncomeAccount'

export interface Warning {
  code: WarningCode
  /** @deprecated Not emitted since 0.6.0. */
  cause?: WarningCause
  month?: string
  itemId?: string
  /** possiblyPaid: candidate journal. */
  journalId?: string
  /** missingRate / staleRate: affected currency. */
  currency?: string
  /**
   * negativeBalance / negativeBalanceAtMax: balance at the end of `month`.
   * cardDebtGrowing: debt after the payment; shortBeforeIncome: worst minimum of the run of months;
   * insufficientFunds: worst total shortfall of the run, negative (all in the primary currency).
   */
  amount?: number
  /** cardDebtGrowing / invalidAccountsConfig: account concerned; insufficientFunds: the most short account on the first day. */
  accountId?: string
  /** Budget warnings: category concerned. */
  category?: string
  /** Budget warnings: name of the budget concerned. */
  budget?: string
  /** memberWithoutBudget / memberOtherBudget / inactiveBudget / memberAmbiguous: number of transactions (with the budget). */
  count?: number
  /** memberAmbiguous: variable transactions of the category in the history. */
  total?: number
  /** cardDebtGrowing: payment date; shortBeforeIncome: day of the worst minimum (absent when it is a month's opening balance); insufficientFunds: first day of the run; expectedIncomeNotReceived: date of the occurrence. */
  date?: string
  message: string
}

export interface Cell {
  manual?: boolean
  estimated?: boolean
  range?: { min: number; max: number }
  itemIds?: string[]
  dates?: string[]
  /** `from` (YYYY-MM) of each schedule entry applied in this cell, so consumers can see which stretch applied. */
  scheduleFrom?: string[]
}

export interface Row {
  id: string
  label: string
  values: number[]
  cells: (Cell | null)[]
  /** Original currency of the row, when all its sources share one. */
  currency?: string
  /** Current month as planned (whole month, primary currency). Set on every row of income, variable, bills and payments. */
  plan?: number
  /** What really happened in Firefly in the current month up to today (primary currency). */
  actual?: number
  /** Only on `other-outflows` and `other-income`: the transactions behind `actual`, grouped by category (sum of `actual` = row `actual`). */
  breakdown?: RowBreakdownCategory[]
  /** `'budgetGroup'`: variable spending of a Firefly budget (its member categories are in `children`). Absent on every other row. */
  kind?: 'budgetGroup'
  /**
   * Budget of a `budgetGroup` row (`id` is '' for the plan-only row of a `budget` override while the budgets could not be loaded;
   * that row's id is `budget-name:<name>`). `autoType`: Firefly auto-budget type (null without auto-budget). `rollover`: only in a
   * rollover budget with a limit this month, `limit − auto_budget_amount` (primary currency; informative, already in the plan).
   */
  budget?: { id: string; name: string; autoType: BudgetAutoType | null; rollover: number | null }
  /**
   * `budgetGroup` rows: one row per member category (and per other category whose spending carried this budget), with its
   * `actual` of the current month. They add nothing to `values`, `plan`, the section totals or the balance (all already in the group row).
   */
  children?: Row[]
}

export interface RowBreakdownTransaction {
  journalId: string
  groupId: string
  date: string
  description: string
  /** Source account for outflows, destination account for income. */
  accountId: string | null
  accountName: string | null
  amount: number
  currency: string
  /** Amount in the primary currency. */
  amountPrimary: number
}

export interface RowBreakdownCategory {
  category: string
  /** Sum of `amountPrimary` of the category (primary currency). */
  actual: number
  transactions: RowBreakdownTransaction[]
}

export interface Section {
  total: number[]
  rows: Row[]
  /** Sum of the rows' `plan`. */
  planTotal: number
  /** Sum of the rows' `actual`. */
  actualTotal: number
}

/** Plan vs actual totals of the current month (outflow = variable + bills + payments; net = income − outflow). */
export interface CurrentMonthTotals {
  income: number
  outflow: number
  net: number
}

export interface CurrentMonth {
  /** `YYYY-MM`. */
  month: string
  plan: CurrentMonthTotals
  actual: CurrentMonthTotals
}

export interface CategoryStat {
  category: string
  mode: 'average' | 'subscriptionOnly' | 'excluded'
  mean: number
  median: number
  monthsWithData: number
}

export interface Debt {
  id: string
  label: string
  kind: 'liability' | 'installments'
  startRemaining: number
  remaining: number[]
  payoffMonth: string | null
  projectedEndDate?: string
  /** Row `cardInstallments:<id>` only: principal (primary currency) of the installments already paid earlier this month (pay date before today). Not part of `startRemaining`. */
  paidThisMonth?: number
}

export interface AccountNeed {
  accountId: string
  accountName: string
  month: string
  amount: number
  earliestDate: string
}

/** Balance of one asset account (or of the unassigned bucket) along the horizon. */
export interface AccountBalanceRow {
  /** Firefly account id, or `unassigned` for flows whose account is unknown. */
  id: string
  name: string
  /** Original currency of the account (the primary currency for `unassigned`). */
  currency: string
  kind: 'asset' | 'card' | 'unassigned'
  /** Current balance in the account currency (= startPrimary / factor). */
  start: number
  /** Current balance in the primary currency (same formula as `startingBalance`). */
  startPrimary: number
  /** Balance at the end of each month of `months`, in the account currency. */
  endOfMonth: number[]
  /** Balance at the end of each month of `months`, in the primary currency. */
  endOfMonthPrimary: number[]
  /**
   * Balance of this account at the moment the TOTAL reached `minBeforeIncome.value` of each month, in the account
   * currency (the opening balance when that is the minimum, the end-of-day balance of `minBeforeIncome.date` otherwise).
   */
  minBeforeIncome: number[]
  /** Same as `minBeforeIncome`, in the primary currency. Over all rows it adds up to `minBeforeIncome.value`. */
  minBeforeIncomePrimary: number[]
  /** Lowest end-of-day balance in the horizon (primary currency), never above `startPrimary`. */
  minPrimary: number
  /** Day of `minPrimary`, or null when the balance never drops below the starting one. */
  minDate: string | null
  /** Card detail, only on rows of kind `card`; every array is aligned with `months`. */
  card?: CardDetail
}

/** Card payments and deferred installments by month (card currency and primary currency, rounded to cents). */
export interface CardDetail {
  /** Card payments made in the month (actual amount transferred, after the cap at the debt and `paymentOverrides`), by pay date. */
  payment: number[]
  paymentPrimary: number[]
  /**
   * Part of `payment` already transferred this month (transfers to the card from the first day of the month up to today).
   * Only the current month (index 0) can be non-zero; the rest of `payment[0]` is the projected payment still to come.
   */
  paymentActual: number[]
  paymentActualPrimary: number[]
  /** Part of those payments that is installment principal billed plus installment fees billed that month (never above the payment; 0 with the `fixed` rule). */
  installments: number[]
  installmentsPrimary: number[]
  /** Deferred principal still pending at the end of the month (same as `remaining` of the debts row `cardInstallments:<id>`; 0 without plans). */
  installmentsRemaining: number[]
  installmentsRemainingPrimary: number[]
  /** The card has some pending installment plan in the horizon. */
  hasInstallments: boolean
}

/** Internal transfer projected by the breakdown (does not change the total balance). */
export interface ProjectedTransfer {
  date: string
  fromId: string
  toId: string
  amountPrimary: number
  /**
   * cardPayment: one per payment. allocation (income/fund → spending account, on allocation days), fund (income
   * account's residual → fund) and cover (safety net at the end of a day): aggregated per (reason, from, to, month),
   * dated at the first one. `autoTopUp` and `surplus` are deprecated (not emitted since 0.6.0).
   */
  reason: 'cardPayment' | 'allocation' | 'fund' | 'cover' | 'autoTopUp' | 'surplus'
}

/** Account a bill or a variable category is paid from, and how it was chosen. */
export interface AccountAssignment {
  kind: 'bill' | 'category'
  /** Bill id or category name. */
  key: string
  /** Bill name or category name. */
  label: string
  accountId: string
  accountName: string
  source: 'item' | 'config' | 'inferred' | 'default' | 'unassigned' | 'split'
}

/** Projected balance broken down by asset account. */
export interface AccountBalances {
  rows: AccountBalanceRow[]
  transfers: ProjectedTransfer[]
  /**
   * One entry per bill and per category with projected flows. If an item (billAdjustment / categoryOverride
   * `accountId`) changes the account in some months, the item-based entry (`source: 'item'`) is listed in addition
   * to the base one, but only for the accounts actually used by those flows. Sorted by kind, then label.
   */
  assignments: AccountAssignment[]
  /** Per month: sum of the rows' `endOfMonthPrimary` minus `balance` (0 when consistent). */
  check: number[]
  /** Per month: sum of the rows' `minBeforeIncomePrimary` minus `minBeforeIncome.value` (0 when consistent). */
  checkMinBeforeIncome: number[]
}

/**
 * Lowest TOTAL balance (all accounts, primary currency) of each month before its main income
 * (the largest single income flow of the month; earliest on ties). Without income that month,
 * the minimum over the whole month and `incomeDate` is null. Candidates: the opening balance of
 * the month (for the current month, today's starting position) and every end-of-day total of the
 * days before `incomeDate` (the current month only from today).
 */
export interface MinBeforeIncome {
  value: number[]
  /** Day of the minimum; null when it is the opening balance. */
  date: (string | null)[]
  incomeDate: (string | null)[]
}

/**
 * Lowest CASH of each month before its main income: the sum of the non-card rows ('asset' and
 * 'unassigned'; card debt not counted), over exactly the same window as `MinBeforeIncome`.
 * It has its own minimum, not necessarily on the date of the total's minimum.
 */
export interface CashBeforeIncome {
  value: number[]
  /** Day of the minimum; null when it is the opening balance. */
  date: (string | null)[]
}

/** Key dates derived from the projection (see `computeMilestones`). */
export interface Milestones {
  /** Same order as `ProjectionResult.debts`; `beyondHorizon` = no payoff month or one after the last month. */
  debts: { id: string; label: string; payoffMonth: string | null; beyondHorizon: boolean; projectedEndDate?: string }[]
  /** First month from which cash before income is >= 0 in every later month; null if the last month is negative. */
  cashPositiveFrom: string | null
  /** Same with the total balance before income. */
  totalPositiveFrom: string | null
  worstCash: { value: number; month: string }
  /** Average net of the months after the last debt payoff; null if any debt is beyond the horizon or no months qualify. */
  savings: { monthlyAverage: number; months: number; fromMonth: string } | null
}

export interface ProjectionResult {
  months: string[]
  currency: CurrencyInfo
  income: Section
  variable: Section
  bills: Section
  payments: Section
  outflow: number[]
  net: number[]
  balance: number[]
  startingBalance: number
  debts: Debt[]
  accountNeeds: AccountNeed[]
  incomeReference: number | null
  categoryStats: CategoryStat[]
  /** Current month: plan (whole month) and actual (up to today); index 0 of `values` is what is still pending. */
  currentMonth: CurrentMonth
  /** Projected balance by asset account at each month end, card payments and automatic transfers between own accounts. */
  accountBalances: AccountBalances
  /** Per month (aligned with `months`): lowest total balance before the month's main income. */
  minBeforeIncome: MinBeforeIncome
  /** Per month (aligned with `months`): lowest cash (non-card accounts) before the month's main income. */
  cashBeforeIncome: CashBeforeIncome
  milestones: Milestones
  /** Non-empty notes of the annotation scopes (most general first). Empty without `annotations`. */
  notes: ScopeNote[]
  /** Reminders visible today, by `dueDate` and then scope order. Empty without `annotations`. */
  reminders: ActiveReminder[]
  warnings: Warning[]
  meta: {
    today: string
    horizonMonths: number
    historyMonths: number
    historyMonthsUsed: number
    historyRange: { from: string; to: string }
    rangeMode: RangeMode
    ratesUsed: Record<string, RateUsed>
    scenario: boolean
  }
}

// ─── Annotations (notes and reminders) ────────────────────────────────────────

export const MAX_NOTE_LENGTH = 4000
export const DEFAULT_REMINDER_LEAD_DAYS = 7

/** A reminder of a scope (Base or a scenario). Exactly one of `date`, `itemId` or `seriesId`. */
export const ReminderSchema = z
  .object({
    id: ItemIdSchema,
    text: z.string().min(1).max(500),
    /** Days before the due date from which the reminder is shown. */
    leadDays: z.number().int().min(0).max(90).default(DEFAULT_REMINDER_LEAD_DAYS),
    /** `YYYY-MM-DD` (due that day) or `YYYY-MM` (due the last day of the month, shown from the first day − leadDays). */
    date: z
      .string()
      .refine((v) => isValidDate(v) || isValidMonth(v), { message: 'Invalid date (expected YYYY-MM-DD or YYYY-MM)' })
      .optional(),
    /** Payment item: due on its `date`, shown until it is paid. */
    itemId: z.string().min(1).optional(),
    /** Payment series: one reminder per unpaid occurrence. */
    seriesId: z.string().min(1).optional(),
    dismissed: z.boolean().optional(),
    /** Series reminders: occurrences (item ids) dismissed one by one. */
    dismissedItemIds: z.array(z.string()).optional(),
  })
  .refine((r) => [r.date, r.itemId, r.seriesId].filter((v) => v !== undefined).length === 1, {
    message: 'Exactly one of date, itemId or seriesId is required',
  })
export type Reminder = z.infer<typeof ReminderSchema>

/** Notes and reminders of one scope, as passed to `computeProjection` (see `resolveAnnotationsChain`). */
export interface AnnotationScope {
  /** `'base'` or a scenario id. */
  scopeId: string
  /** `'Base'` or the scenario name. */
  scopeName: string
  note: string
  reminders: Reminder[]
}

export interface ScopeNote {
  scopeId: string
  scopeName: string
  text: string
}

export interface ActiveReminder {
  scopeId: string
  scopeName: string
  reminderId: string
  text: string
  dueDate: string
  /** `dueDate − today` in days; negative when overdue. */
  daysLeft: number
  /** Only item and series reminders can be overdue (date reminders close after their date). */
  overdue: boolean
  itemId?: string
  itemDescription?: string
  /** Item amount in the primary currency (absent when there is no rate). */
  amount?: number
}
