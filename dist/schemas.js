import { z } from 'zod';
import { isValidDate, isValidMonth, monthOf } from './dates.js';
// ─── Constants ────────────────────────────────────────────────────────────────
/** Firefly preference that stores the projection items document. */
export const ITEMS_PREFERENCE = 'costExplorer.projectionItems';
/** Firefly preference that stores the cash-flow configuration. */
export const CONFIG_PREFERENCE = 'costExplorer.cashflow';
/** Maximum serialized size of the items document (Firefly column is 64 KB). */
export const MAX_ITEMS_BYTES = 60_000;
/** Page size used when paginating the Firefly API. */
export const PAGE_LIMIT = 500;
/** Days of tolerance for `possiblyPaid` (window and date distance). */
export const POSSIBLY_PAID_DAYS = 5;
/** Relative amount tolerance for `possiblyPaid`. */
export const POSSIBLY_PAID_TOLERANCE = 0.02;
/** Remaining debt at or below this is considered paid off. */
/** A debt counts as paid off below this amount (primary currency): absorbs rounding between Firefly pc_* values and our own conversions. */
export const PAYOFF_EPSILON = 0.5;
/** Row label used for transactions without category. */
export const UNCATEGORIZED = '(sin categoría)';
/** Destination/source account types treated as debt (never variable spending or income). */
export const DEBT_ACCOUNT_TYPES = ['Loan', 'Debt', 'Mortgage'];
export const DEFAULT_CONFIG = {
    version: 1,
    horizonMonths: 12,
    historyMonths: 6,
    excludedCategories: ['Impuestos', 'Pago de Deudas', 'Autónomo', 'Transferencias'],
    subscriptionOnlyCategories: ['Casa', 'Internet y Telefonía', 'Suscripciones y Software', 'Seguros'],
    excludedAccountIds: [],
    holidays: [],
    debtLinks: [],
    fxOverrides: {},
    rangeMode: 'mid',
    incomeGraceDays: 5,
    accounts: {
        cards: [],
        nonSpendingAccountIds: [],
        categoryAccounts: {},
        billAccounts: {},
    },
};
/** A fresh copy of the default `accounts` configuration. */
export function defaultAccountsConfig() {
    return { cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} };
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
];
/** Returns a fresh copy of the default configuration. */
export function defaultConfig() {
    return {
        ...DEFAULT_CONFIG,
        excludedCategories: [...DEFAULT_CONFIG.excludedCategories],
        subscriptionOnlyCategories: [...DEFAULT_CONFIG.subscriptionOnlyCategories],
        excludedAccountIds: [],
        holidays: [],
        debtLinks: [],
        fxOverrides: {},
        accounts: defaultAccountsConfig(),
    };
}
/** An empty items document (what `readItems` returns when the preference does not exist). */
export function emptyItemsDoc() {
    return { version: 1, rev: 0, updatedAt: '', items: [] };
}
// ─── Primitives ───────────────────────────────────────────────────────────────
export const DateSchema = z.string().refine(isValidDate, { message: 'Invalid date (expected YYYY-MM-DD)' });
export const MonthSchema = z.string().refine(isValidMonth, { message: 'Invalid month (expected YYYY-MM)' });
export const CurrencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 code (3 upper-case letters)');
export const ItemIdSchema = z
    .string()
    .regex(/^[a-z0-9][a-z0-9-_.]{0,79}$/, 'Invalid id: lower-case slug [a-z0-9][a-z0-9-_.]{0,79}');
export const RangeModeSchema = z.enum(['min', 'mid', 'max']);
const finite = z.number().finite();
const positive = finite.positive();
export const RangeSchema = z
    .object({ min: finite.nonnegative(), max: finite.nonnegative() })
    .refine((r) => r.min <= r.max, { message: 'range.min must be ≤ range.max' });
const SCHEDULE_DESCRIPTION = "Amounts by month range inside this item's window: the entry covering the month wins; months no entry covers use `amount`. Entries must not overlap and must lie inside the item's window; an entry without `to` runs to the end of the window";
const scheduleEntryFields = {
    from: MonthSchema.describe('First month (YYYY-MM) of the stretch'),
    to: MonthSchema.optional().describe('Last month (YYYY-MM, inclusive). If omitted the stretch runs to the end of the item window'),
};
/** Schedule entry of an income: amount positive. */
export const IncomeScheduleEntrySchema = z.object({ ...scheduleEntryFields, amount: positive }).strict();
/** Schedule entry of a category override: amount nonnegative. */
export const CategoryOverrideScheduleEntrySchema = z.object({ ...scheduleEntryFields, amount: finite.nonnegative() }).strict();
/** Schedule entry of a bill adjustment: amount nonnegative (0 = no charge), optional range. */
export const BillAdjustmentScheduleEntrySchema = z.object({
    ...scheduleEntryFields,
    amount: finite.nonnegative(),
    range: RangeSchema.optional(),
}).strict();
const commonFields = {
    id: ItemIdSchema,
    notes: z.string().optional(),
    createdAt: z.string().optional(),
    updatedAt: z.string().optional(),
};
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
});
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
});
/** Fixed part of a category override paid from another account (balance by account only). */
export const AccountSplitSchema = z
    .object({
    accountId: z.string().min(1),
    amount: positive,
    currency: CurrencyCodeSchema,
    from: MonthSchema.optional().describe('First month (YYYY-MM) of the split; default: the start of the override window'),
    to: MonthSchema.optional().describe('Last month (YYYY-MM, inclusive); default: the end of the override window'),
})
    .strict();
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
        .describe("Name of a Firefly budget (budget group of variable spending): replaces the group's plan from Firefly (budget limit or auto-budget amount) in the months it covers. Exactly one of `category` or `budget`; schedule, from/to, accountId and accountSplits work as with `category`"),
    from: MonthSchema.describe('First month (YYYY-MM) the override applies to'),
    to: MonthSchema.optional().describe('Last month (YYYY-MM, inclusive). If omitted the override applies ONLY to the month in `from`; for "from then on" set a far month such as 2030-12'),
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
});
const EXTENDS_BILL_DESCRIPTION = "Project occurrences inside this adjustment's window (from–until) with the bill's cadence and day even after the bill's end_date in Firefly; requires `until`";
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
});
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
});
/**
 * Validates a schedule: `to` ≥ `from`, entry range, no overlap and containment in the item window
 * (`window.end` null = open-ended). `outsideHint` is appended to the out-of-window messages.
 */
function refineSchedule(schedule, window, outsideHint, issue) {
    schedule.forEach((e, i) => {
        if (e.to !== undefined && e.to < e.from)
            issue('schedule entry: to must be ≥ from', ['schedule', i, 'to']);
        if (e.range && (e.amount < e.range.min || e.amount > e.range.max)) {
            issue('amount must be within range (min ≤ amount ≤ max)', ['schedule', i, 'amount']);
        }
        if (e.from < window.start) {
            issue(`schedule entry starts before the item window (${window.start})${outsideHint}`, ['schedule', i, 'from']);
        }
        if (window.end !== null) {
            if (e.from > window.end) {
                issue(`schedule entry starts after the end of the item window (${window.end})${outsideHint}`, ['schedule', i, 'from']);
            }
            else if (e.to !== undefined && e.to > window.end) {
                issue(`schedule entry ends after the end of the item window (${window.end})${outsideHint}`, ['schedule', i, 'to']);
            }
        }
    });
    // An inverted entry is already reported; overlap messages on top of it would be misleading.
    if (schedule.some((e) => e.to !== undefined && e.to < e.from))
        return;
    const sorted = schedule.map((e, i) => ({ e, i })).sort((a, b) => a.e.from.localeCompare(b.e.from));
    for (let k = 1; k < sorted.length; k++) {
        const prev = sorted[k - 1].e;
        const cur = sorted[k];
        if (prev.to === undefined) {
            issue('schedule entries overlap: an entry without `to` must be the last one', ['schedule', cur.i, 'from']);
        }
        else if (cur.e.from <= prev.to) {
            issue(`schedule entries overlap (${prev.from}–${prev.to} and ${cur.e.from})`, ['schedule', cur.i, 'from']);
        }
    }
}
function refineItem(item, ctx) {
    const issue = (message, path) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path });
    switch (item.kind) {
        case 'payment':
            if (item.range && (item.amount < item.range.min || item.amount > item.range.max)) {
                issue('amount must be within range (min ≤ amount ≤ max)', ['amount']);
            }
            if (item.status === 'partial') {
                if (item.paidAmount === undefined)
                    issue('status "partial" requires paidAmount', ['paidAmount']);
                else if (!(item.paidAmount > 0 && item.paidAmount < item.amount)) {
                    issue('paidAmount must satisfy 0 < paidAmount < amount', ['paidAmount']);
                }
            }
            else if (item.paidAmount !== undefined && (item.paidAmount < 0 || item.paidAmount > item.amount)) {
                issue('paidAmount must be between 0 and amount', ['paidAmount']);
            }
            break;
        case 'income':
            if (item.status === 'paid' && item.repeat) {
                issue('status "paid" is only allowed for income without repeat', ['status']);
            }
            if (item.repeat?.until && item.repeat.until < item.date) {
                issue('repeat.until must be ≥ date', ['repeat', 'until']);
            }
            if (item.schedule) {
                if (!item.repeat)
                    issue('schedule requires repeat', ['schedule']);
                else {
                    const end = item.repeat.until ? monthOf(item.repeat.until) : null;
                    refineSchedule(item.schedule, { start: monthOf(item.date), end }, '', issue);
                }
            }
            break;
        case 'categoryOverride':
            if ((item.category === undefined) === (item.budget === undefined)) {
                issue('exactly one of category or budget is required', [item.category === undefined ? 'category' : 'budget']);
            }
            if (item.to !== undefined && item.to < item.from)
                issue('to must be ≥ from', ['to']);
            if (item.schedule) {
                const hint = item.to === undefined ? ': the override has no `to` so it covers only its `from` month; set `to` (e.g. 2030-12)' : '';
                refineSchedule(item.schedule, { start: item.from, end: item.to ?? item.from }, hint, issue);
            }
            if (item.accountSplits) {
                const end = item.to ?? item.from;
                item.accountSplits.forEach((sp, i) => {
                    if (sp.to !== undefined && sp.from !== undefined && sp.to < sp.from)
                        issue('split: to must be ≥ from', ['accountSplits', i, 'to']);
                    if (sp.from !== undefined && sp.from < item.from)
                        issue(`split starts before the override window (${item.from})`, ['accountSplits', i, 'from']);
                    if (sp.from !== undefined && sp.from > end)
                        issue(`split starts after the end of the override window (${end})`, ['accountSplits', i, 'from']);
                    else if (sp.to !== undefined && sp.to > end)
                        issue(`split ends after the end of the override window (${end})`, ['accountSplits', i, 'to']);
                });
                const range = (sp) => [sp.from ?? item.from, sp.to ?? end];
                item.accountSplits.forEach((a, i) => {
                    for (let j = 0; j < i; j++) {
                        const b = item.accountSplits[j];
                        if (a.accountId !== b.accountId)
                            continue;
                        const [af, at] = range(a);
                        const [bf, bt] = range(b);
                        if (at >= af && bt >= bf && af <= bt && bf <= at) {
                            issue(`duplicate split for account ${a.accountId} with overlapping months`, ['accountSplits', i, 'accountId']);
                            break;
                        }
                    }
                });
            }
            break;
        case 'billAdjustment':
            if (item.until !== undefined && item.until < item.from)
                issue('until must be ≥ from', ['until']);
            if (item.extendsBill && item.until === undefined)
                issue('extendsBill requires until', ['until']);
            if (item.range && (item.amount < item.range.min || item.amount > item.range.max)) {
                issue('amount must be within range (min ≤ amount ≤ max)', ['amount']);
            }
            if (item.schedule) {
                const end = item.until ? monthOf(item.until) : null;
                refineSchedule(item.schedule, { start: monthOf(item.from), end }, '', issue);
            }
            break;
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
    .superRefine(refineItem);
export const ItemsDocSchema = z
    .object({
    version: z.literal(1),
    rev: z.number().int().nonnegative(),
    // Firefly turns '' into null when storing a preference: accept both and normalise to ''.
    updatedAt: z.string().nullable().optional().transform((v) => v ?? ''),
    items: z.array(ItemSchema),
})
    .superRefine((doc, ctx) => {
    const seen = new Set();
    doc.items.forEach((item, i) => {
        if (seen.has(item.id)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate item id "${item.id}"`, path: ['items', i, 'id'] });
        }
        seen.add(item.id);
    });
});
// ─── Configuration ────────────────────────────────────────────────────────────
export const DebtLinkSchema = z.object({ liabilityId: z.string().min(1), billId: z.string().min(1) });
const DayOfMonthSchema = z.number().int().min(1).max(31);
const InstallmentFeeEntrySchema = z.object({
    count: z.number().int().positive(),
    pct: finite.nonnegative(),
    minFee: finite.nonnegative().optional(),
});
const InstallmentFeeTableSchema = z.array(InstallmentFeeEntrySchema).optional();
/** Read path only: drops invalid fee entries one by one (and unknown keys) from a stored card before the strict parse. */
function sanitizeCardFees(x) {
    if (x === null || typeof x !== 'object' || Array.isArray(x) || !('installmentFees' in x))
        return x;
    const { installmentFees, ...rest } = x;
    if (installmentFees === null || typeof installmentFees !== 'object' || Array.isArray(installmentFees))
        return rest;
    const fees = {};
    for (const op of ['purchase', 'cash']) {
        const table = installmentFees[op];
        if (Array.isArray(table))
            fees[op] = table.filter((e) => InstallmentFeeEntrySchema.safeParse(e).success);
    }
    return { ...rest, installmentFees: fees };
}
/** Credit card modelled by the per-account breakdown. */
export const CardConfigSchema = z
    .object({
    accountId: z.string().min(1).describe('Firefly asset account of the card (usually role ccAsset, negative balance = debt)'),
    cutDay: DayOfMonthSchema.describe('Day of the month the statement is cut (1–31, clamped to the length of the month)'),
    payDay: DayOfMonthSchema.describe('Day of the month the statement is paid (1–31, clamped): the first such day strictly after the cut, so a payDay ≤ cutDay falls in the next month'),
    fromAccountId: z.string().min(1).describe('Asset account the card payment is taken from'),
    rule: z
        .enum(['statement', 'fixed'])
        .describe('statement = pay the whole statement debt at the cut; fixed = pay min(fixedAmount, current debt) on the pay day'),
    fixedAmount: positive.optional().describe("Amount paid each month with rule 'fixed', in the card's currency (required for that rule)"),
    paymentOverrides: z
        .array(z
        .object({
        month: MonthSchema.describe('Month (YYYY-MM) in which the payment falls'),
        amount: finite.nonnegative().describe("Amount paid that month instead of the rule's, in the card's currency"),
    })
        .strict())
        .optional()
        .describe('Payments of specific months that replace the amount given by the rule'),
    installmentFees: z
        .object({ purchase: InstallmentFeeTableSchema, cash: InstallmentFeeTableSchema })
        .strict()
        .optional()
        .describe("Fee of deferring into installments, by operation ('purchase' or 'cash') and exact number of installments: fee = max(minFee ?? 0, pct/100 × amount × count), in the card's currency. Invalid entries are dropped when the stored configuration is read"),
})
    .strict()
    .superRefine((c, ctx) => {
    if (c.rule === 'fixed' && c.fixedAmount === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "rule 'fixed' requires fixedAmount", path: ['fixedAmount'] });
    }
    const seen = new Set();
    c.paymentOverrides?.forEach((o, i) => {
        if (seen.has(o.month)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate payment override for ${o.month}`, path: ['paymentOverrides', i, 'month'] });
        }
        seen.add(o.month);
    });
});
const deprecatedField = () => z.unknown().optional().describe('Deprecated, ignored since 0.6.0');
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
    .strict();
/** Keeps only the entries of a stored map whose value is a non-empty string (one bad entry does not drop the map). */
function validEntries(m) {
    const out = {};
    for (const [k, v] of Object.entries(m))
        if (k && typeof v === 'string' && v.length > 0)
            out[k] = v;
    return out;
}
const BUDGET_GROUPS_DESCRIPTION = 'Manual fallback of the budget groups of variable spending: { "<Firefly budget name>": ["<category>", …] }. Only used for categories ' +
    'whose budget cannot be deduced from Firefly (majority of their transactions with a budget, then active rules with set_budget and category_is)';
/** Keeps the valid entries of a stored `budgetGroups` (one bad entry does not drop the map); empty → undefined. */
function validBudgetGroups(m) {
    if (!m)
        return undefined;
    const out = {};
    for (const [k, v] of Object.entries(m)) {
        if (!k || !Array.isArray(v))
            continue;
        const cats = v.filter((x) => typeof x === 'string' && x.length > 0);
        if (cats.length > 0)
            out[k] = cats;
    }
    return Object.keys(out).length > 0 ? out : undefined;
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
        .describe('Calendar days an overdue, not received occurrence of a repeating income still counts as pending (0 = no grace)'),
    accounts: AccountsConfigSchema.default(() => defaultAccountsConfig()),
    budgetGroups: z
        .record(z.string().min(1), z.array(z.string().min(1)))
        .optional()
        .describe(BUDGET_GROUPS_DESCRIPTION),
});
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
    nonSpendingAccountIds: z.array(z.unknown()).catch(() => []).transform((xs) => xs.filter((x) => typeof x === 'string' && x.length > 0)),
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
        .transform((xs) => xs.flatMap((x) => {
        const r = CardConfigSchema.safeParse(sanitizeCardFees(x));
        return r.success ? [r.data] : [];
    })),
})
    .transform((a) => {
    const out = {
        cards: a.cards,
        nonSpendingAccountIds: a.nonSpendingAccountIds,
        categoryAccounts: a.categoryAccounts,
        billAccounts: a.billAccounts,
    };
    if (a.incomeAccountId !== undefined)
        out.incomeAccountId = a.incomeAccountId;
    if (a.fundAccountId !== undefined)
        out.fundAccountId = a.fundAccountId;
    if (a.surplusAccountId !== undefined)
        out.surplusAccountId = a.surplusAccountId;
    if (a.defaultAccountId !== undefined)
        out.defaultAccountId = a.defaultAccountId;
    if (a.fundedVia !== undefined && Object.keys(a.fundedVia).length > 0)
        out.fundedVia = a.fundedVia;
    for (const k of DEPRECATED_ACCOUNT_KEYS)
        if (a[k] !== undefined)
            out[k] = a[k];
    return out;
})
    .catch(() => defaultAccountsConfig());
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
        .transform((xs) => xs.filter((x) => typeof x === 'string' && isValidDate(x))),
    debtLinks: CashflowConfigSchema.shape.debtLinks.catch(() => []),
    fxOverrides: CashflowConfigSchema.shape.fxOverrides.catch(() => ({})),
    rangeMode: RangeModeSchema.catch(DEFAULT_CONFIG.rangeMode),
    incomeGraceDays: z.number().int().min(0).max(31).catch(DEFAULT_CONFIG.incomeGraceDays),
    accounts: AccountsConfigReadSchema,
    budgetGroups: z.record(z.unknown()).optional().catch(undefined).transform(validBudgetGroups),
})
    .transform((c) => {
    const { budgetGroups, ...rest } = c;
    return budgetGroups ? { ...rest, budgetGroups } : rest;
})
    .catch(() => defaultConfig());
/** Parses a stored configuration tolerantly (never throws). */
export function parseConfig(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
        return defaultConfig();
    return CashflowConfigReadSchema.parse(raw);
}
// ─── Annotations (notes and reminders) ────────────────────────────────────────
export const MAX_NOTE_LENGTH = 4000;
export const DEFAULT_REMINDER_LEAD_DAYS = 7;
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
});
