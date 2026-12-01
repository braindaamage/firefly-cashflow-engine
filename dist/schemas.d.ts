import { z } from 'zod';
/** Firefly preference that stores the projection items document. */
export declare const ITEMS_PREFERENCE = "costExplorer.projectionItems";
/** Firefly preference that stores the cash-flow configuration. */
export declare const CONFIG_PREFERENCE = "costExplorer.cashflow";
/** Maximum serialized size of the items document (Firefly column is 64 KB). */
export declare const MAX_ITEMS_BYTES = 60000;
/** Page size used when paginating the Firefly API. */
export declare const PAGE_LIMIT = 500;
/** Days of tolerance for `possiblyPaid` (window and date distance). */
export declare const POSSIBLY_PAID_DAYS = 5;
/** Relative amount tolerance for `possiblyPaid`. */
export declare const POSSIBLY_PAID_TOLERANCE = 0.02;
/** Remaining debt at or below this is considered paid off. */
/** A debt counts as paid off below this amount (primary currency): absorbs rounding between Firefly pc_* values and our own conversions. */
export declare const PAYOFF_EPSILON = 0.5;
/** Row label used for transactions without category. */
export declare const UNCATEGORIZED = "(sin categor\u00EDa)";
/** Destination/source account types treated as debt (never variable spending or income). */
export declare const DEBT_ACCOUNT_TYPES: readonly string[];
export declare const DEFAULT_CONFIG: {
    version: 1;
    horizonMonths: number;
    historyMonths: number;
    excludedCategories: string[];
    subscriptionOnlyCategories: string[];
    excludedAccountIds: string[];
    holidays: string[];
    debtLinks: {
        liabilityId: string;
        billId: string;
    }[];
    fxOverrides: Record<string, number>;
    rangeMode: "min" | "mid" | "max";
    incomeGraceDays: number;
    accounts: AccountsConfig;
};
/** A fresh copy of the default `accounts` configuration. */
export declare function defaultAccountsConfig(): AccountsConfig;
/**
 * `accounts` options removed in 0.6.0: money between own accounts follows one automatic policy, so the
 * configuration only holds real-world facts. They are still accepted (strict and tolerant schemas) and ignored;
 * the engine emits one `deprecatedConfig` warning listing the ones present.
 */
export declare const DEPRECATED_ACCOUNT_KEYS: readonly ["operatingAccountIds", "topUpSources", "topUpSourcesByAccount", "incomeBuffer", "surplusDay", "surplusMinBalance", "prefundAccountIds"];
export type DeprecatedAccountKey = (typeof DEPRECATED_ACCOUNT_KEYS)[number];
/** Returns a fresh copy of the default configuration. */
export declare function defaultConfig(): CashflowConfig;
/** An empty items document (what `readItems` returns when the preference does not exist). */
export declare function emptyItemsDoc(): ItemsDoc;
export declare const DateSchema: z.ZodEffects<z.ZodString, string, string>;
export declare const MonthSchema: z.ZodEffects<z.ZodString, string, string>;
export declare const CurrencyCodeSchema: z.ZodString;
export declare const ItemIdSchema: z.ZodString;
export declare const RangeModeSchema: z.ZodEnum<["min", "mid", "max"]>;
export type RangeMode = z.infer<typeof RangeModeSchema>;
export declare const RangeSchema: z.ZodEffects<z.ZodObject<{
    min: z.ZodNumber;
    max: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    min: number;
    max: number;
}, {
    min: number;
    max: number;
}>, {
    min: number;
    max: number;
}, {
    min: number;
    max: number;
}>;
export type Range = z.infer<typeof RangeSchema>;
/** Schedule entry of an income: amount positive. */
export declare const IncomeScheduleEntrySchema: z.ZodObject<{
    amount: z.ZodNumber;
    from: z.ZodEffects<z.ZodString, string, string>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
}, "strict", z.ZodTypeAny, {
    amount: number;
    from: string;
    to?: string | undefined;
}, {
    amount: number;
    from: string;
    to?: string | undefined;
}>;
export type IncomeScheduleEntry = z.infer<typeof IncomeScheduleEntrySchema>;
/** Schedule entry of a category override: amount nonnegative. */
export declare const CategoryOverrideScheduleEntrySchema: z.ZodObject<{
    amount: z.ZodNumber;
    from: z.ZodEffects<z.ZodString, string, string>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
}, "strict", z.ZodTypeAny, {
    amount: number;
    from: string;
    to?: string | undefined;
}, {
    amount: number;
    from: string;
    to?: string | undefined;
}>;
export type CategoryOverrideScheduleEntry = z.infer<typeof CategoryOverrideScheduleEntrySchema>;
/** Schedule entry of a bill adjustment: amount nonnegative (0 = no charge), optional range. */
export declare const BillAdjustmentScheduleEntrySchema: z.ZodObject<{
    amount: z.ZodNumber;
    range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        min: z.ZodNumber;
        max: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>>;
    from: z.ZodEffects<z.ZodString, string, string>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
}, "strict", z.ZodTypeAny, {
    amount: number;
    from: string;
    range?: {
        min: number;
        max: number;
    } | undefined;
    to?: string | undefined;
}, {
    amount: number;
    from: string;
    range?: {
        min: number;
        max: number;
    } | undefined;
    to?: string | undefined;
}>;
export type BillAdjustmentScheduleEntry = z.infer<typeof BillAdjustmentScheduleEntrySchema>;
/** Minimal shape shared by every schedule entry (what `scheduleEntryFor` needs). */
export interface ScheduleEntryLike {
    from: string;
    to?: string | undefined;
}
export declare const PaymentItemSchema: z.ZodObject<{
    kind: z.ZodLiteral<"payment">;
    status: z.ZodEnum<["estimated", "fixed", "partial", "paid"]>;
    date: z.ZodEffects<z.ZodString, string, string>;
    amount: z.ZodNumber;
    currency: z.ZodString;
    description: z.ZodString;
    category: z.ZodOptional<z.ZodString>;
    sourceAccountId: z.ZodOptional<z.ZodString>;
    range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        min: z.ZodNumber;
        max: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>>;
    tax: z.ZodOptional<z.ZodObject<{
        model: z.ZodString;
        period: z.ZodString;
        file: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        model: string;
        period: string;
        file?: string | undefined;
    }, {
        model: string;
        period: string;
        file?: string | undefined;
    }>>;
    series: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        id: z.ZodString;
        n: z.ZodNumber;
        of: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        id: string;
        n: number;
        of: number;
    }, {
        id: string;
        n: number;
        of: number;
    }>, {
        id: string;
        n: number;
        of: number;
    }, {
        id: string;
        n: number;
        of: number;
    }>>;
    debtGroup: z.ZodOptional<z.ZodString>;
    /** Liability this payment pays down (e.g. a balloon instalment); it reduces that liability's debt row instead of forming a group. */
    liabilityId: z.ZodOptional<z.ZodString>;
    paidJournals: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    paidAmount: z.ZodOptional<z.ZodNumber>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated" | "partial" | "paid";
    amount: number;
    date: string;
    kind: "payment";
    currency: string;
    description: string;
    id: string;
    liabilityId?: string | undefined;
    category?: string | undefined;
    sourceAccountId?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    tax?: {
        model: string;
        period: string;
        file?: string | undefined;
    } | undefined;
    series?: {
        id: string;
        n: number;
        of: number;
    } | undefined;
    debtGroup?: string | undefined;
    paidJournals?: string[] | undefined;
    paidAmount?: number | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
}, {
    status: "fixed" | "estimated" | "partial" | "paid";
    amount: number;
    date: string;
    kind: "payment";
    currency: string;
    description: string;
    id: string;
    liabilityId?: string | undefined;
    category?: string | undefined;
    sourceAccountId?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    tax?: {
        model: string;
        period: string;
        file?: string | undefined;
    } | undefined;
    series?: {
        id: string;
        n: number;
        of: number;
    } | undefined;
    debtGroup?: string | undefined;
    paidJournals?: string[] | undefined;
    paidAmount?: number | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
}>;
export type PaymentItem = z.infer<typeof PaymentItemSchema>;
export declare const IncomeItemSchema: z.ZodObject<{
    kind: z.ZodLiteral<"income">;
    status: z.ZodEnum<["estimated", "fixed", "paid"]>;
    date: z.ZodEffects<z.ZodString, string, string>;
    amount: z.ZodNumber;
    currency: z.ZodString;
    description: z.ZodString;
    category: z.ZodOptional<z.ZodString>;
    destinationAccountId: z.ZodOptional<z.ZodString>;
    repeat: z.ZodOptional<z.ZodObject<{
        every: z.ZodEnum<["month", "quarter", "year"]>;
        until: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodString, string, string>>>;
        day: z.ZodOptional<z.ZodLiteral<"lastBusinessDay">>;
    }, "strip", z.ZodTypeAny, {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    }, {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    }>>;
    schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
        amount: z.ZodNumber;
        from: z.ZodEffects<z.ZodString, string, string>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        amount: number;
        from: string;
        to?: string | undefined;
    }, {
        amount: number;
        from: string;
        to?: string | undefined;
    }>, "many">>;
    paidJournals: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated" | "paid";
    amount: number;
    date: string;
    kind: "income";
    currency: string;
    description: string;
    id: string;
    category?: string | undefined;
    paidJournals?: string[] | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    destinationAccountId?: string | undefined;
    repeat?: {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    } | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
}, {
    status: "fixed" | "estimated" | "paid";
    amount: number;
    date: string;
    kind: "income";
    currency: string;
    description: string;
    id: string;
    category?: string | undefined;
    paidJournals?: string[] | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    destinationAccountId?: string | undefined;
    repeat?: {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    } | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
}>;
export type IncomeItem = z.infer<typeof IncomeItemSchema>;
/** Fixed part of a category override paid from another account (balance by account only). */
export declare const AccountSplitSchema: z.ZodObject<{
    accountId: z.ZodString;
    amount: z.ZodNumber;
    currency: z.ZodString;
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
}, "strict", z.ZodTypeAny, {
    accountId: string;
    amount: number;
    currency: string;
    from?: string | undefined;
    to?: string | undefined;
}, {
    accountId: string;
    amount: number;
    currency: string;
    from?: string | undefined;
    to?: string | undefined;
}>;
export type AccountSplit = z.infer<typeof AccountSplitSchema>;
export declare const CategoryOverrideItemSchema: z.ZodObject<{
    kind: z.ZodLiteral<"categoryOverride">;
    status: z.ZodEnum<["estimated", "fixed"]>;
    category: z.ZodOptional<z.ZodString>;
    budget: z.ZodOptional<z.ZodString>;
    from: z.ZodEffects<z.ZodString, string, string>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    amount: z.ZodNumber;
    currency: z.ZodString;
    schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
        amount: z.ZodNumber;
        from: z.ZodEffects<z.ZodString, string, string>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        amount: number;
        from: string;
        to?: string | undefined;
    }, {
        amount: number;
        from: string;
        to?: string | undefined;
    }>, "many">>;
    accountId: z.ZodOptional<z.ZodString>;
    accountSplits: z.ZodOptional<z.ZodArray<z.ZodObject<{
        accountId: z.ZodString;
        amount: z.ZodNumber;
        currency: z.ZodString;
        from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }, {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }>, "many">>;
    description: z.ZodOptional<z.ZodString>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated";
    amount: number;
    kind: "categoryOverride";
    currency: string;
    id: string;
    from: string;
    accountId?: string | undefined;
    description?: string | undefined;
    category?: string | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    to?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
    budget?: string | undefined;
    accountSplits?: {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }[] | undefined;
}, {
    status: "fixed" | "estimated";
    amount: number;
    kind: "categoryOverride";
    currency: string;
    id: string;
    from: string;
    accountId?: string | undefined;
    description?: string | undefined;
    category?: string | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    to?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
    budget?: string | undefined;
    accountSplits?: {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }[] | undefined;
}>;
export type CategoryOverrideItem = z.infer<typeof CategoryOverrideItemSchema>;
export declare const BillAdjustmentItemSchema: z.ZodObject<{
    kind: z.ZodLiteral<"billAdjustment">;
    status: z.ZodEnum<["estimated", "fixed"]>;
    billId: z.ZodString;
    from: z.ZodEffects<z.ZodString, string, string>;
    until: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    amount: z.ZodNumber;
    currency: z.ZodOptional<z.ZodString>;
    range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        min: z.ZodNumber;
        max: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>>;
    extendsBill: z.ZodOptional<z.ZodBoolean>;
    provisional: z.ZodOptional<z.ZodBoolean>;
    schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
        amount: z.ZodNumber;
        range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
            min: z.ZodNumber;
            max: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            min: number;
            max: number;
        }, {
            min: number;
            max: number;
        }>, {
            min: number;
            max: number;
        }, {
            min: number;
            max: number;
        }>>;
        from: z.ZodEffects<z.ZodString, string, string>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }, {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }>, "many">>;
    accountId: z.ZodOptional<z.ZodString>;
    description: z.ZodOptional<z.ZodString>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated";
    amount: number;
    billId: string;
    kind: "billAdjustment";
    id: string;
    from: string;
    accountId?: string | undefined;
    currency?: string | undefined;
    description?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    until?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }[] | undefined;
    extendsBill?: boolean | undefined;
    provisional?: boolean | undefined;
}, {
    status: "fixed" | "estimated";
    amount: number;
    billId: string;
    kind: "billAdjustment";
    id: string;
    from: string;
    accountId?: string | undefined;
    currency?: string | undefined;
    description?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    until?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }[] | undefined;
    extendsBill?: boolean | undefined;
    provisional?: boolean | undefined;
}>;
export type BillAdjustmentItem = z.infer<typeof BillAdjustmentItemSchema>;
/**
 * Pending installments of a credit-card purchase (or cash advance) that the bank deferred. The principal is already in
 * the card balance (purchases are recorded in full): the item only changes WHEN the card debt is paid, plus a one-off fee.
 */
export declare const CardInstallmentsItemSchema: z.ZodObject<{
    kind: z.ZodLiteral<"cardInstallments">;
    status: z.ZodEnum<["estimated", "fixed"]>;
    cardAccountId: z.ZodString;
    description: z.ZodString;
    firstMonth: z.ZodEffects<z.ZodString, string, string>;
    count: z.ZodNumber;
    amount: z.ZodNumber;
    fee: z.ZodOptional<z.ZodNumber>;
    feeAlreadyCharged: z.ZodOptional<z.ZodBoolean>;
    operation: z.ZodOptional<z.ZodEnum<["purchase", "cash"]>>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated";
    amount: number;
    count: number;
    kind: "cardInstallments";
    description: string;
    id: string;
    cardAccountId: string;
    firstMonth: string;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    fee?: number | undefined;
    feeAlreadyCharged?: boolean | undefined;
    operation?: "purchase" | "cash" | undefined;
}, {
    status: "fixed" | "estimated";
    amount: number;
    count: number;
    kind: "cardInstallments";
    description: string;
    id: string;
    cardAccountId: string;
    firstMonth: string;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    fee?: number | undefined;
    feeAlreadyCharged?: boolean | undefined;
    operation?: "purchase" | "cash" | undefined;
}>;
export type CardInstallmentsItem = z.infer<typeof CardInstallmentsItemSchema>;
export declare const ItemSchema: z.ZodEffects<z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
    kind: z.ZodLiteral<"payment">;
    status: z.ZodEnum<["estimated", "fixed", "partial", "paid"]>;
    date: z.ZodEffects<z.ZodString, string, string>;
    amount: z.ZodNumber;
    currency: z.ZodString;
    description: z.ZodString;
    category: z.ZodOptional<z.ZodString>;
    sourceAccountId: z.ZodOptional<z.ZodString>;
    range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        min: z.ZodNumber;
        max: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>>;
    tax: z.ZodOptional<z.ZodObject<{
        model: z.ZodString;
        period: z.ZodString;
        file: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        model: string;
        period: string;
        file?: string | undefined;
    }, {
        model: string;
        period: string;
        file?: string | undefined;
    }>>;
    series: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        id: z.ZodString;
        n: z.ZodNumber;
        of: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        id: string;
        n: number;
        of: number;
    }, {
        id: string;
        n: number;
        of: number;
    }>, {
        id: string;
        n: number;
        of: number;
    }, {
        id: string;
        n: number;
        of: number;
    }>>;
    debtGroup: z.ZodOptional<z.ZodString>;
    /** Liability this payment pays down (e.g. a balloon instalment); it reduces that liability's debt row instead of forming a group. */
    liabilityId: z.ZodOptional<z.ZodString>;
    paidJournals: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    paidAmount: z.ZodOptional<z.ZodNumber>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated" | "partial" | "paid";
    amount: number;
    date: string;
    kind: "payment";
    currency: string;
    description: string;
    id: string;
    liabilityId?: string | undefined;
    category?: string | undefined;
    sourceAccountId?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    tax?: {
        model: string;
        period: string;
        file?: string | undefined;
    } | undefined;
    series?: {
        id: string;
        n: number;
        of: number;
    } | undefined;
    debtGroup?: string | undefined;
    paidJournals?: string[] | undefined;
    paidAmount?: number | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
}, {
    status: "fixed" | "estimated" | "partial" | "paid";
    amount: number;
    date: string;
    kind: "payment";
    currency: string;
    description: string;
    id: string;
    liabilityId?: string | undefined;
    category?: string | undefined;
    sourceAccountId?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    tax?: {
        model: string;
        period: string;
        file?: string | undefined;
    } | undefined;
    series?: {
        id: string;
        n: number;
        of: number;
    } | undefined;
    debtGroup?: string | undefined;
    paidJournals?: string[] | undefined;
    paidAmount?: number | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"income">;
    status: z.ZodEnum<["estimated", "fixed", "paid"]>;
    date: z.ZodEffects<z.ZodString, string, string>;
    amount: z.ZodNumber;
    currency: z.ZodString;
    description: z.ZodString;
    category: z.ZodOptional<z.ZodString>;
    destinationAccountId: z.ZodOptional<z.ZodString>;
    repeat: z.ZodOptional<z.ZodObject<{
        every: z.ZodEnum<["month", "quarter", "year"]>;
        until: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodString, string, string>>>;
        day: z.ZodOptional<z.ZodLiteral<"lastBusinessDay">>;
    }, "strip", z.ZodTypeAny, {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    }, {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    }>>;
    schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
        amount: z.ZodNumber;
        from: z.ZodEffects<z.ZodString, string, string>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        amount: number;
        from: string;
        to?: string | undefined;
    }, {
        amount: number;
        from: string;
        to?: string | undefined;
    }>, "many">>;
    paidJournals: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated" | "paid";
    amount: number;
    date: string;
    kind: "income";
    currency: string;
    description: string;
    id: string;
    category?: string | undefined;
    paidJournals?: string[] | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    destinationAccountId?: string | undefined;
    repeat?: {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    } | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
}, {
    status: "fixed" | "estimated" | "paid";
    amount: number;
    date: string;
    kind: "income";
    currency: string;
    description: string;
    id: string;
    category?: string | undefined;
    paidJournals?: string[] | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    destinationAccountId?: string | undefined;
    repeat?: {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    } | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"categoryOverride">;
    status: z.ZodEnum<["estimated", "fixed"]>;
    category: z.ZodOptional<z.ZodString>;
    budget: z.ZodOptional<z.ZodString>;
    from: z.ZodEffects<z.ZodString, string, string>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    amount: z.ZodNumber;
    currency: z.ZodString;
    schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
        amount: z.ZodNumber;
        from: z.ZodEffects<z.ZodString, string, string>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        amount: number;
        from: string;
        to?: string | undefined;
    }, {
        amount: number;
        from: string;
        to?: string | undefined;
    }>, "many">>;
    accountId: z.ZodOptional<z.ZodString>;
    accountSplits: z.ZodOptional<z.ZodArray<z.ZodObject<{
        accountId: z.ZodString;
        amount: z.ZodNumber;
        currency: z.ZodString;
        from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }, {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }>, "many">>;
    description: z.ZodOptional<z.ZodString>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated";
    amount: number;
    kind: "categoryOverride";
    currency: string;
    id: string;
    from: string;
    accountId?: string | undefined;
    description?: string | undefined;
    category?: string | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    to?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
    budget?: string | undefined;
    accountSplits?: {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }[] | undefined;
}, {
    status: "fixed" | "estimated";
    amount: number;
    kind: "categoryOverride";
    currency: string;
    id: string;
    from: string;
    accountId?: string | undefined;
    description?: string | undefined;
    category?: string | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    to?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
    budget?: string | undefined;
    accountSplits?: {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }[] | undefined;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"billAdjustment">;
    status: z.ZodEnum<["estimated", "fixed"]>;
    billId: z.ZodString;
    from: z.ZodEffects<z.ZodString, string, string>;
    until: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    amount: z.ZodNumber;
    currency: z.ZodOptional<z.ZodString>;
    range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
        min: z.ZodNumber;
        max: z.ZodNumber;
    }, "strip", z.ZodTypeAny, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>, {
        min: number;
        max: number;
    }, {
        min: number;
        max: number;
    }>>;
    extendsBill: z.ZodOptional<z.ZodBoolean>;
    provisional: z.ZodOptional<z.ZodBoolean>;
    schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
        amount: z.ZodNumber;
        range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
            min: z.ZodNumber;
            max: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            min: number;
            max: number;
        }, {
            min: number;
            max: number;
        }>, {
            min: number;
            max: number;
        }, {
            min: number;
            max: number;
        }>>;
        from: z.ZodEffects<z.ZodString, string, string>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    }, "strict", z.ZodTypeAny, {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }, {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }>, "many">>;
    accountId: z.ZodOptional<z.ZodString>;
    description: z.ZodOptional<z.ZodString>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated";
    amount: number;
    billId: string;
    kind: "billAdjustment";
    id: string;
    from: string;
    accountId?: string | undefined;
    currency?: string | undefined;
    description?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    until?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }[] | undefined;
    extendsBill?: boolean | undefined;
    provisional?: boolean | undefined;
}, {
    status: "fixed" | "estimated";
    amount: number;
    billId: string;
    kind: "billAdjustment";
    id: string;
    from: string;
    accountId?: string | undefined;
    currency?: string | undefined;
    description?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    until?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }[] | undefined;
    extendsBill?: boolean | undefined;
    provisional?: boolean | undefined;
}>, z.ZodObject<{
    kind: z.ZodLiteral<"cardInstallments">;
    status: z.ZodEnum<["estimated", "fixed"]>;
    cardAccountId: z.ZodString;
    description: z.ZodString;
    firstMonth: z.ZodEffects<z.ZodString, string, string>;
    count: z.ZodNumber;
    amount: z.ZodNumber;
    fee: z.ZodOptional<z.ZodNumber>;
    feeAlreadyCharged: z.ZodOptional<z.ZodBoolean>;
    operation: z.ZodOptional<z.ZodEnum<["purchase", "cash"]>>;
    id: z.ZodString;
    notes: z.ZodOptional<z.ZodString>;
    createdAt: z.ZodOptional<z.ZodString>;
    updatedAt: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    status: "fixed" | "estimated";
    amount: number;
    count: number;
    kind: "cardInstallments";
    description: string;
    id: string;
    cardAccountId: string;
    firstMonth: string;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    fee?: number | undefined;
    feeAlreadyCharged?: boolean | undefined;
    operation?: "purchase" | "cash" | undefined;
}, {
    status: "fixed" | "estimated";
    amount: number;
    count: number;
    kind: "cardInstallments";
    description: string;
    id: string;
    cardAccountId: string;
    firstMonth: string;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    fee?: number | undefined;
    feeAlreadyCharged?: boolean | undefined;
    operation?: "purchase" | "cash" | undefined;
}>]>, {
    status: "fixed" | "estimated" | "partial" | "paid";
    amount: number;
    date: string;
    kind: "payment";
    currency: string;
    description: string;
    id: string;
    liabilityId?: string | undefined;
    category?: string | undefined;
    sourceAccountId?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    tax?: {
        model: string;
        period: string;
        file?: string | undefined;
    } | undefined;
    series?: {
        id: string;
        n: number;
        of: number;
    } | undefined;
    debtGroup?: string | undefined;
    paidJournals?: string[] | undefined;
    paidAmount?: number | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
} | {
    status: "fixed" | "estimated" | "paid";
    amount: number;
    date: string;
    kind: "income";
    currency: string;
    description: string;
    id: string;
    category?: string | undefined;
    paidJournals?: string[] | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    destinationAccountId?: string | undefined;
    repeat?: {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    } | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
} | {
    status: "fixed" | "estimated";
    amount: number;
    kind: "categoryOverride";
    currency: string;
    id: string;
    from: string;
    accountId?: string | undefined;
    description?: string | undefined;
    category?: string | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    to?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
    budget?: string | undefined;
    accountSplits?: {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }[] | undefined;
} | {
    status: "fixed" | "estimated";
    amount: number;
    billId: string;
    kind: "billAdjustment";
    id: string;
    from: string;
    accountId?: string | undefined;
    currency?: string | undefined;
    description?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    until?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }[] | undefined;
    extendsBill?: boolean | undefined;
    provisional?: boolean | undefined;
} | {
    status: "fixed" | "estimated";
    amount: number;
    count: number;
    kind: "cardInstallments";
    description: string;
    id: string;
    cardAccountId: string;
    firstMonth: string;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    fee?: number | undefined;
    feeAlreadyCharged?: boolean | undefined;
    operation?: "purchase" | "cash" | undefined;
}, {
    status: "fixed" | "estimated" | "partial" | "paid";
    amount: number;
    date: string;
    kind: "payment";
    currency: string;
    description: string;
    id: string;
    liabilityId?: string | undefined;
    category?: string | undefined;
    sourceAccountId?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    tax?: {
        model: string;
        period: string;
        file?: string | undefined;
    } | undefined;
    series?: {
        id: string;
        n: number;
        of: number;
    } | undefined;
    debtGroup?: string | undefined;
    paidJournals?: string[] | undefined;
    paidAmount?: number | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
} | {
    status: "fixed" | "estimated" | "paid";
    amount: number;
    date: string;
    kind: "income";
    currency: string;
    description: string;
    id: string;
    category?: string | undefined;
    paidJournals?: string[] | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    destinationAccountId?: string | undefined;
    repeat?: {
        every: "month" | "quarter" | "year";
        until?: string | null | undefined;
        day?: "lastBusinessDay" | undefined;
    } | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
} | {
    status: "fixed" | "estimated";
    amount: number;
    kind: "categoryOverride";
    currency: string;
    id: string;
    from: string;
    accountId?: string | undefined;
    description?: string | undefined;
    category?: string | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    to?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        to?: string | undefined;
    }[] | undefined;
    budget?: string | undefined;
    accountSplits?: {
        accountId: string;
        amount: number;
        currency: string;
        from?: string | undefined;
        to?: string | undefined;
    }[] | undefined;
} | {
    status: "fixed" | "estimated";
    amount: number;
    billId: string;
    kind: "billAdjustment";
    id: string;
    from: string;
    accountId?: string | undefined;
    currency?: string | undefined;
    description?: string | undefined;
    range?: {
        min: number;
        max: number;
    } | undefined;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    until?: string | undefined;
    schedule?: {
        amount: number;
        from: string;
        range?: {
            min: number;
            max: number;
        } | undefined;
        to?: string | undefined;
    }[] | undefined;
    extendsBill?: boolean | undefined;
    provisional?: boolean | undefined;
} | {
    status: "fixed" | "estimated";
    amount: number;
    count: number;
    kind: "cardInstallments";
    description: string;
    id: string;
    cardAccountId: string;
    firstMonth: string;
    notes?: string | undefined;
    createdAt?: string | undefined;
    updatedAt?: string | undefined;
    fee?: number | undefined;
    feeAlreadyCharged?: boolean | undefined;
    operation?: "purchase" | "cash" | undefined;
}>;
export type Item = PaymentItem | IncomeItem | CategoryOverrideItem | BillAdjustmentItem | CardInstallmentsItem;
export type ItemKind = Item['kind'];
export declare const ItemsDocSchema: z.ZodEffects<z.ZodObject<{
    version: z.ZodLiteral<1>;
    rev: z.ZodNumber;
    updatedAt: z.ZodEffects<z.ZodOptional<z.ZodNullable<z.ZodString>>, string, string | null | undefined>;
    items: z.ZodArray<z.ZodEffects<z.ZodDiscriminatedUnion<"kind", [z.ZodObject<{
        kind: z.ZodLiteral<"payment">;
        status: z.ZodEnum<["estimated", "fixed", "partial", "paid"]>;
        date: z.ZodEffects<z.ZodString, string, string>;
        amount: z.ZodNumber;
        currency: z.ZodString;
        description: z.ZodString;
        category: z.ZodOptional<z.ZodString>;
        sourceAccountId: z.ZodOptional<z.ZodString>;
        range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
            min: z.ZodNumber;
            max: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            min: number;
            max: number;
        }, {
            min: number;
            max: number;
        }>, {
            min: number;
            max: number;
        }, {
            min: number;
            max: number;
        }>>;
        tax: z.ZodOptional<z.ZodObject<{
            model: z.ZodString;
            period: z.ZodString;
            file: z.ZodOptional<z.ZodString>;
        }, "strip", z.ZodTypeAny, {
            model: string;
            period: string;
            file?: string | undefined;
        }, {
            model: string;
            period: string;
            file?: string | undefined;
        }>>;
        series: z.ZodOptional<z.ZodEffects<z.ZodObject<{
            id: z.ZodString;
            n: z.ZodNumber;
            of: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            id: string;
            n: number;
            of: number;
        }, {
            id: string;
            n: number;
            of: number;
        }>, {
            id: string;
            n: number;
            of: number;
        }, {
            id: string;
            n: number;
            of: number;
        }>>;
        debtGroup: z.ZodOptional<z.ZodString>;
        /** Liability this payment pays down (e.g. a balloon instalment); it reduces that liability's debt row instead of forming a group. */
        liabilityId: z.ZodOptional<z.ZodString>;
        paidJournals: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
        paidAmount: z.ZodOptional<z.ZodNumber>;
        id: z.ZodString;
        notes: z.ZodOptional<z.ZodString>;
        createdAt: z.ZodOptional<z.ZodString>;
        updatedAt: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        status: "fixed" | "estimated" | "partial" | "paid";
        amount: number;
        date: string;
        kind: "payment";
        currency: string;
        description: string;
        id: string;
        liabilityId?: string | undefined;
        category?: string | undefined;
        sourceAccountId?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        tax?: {
            model: string;
            period: string;
            file?: string | undefined;
        } | undefined;
        series?: {
            id: string;
            n: number;
            of: number;
        } | undefined;
        debtGroup?: string | undefined;
        paidJournals?: string[] | undefined;
        paidAmount?: number | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
    }, {
        status: "fixed" | "estimated" | "partial" | "paid";
        amount: number;
        date: string;
        kind: "payment";
        currency: string;
        description: string;
        id: string;
        liabilityId?: string | undefined;
        category?: string | undefined;
        sourceAccountId?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        tax?: {
            model: string;
            period: string;
            file?: string | undefined;
        } | undefined;
        series?: {
            id: string;
            n: number;
            of: number;
        } | undefined;
        debtGroup?: string | undefined;
        paidJournals?: string[] | undefined;
        paidAmount?: number | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"income">;
        status: z.ZodEnum<["estimated", "fixed", "paid"]>;
        date: z.ZodEffects<z.ZodString, string, string>;
        amount: z.ZodNumber;
        currency: z.ZodString;
        description: z.ZodString;
        category: z.ZodOptional<z.ZodString>;
        destinationAccountId: z.ZodOptional<z.ZodString>;
        repeat: z.ZodOptional<z.ZodObject<{
            every: z.ZodEnum<["month", "quarter", "year"]>;
            until: z.ZodOptional<z.ZodNullable<z.ZodEffects<z.ZodString, string, string>>>;
            day: z.ZodOptional<z.ZodLiteral<"lastBusinessDay">>;
        }, "strip", z.ZodTypeAny, {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        }, {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        }>>;
        schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
            amount: z.ZodNumber;
            from: z.ZodEffects<z.ZodString, string, string>;
            to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        }, "strict", z.ZodTypeAny, {
            amount: number;
            from: string;
            to?: string | undefined;
        }, {
            amount: number;
            from: string;
            to?: string | undefined;
        }>, "many">>;
        paidJournals: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
        id: z.ZodString;
        notes: z.ZodOptional<z.ZodString>;
        createdAt: z.ZodOptional<z.ZodString>;
        updatedAt: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        status: "fixed" | "estimated" | "paid";
        amount: number;
        date: string;
        kind: "income";
        currency: string;
        description: string;
        id: string;
        category?: string | undefined;
        paidJournals?: string[] | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        destinationAccountId?: string | undefined;
        repeat?: {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        } | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
    }, {
        status: "fixed" | "estimated" | "paid";
        amount: number;
        date: string;
        kind: "income";
        currency: string;
        description: string;
        id: string;
        category?: string | undefined;
        paidJournals?: string[] | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        destinationAccountId?: string | undefined;
        repeat?: {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        } | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"categoryOverride">;
        status: z.ZodEnum<["estimated", "fixed"]>;
        category: z.ZodOptional<z.ZodString>;
        budget: z.ZodOptional<z.ZodString>;
        from: z.ZodEffects<z.ZodString, string, string>;
        to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        amount: z.ZodNumber;
        currency: z.ZodString;
        schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
            amount: z.ZodNumber;
            from: z.ZodEffects<z.ZodString, string, string>;
            to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        }, "strict", z.ZodTypeAny, {
            amount: number;
            from: string;
            to?: string | undefined;
        }, {
            amount: number;
            from: string;
            to?: string | undefined;
        }>, "many">>;
        accountId: z.ZodOptional<z.ZodString>;
        accountSplits: z.ZodOptional<z.ZodArray<z.ZodObject<{
            accountId: z.ZodString;
            amount: z.ZodNumber;
            currency: z.ZodString;
            from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
            to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        }, "strict", z.ZodTypeAny, {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }, {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }>, "many">>;
        description: z.ZodOptional<z.ZodString>;
        id: z.ZodString;
        notes: z.ZodOptional<z.ZodString>;
        createdAt: z.ZodOptional<z.ZodString>;
        updatedAt: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        status: "fixed" | "estimated";
        amount: number;
        kind: "categoryOverride";
        currency: string;
        id: string;
        from: string;
        accountId?: string | undefined;
        description?: string | undefined;
        category?: string | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        to?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
        budget?: string | undefined;
        accountSplits?: {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }[] | undefined;
    }, {
        status: "fixed" | "estimated";
        amount: number;
        kind: "categoryOverride";
        currency: string;
        id: string;
        from: string;
        accountId?: string | undefined;
        description?: string | undefined;
        category?: string | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        to?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
        budget?: string | undefined;
        accountSplits?: {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }[] | undefined;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"billAdjustment">;
        status: z.ZodEnum<["estimated", "fixed"]>;
        billId: z.ZodString;
        from: z.ZodEffects<z.ZodString, string, string>;
        until: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        amount: z.ZodNumber;
        currency: z.ZodOptional<z.ZodString>;
        range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
            min: z.ZodNumber;
            max: z.ZodNumber;
        }, "strip", z.ZodTypeAny, {
            min: number;
            max: number;
        }, {
            min: number;
            max: number;
        }>, {
            min: number;
            max: number;
        }, {
            min: number;
            max: number;
        }>>;
        extendsBill: z.ZodOptional<z.ZodBoolean>;
        provisional: z.ZodOptional<z.ZodBoolean>;
        schedule: z.ZodOptional<z.ZodArray<z.ZodObject<{
            amount: z.ZodNumber;
            range: z.ZodOptional<z.ZodEffects<z.ZodObject<{
                min: z.ZodNumber;
                max: z.ZodNumber;
            }, "strip", z.ZodTypeAny, {
                min: number;
                max: number;
            }, {
                min: number;
                max: number;
            }>, {
                min: number;
                max: number;
            }, {
                min: number;
                max: number;
            }>>;
            from: z.ZodEffects<z.ZodString, string, string>;
            to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        }, "strict", z.ZodTypeAny, {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }, {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }>, "many">>;
        accountId: z.ZodOptional<z.ZodString>;
        description: z.ZodOptional<z.ZodString>;
        id: z.ZodString;
        notes: z.ZodOptional<z.ZodString>;
        createdAt: z.ZodOptional<z.ZodString>;
        updatedAt: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        status: "fixed" | "estimated";
        amount: number;
        billId: string;
        kind: "billAdjustment";
        id: string;
        from: string;
        accountId?: string | undefined;
        currency?: string | undefined;
        description?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        until?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }[] | undefined;
        extendsBill?: boolean | undefined;
        provisional?: boolean | undefined;
    }, {
        status: "fixed" | "estimated";
        amount: number;
        billId: string;
        kind: "billAdjustment";
        id: string;
        from: string;
        accountId?: string | undefined;
        currency?: string | undefined;
        description?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        until?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }[] | undefined;
        extendsBill?: boolean | undefined;
        provisional?: boolean | undefined;
    }>, z.ZodObject<{
        kind: z.ZodLiteral<"cardInstallments">;
        status: z.ZodEnum<["estimated", "fixed"]>;
        cardAccountId: z.ZodString;
        description: z.ZodString;
        firstMonth: z.ZodEffects<z.ZodString, string, string>;
        count: z.ZodNumber;
        amount: z.ZodNumber;
        fee: z.ZodOptional<z.ZodNumber>;
        feeAlreadyCharged: z.ZodOptional<z.ZodBoolean>;
        operation: z.ZodOptional<z.ZodEnum<["purchase", "cash"]>>;
        id: z.ZodString;
        notes: z.ZodOptional<z.ZodString>;
        createdAt: z.ZodOptional<z.ZodString>;
        updatedAt: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        status: "fixed" | "estimated";
        amount: number;
        count: number;
        kind: "cardInstallments";
        description: string;
        id: string;
        cardAccountId: string;
        firstMonth: string;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        fee?: number | undefined;
        feeAlreadyCharged?: boolean | undefined;
        operation?: "purchase" | "cash" | undefined;
    }, {
        status: "fixed" | "estimated";
        amount: number;
        count: number;
        kind: "cardInstallments";
        description: string;
        id: string;
        cardAccountId: string;
        firstMonth: string;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        fee?: number | undefined;
        feeAlreadyCharged?: boolean | undefined;
        operation?: "purchase" | "cash" | undefined;
    }>]>, {
        status: "fixed" | "estimated" | "partial" | "paid";
        amount: number;
        date: string;
        kind: "payment";
        currency: string;
        description: string;
        id: string;
        liabilityId?: string | undefined;
        category?: string | undefined;
        sourceAccountId?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        tax?: {
            model: string;
            period: string;
            file?: string | undefined;
        } | undefined;
        series?: {
            id: string;
            n: number;
            of: number;
        } | undefined;
        debtGroup?: string | undefined;
        paidJournals?: string[] | undefined;
        paidAmount?: number | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
    } | {
        status: "fixed" | "estimated" | "paid";
        amount: number;
        date: string;
        kind: "income";
        currency: string;
        description: string;
        id: string;
        category?: string | undefined;
        paidJournals?: string[] | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        destinationAccountId?: string | undefined;
        repeat?: {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        } | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        kind: "categoryOverride";
        currency: string;
        id: string;
        from: string;
        accountId?: string | undefined;
        description?: string | undefined;
        category?: string | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        to?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
        budget?: string | undefined;
        accountSplits?: {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        billId: string;
        kind: "billAdjustment";
        id: string;
        from: string;
        accountId?: string | undefined;
        currency?: string | undefined;
        description?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        until?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }[] | undefined;
        extendsBill?: boolean | undefined;
        provisional?: boolean | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        count: number;
        kind: "cardInstallments";
        description: string;
        id: string;
        cardAccountId: string;
        firstMonth: string;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        fee?: number | undefined;
        feeAlreadyCharged?: boolean | undefined;
        operation?: "purchase" | "cash" | undefined;
    }, {
        status: "fixed" | "estimated" | "partial" | "paid";
        amount: number;
        date: string;
        kind: "payment";
        currency: string;
        description: string;
        id: string;
        liabilityId?: string | undefined;
        category?: string | undefined;
        sourceAccountId?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        tax?: {
            model: string;
            period: string;
            file?: string | undefined;
        } | undefined;
        series?: {
            id: string;
            n: number;
            of: number;
        } | undefined;
        debtGroup?: string | undefined;
        paidJournals?: string[] | undefined;
        paidAmount?: number | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
    } | {
        status: "fixed" | "estimated" | "paid";
        amount: number;
        date: string;
        kind: "income";
        currency: string;
        description: string;
        id: string;
        category?: string | undefined;
        paidJournals?: string[] | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        destinationAccountId?: string | undefined;
        repeat?: {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        } | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        kind: "categoryOverride";
        currency: string;
        id: string;
        from: string;
        accountId?: string | undefined;
        description?: string | undefined;
        category?: string | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        to?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
        budget?: string | undefined;
        accountSplits?: {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        billId: string;
        kind: "billAdjustment";
        id: string;
        from: string;
        accountId?: string | undefined;
        currency?: string | undefined;
        description?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        until?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }[] | undefined;
        extendsBill?: boolean | undefined;
        provisional?: boolean | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        count: number;
        kind: "cardInstallments";
        description: string;
        id: string;
        cardAccountId: string;
        firstMonth: string;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        fee?: number | undefined;
        feeAlreadyCharged?: boolean | undefined;
        operation?: "purchase" | "cash" | undefined;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    version: 1;
    updatedAt: string;
    rev: number;
    items: ({
        status: "fixed" | "estimated" | "partial" | "paid";
        amount: number;
        date: string;
        kind: "payment";
        currency: string;
        description: string;
        id: string;
        liabilityId?: string | undefined;
        category?: string | undefined;
        sourceAccountId?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        tax?: {
            model: string;
            period: string;
            file?: string | undefined;
        } | undefined;
        series?: {
            id: string;
            n: number;
            of: number;
        } | undefined;
        debtGroup?: string | undefined;
        paidJournals?: string[] | undefined;
        paidAmount?: number | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
    } | {
        status: "fixed" | "estimated" | "paid";
        amount: number;
        date: string;
        kind: "income";
        currency: string;
        description: string;
        id: string;
        category?: string | undefined;
        paidJournals?: string[] | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        destinationAccountId?: string | undefined;
        repeat?: {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        } | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        kind: "categoryOverride";
        currency: string;
        id: string;
        from: string;
        accountId?: string | undefined;
        description?: string | undefined;
        category?: string | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        to?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
        budget?: string | undefined;
        accountSplits?: {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        billId: string;
        kind: "billAdjustment";
        id: string;
        from: string;
        accountId?: string | undefined;
        currency?: string | undefined;
        description?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        until?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }[] | undefined;
        extendsBill?: boolean | undefined;
        provisional?: boolean | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        count: number;
        kind: "cardInstallments";
        description: string;
        id: string;
        cardAccountId: string;
        firstMonth: string;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        fee?: number | undefined;
        feeAlreadyCharged?: boolean | undefined;
        operation?: "purchase" | "cash" | undefined;
    })[];
}, {
    version: 1;
    rev: number;
    items: ({
        status: "fixed" | "estimated" | "partial" | "paid";
        amount: number;
        date: string;
        kind: "payment";
        currency: string;
        description: string;
        id: string;
        liabilityId?: string | undefined;
        category?: string | undefined;
        sourceAccountId?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        tax?: {
            model: string;
            period: string;
            file?: string | undefined;
        } | undefined;
        series?: {
            id: string;
            n: number;
            of: number;
        } | undefined;
        debtGroup?: string | undefined;
        paidJournals?: string[] | undefined;
        paidAmount?: number | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
    } | {
        status: "fixed" | "estimated" | "paid";
        amount: number;
        date: string;
        kind: "income";
        currency: string;
        description: string;
        id: string;
        category?: string | undefined;
        paidJournals?: string[] | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        destinationAccountId?: string | undefined;
        repeat?: {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        } | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        kind: "categoryOverride";
        currency: string;
        id: string;
        from: string;
        accountId?: string | undefined;
        description?: string | undefined;
        category?: string | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        to?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
        budget?: string | undefined;
        accountSplits?: {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        billId: string;
        kind: "billAdjustment";
        id: string;
        from: string;
        accountId?: string | undefined;
        currency?: string | undefined;
        description?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        until?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }[] | undefined;
        extendsBill?: boolean | undefined;
        provisional?: boolean | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        count: number;
        kind: "cardInstallments";
        description: string;
        id: string;
        cardAccountId: string;
        firstMonth: string;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        fee?: number | undefined;
        feeAlreadyCharged?: boolean | undefined;
        operation?: "purchase" | "cash" | undefined;
    })[];
    updatedAt?: string | null | undefined;
}>, {
    version: 1;
    updatedAt: string;
    rev: number;
    items: ({
        status: "fixed" | "estimated" | "partial" | "paid";
        amount: number;
        date: string;
        kind: "payment";
        currency: string;
        description: string;
        id: string;
        liabilityId?: string | undefined;
        category?: string | undefined;
        sourceAccountId?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        tax?: {
            model: string;
            period: string;
            file?: string | undefined;
        } | undefined;
        series?: {
            id: string;
            n: number;
            of: number;
        } | undefined;
        debtGroup?: string | undefined;
        paidJournals?: string[] | undefined;
        paidAmount?: number | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
    } | {
        status: "fixed" | "estimated" | "paid";
        amount: number;
        date: string;
        kind: "income";
        currency: string;
        description: string;
        id: string;
        category?: string | undefined;
        paidJournals?: string[] | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        destinationAccountId?: string | undefined;
        repeat?: {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        } | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        kind: "categoryOverride";
        currency: string;
        id: string;
        from: string;
        accountId?: string | undefined;
        description?: string | undefined;
        category?: string | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        to?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
        budget?: string | undefined;
        accountSplits?: {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        billId: string;
        kind: "billAdjustment";
        id: string;
        from: string;
        accountId?: string | undefined;
        currency?: string | undefined;
        description?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        until?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }[] | undefined;
        extendsBill?: boolean | undefined;
        provisional?: boolean | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        count: number;
        kind: "cardInstallments";
        description: string;
        id: string;
        cardAccountId: string;
        firstMonth: string;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        fee?: number | undefined;
        feeAlreadyCharged?: boolean | undefined;
        operation?: "purchase" | "cash" | undefined;
    })[];
}, {
    version: 1;
    rev: number;
    items: ({
        status: "fixed" | "estimated" | "partial" | "paid";
        amount: number;
        date: string;
        kind: "payment";
        currency: string;
        description: string;
        id: string;
        liabilityId?: string | undefined;
        category?: string | undefined;
        sourceAccountId?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        tax?: {
            model: string;
            period: string;
            file?: string | undefined;
        } | undefined;
        series?: {
            id: string;
            n: number;
            of: number;
        } | undefined;
        debtGroup?: string | undefined;
        paidJournals?: string[] | undefined;
        paidAmount?: number | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
    } | {
        status: "fixed" | "estimated" | "paid";
        amount: number;
        date: string;
        kind: "income";
        currency: string;
        description: string;
        id: string;
        category?: string | undefined;
        paidJournals?: string[] | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        destinationAccountId?: string | undefined;
        repeat?: {
            every: "month" | "quarter" | "year";
            until?: string | null | undefined;
            day?: "lastBusinessDay" | undefined;
        } | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        kind: "categoryOverride";
        currency: string;
        id: string;
        from: string;
        accountId?: string | undefined;
        description?: string | undefined;
        category?: string | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        to?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            to?: string | undefined;
        }[] | undefined;
        budget?: string | undefined;
        accountSplits?: {
            accountId: string;
            amount: number;
            currency: string;
            from?: string | undefined;
            to?: string | undefined;
        }[] | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        billId: string;
        kind: "billAdjustment";
        id: string;
        from: string;
        accountId?: string | undefined;
        currency?: string | undefined;
        description?: string | undefined;
        range?: {
            min: number;
            max: number;
        } | undefined;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        until?: string | undefined;
        schedule?: {
            amount: number;
            from: string;
            range?: {
                min: number;
                max: number;
            } | undefined;
            to?: string | undefined;
        }[] | undefined;
        extendsBill?: boolean | undefined;
        provisional?: boolean | undefined;
    } | {
        status: "fixed" | "estimated";
        amount: number;
        count: number;
        kind: "cardInstallments";
        description: string;
        id: string;
        cardAccountId: string;
        firstMonth: string;
        notes?: string | undefined;
        createdAt?: string | undefined;
        updatedAt?: string | undefined;
        fee?: number | undefined;
        feeAlreadyCharged?: boolean | undefined;
        operation?: "purchase" | "cash" | undefined;
    })[];
    updatedAt?: string | null | undefined;
}>;
export type ItemsDoc = {
    version: 1;
    rev: number;
    updatedAt: string;
    items: Item[];
};
export declare const DebtLinkSchema: z.ZodObject<{
    liabilityId: z.ZodString;
    billId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    liabilityId: string;
    billId: string;
}, {
    liabilityId: string;
    billId: string;
}>;
export type DebtLink = z.infer<typeof DebtLinkSchema>;
/** Credit card modelled by the per-account breakdown. */
export declare const CardConfigSchema: z.ZodEffects<z.ZodObject<{
    accountId: z.ZodString;
    cutDay: z.ZodNumber;
    payDay: z.ZodNumber;
    fromAccountId: z.ZodString;
    rule: z.ZodEnum<["statement", "fixed"]>;
    fixedAmount: z.ZodOptional<z.ZodNumber>;
    paymentOverrides: z.ZodOptional<z.ZodArray<z.ZodObject<{
        month: z.ZodEffects<z.ZodString, string, string>;
        amount: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        month: string;
        amount: number;
    }, {
        month: string;
        amount: number;
    }>, "many">>;
    installmentFees: z.ZodOptional<z.ZodObject<{
        purchase: z.ZodOptional<z.ZodArray<z.ZodObject<{
            count: z.ZodNumber;
            pct: z.ZodNumber;
            minFee: z.ZodOptional<z.ZodNumber>;
        }, "strip", z.ZodTypeAny, {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }, {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }>, "many">>;
        cash: z.ZodOptional<z.ZodArray<z.ZodObject<{
            count: z.ZodNumber;
            pct: z.ZodNumber;
            minFee: z.ZodOptional<z.ZodNumber>;
        }, "strip", z.ZodTypeAny, {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }, {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }>, "many">>;
    }, "strict", z.ZodTypeAny, {
        purchase?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
        cash?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
    }, {
        purchase?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
        cash?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
    }>>;
}, "strict", z.ZodTypeAny, {
    accountId: string;
    cutDay: number;
    payDay: number;
    fromAccountId: string;
    rule: "statement" | "fixed";
    fixedAmount?: number | undefined;
    paymentOverrides?: {
        month: string;
        amount: number;
    }[] | undefined;
    installmentFees?: {
        purchase?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
        cash?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
    } | undefined;
}, {
    accountId: string;
    cutDay: number;
    payDay: number;
    fromAccountId: string;
    rule: "statement" | "fixed";
    fixedAmount?: number | undefined;
    paymentOverrides?: {
        month: string;
        amount: number;
    }[] | undefined;
    installmentFees?: {
        purchase?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
        cash?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
    } | undefined;
}>, {
    accountId: string;
    cutDay: number;
    payDay: number;
    fromAccountId: string;
    rule: "statement" | "fixed";
    fixedAmount?: number | undefined;
    paymentOverrides?: {
        month: string;
        amount: number;
    }[] | undefined;
    installmentFees?: {
        purchase?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
        cash?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
    } | undefined;
}, {
    accountId: string;
    cutDay: number;
    payDay: number;
    fromAccountId: string;
    rule: "statement" | "fixed";
    fixedAmount?: number | undefined;
    paymentOverrides?: {
        month: string;
        amount: number;
    }[] | undefined;
    installmentFees?: {
        purchase?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
        cash?: {
            count: number;
            pct: number;
            minFee?: number | undefined;
        }[] | undefined;
    } | undefined;
}>;
export type CardConfig = z.infer<typeof CardConfigSchema>;
/** Per-account breakdown settings (balance by account and cards): only real-world facts. */
export declare const AccountsConfigSchema: z.ZodObject<{
    incomeAccountId: z.ZodOptional<z.ZodString>;
    fundAccountId: z.ZodOptional<z.ZodString>;
    surplusAccountId: z.ZodOptional<z.ZodString>;
    fundedVia: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    defaultAccountId: z.ZodOptional<z.ZodString>;
    cards: z.ZodArray<z.ZodEffects<z.ZodObject<{
        accountId: z.ZodString;
        cutDay: z.ZodNumber;
        payDay: z.ZodNumber;
        fromAccountId: z.ZodString;
        rule: z.ZodEnum<["statement", "fixed"]>;
        fixedAmount: z.ZodOptional<z.ZodNumber>;
        paymentOverrides: z.ZodOptional<z.ZodArray<z.ZodObject<{
            month: z.ZodEffects<z.ZodString, string, string>;
            amount: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            month: string;
            amount: number;
        }, {
            month: string;
            amount: number;
        }>, "many">>;
        installmentFees: z.ZodOptional<z.ZodObject<{
            purchase: z.ZodOptional<z.ZodArray<z.ZodObject<{
                count: z.ZodNumber;
                pct: z.ZodNumber;
                minFee: z.ZodOptional<z.ZodNumber>;
            }, "strip", z.ZodTypeAny, {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }, {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }>, "many">>;
            cash: z.ZodOptional<z.ZodArray<z.ZodObject<{
                count: z.ZodNumber;
                pct: z.ZodNumber;
                minFee: z.ZodOptional<z.ZodNumber>;
            }, "strip", z.ZodTypeAny, {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }, {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }>, "many">>;
        }, "strict", z.ZodTypeAny, {
            purchase?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
            cash?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
        }, {
            purchase?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
            cash?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
        }>>;
    }, "strict", z.ZodTypeAny, {
        accountId: string;
        cutDay: number;
        payDay: number;
        fromAccountId: string;
        rule: "statement" | "fixed";
        fixedAmount?: number | undefined;
        paymentOverrides?: {
            month: string;
            amount: number;
        }[] | undefined;
        installmentFees?: {
            purchase?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
            cash?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
        } | undefined;
    }, {
        accountId: string;
        cutDay: number;
        payDay: number;
        fromAccountId: string;
        rule: "statement" | "fixed";
        fixedAmount?: number | undefined;
        paymentOverrides?: {
            month: string;
            amount: number;
        }[] | undefined;
        installmentFees?: {
            purchase?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
            cash?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
        } | undefined;
    }>, {
        accountId: string;
        cutDay: number;
        payDay: number;
        fromAccountId: string;
        rule: "statement" | "fixed";
        fixedAmount?: number | undefined;
        paymentOverrides?: {
            month: string;
            amount: number;
        }[] | undefined;
        installmentFees?: {
            purchase?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
            cash?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
        } | undefined;
    }, {
        accountId: string;
        cutDay: number;
        payDay: number;
        fromAccountId: string;
        rule: "statement" | "fixed";
        fixedAmount?: number | undefined;
        paymentOverrides?: {
            month: string;
            amount: number;
        }[] | undefined;
        installmentFees?: {
            purchase?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
            cash?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
        } | undefined;
    }>, "many">;
    nonSpendingAccountIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    categoryAccounts: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    billAccounts: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    operatingAccountIds: z.ZodOptional<z.ZodUnknown>;
    topUpSources: z.ZodOptional<z.ZodUnknown>;
    topUpSourcesByAccount: z.ZodOptional<z.ZodUnknown>;
    incomeBuffer: z.ZodOptional<z.ZodUnknown>;
    surplusDay: z.ZodOptional<z.ZodUnknown>;
    surplusMinBalance: z.ZodOptional<z.ZodUnknown>;
    prefundAccountIds: z.ZodOptional<z.ZodUnknown>;
}, "strict", z.ZodTypeAny, {
    cards: {
        accountId: string;
        cutDay: number;
        payDay: number;
        fromAccountId: string;
        rule: "statement" | "fixed";
        fixedAmount?: number | undefined;
        paymentOverrides?: {
            month: string;
            amount: number;
        }[] | undefined;
        installmentFees?: {
            purchase?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
            cash?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
        } | undefined;
    }[];
    incomeAccountId?: string | undefined;
    fundAccountId?: string | undefined;
    surplusAccountId?: string | undefined;
    fundedVia?: Record<string, string> | undefined;
    defaultAccountId?: string | undefined;
    nonSpendingAccountIds?: string[] | undefined;
    categoryAccounts?: Record<string, string> | undefined;
    billAccounts?: Record<string, string> | undefined;
    operatingAccountIds?: unknown;
    topUpSources?: unknown;
    topUpSourcesByAccount?: unknown;
    incomeBuffer?: unknown;
    surplusDay?: unknown;
    surplusMinBalance?: unknown;
    prefundAccountIds?: unknown;
}, {
    cards: {
        accountId: string;
        cutDay: number;
        payDay: number;
        fromAccountId: string;
        rule: "statement" | "fixed";
        fixedAmount?: number | undefined;
        paymentOverrides?: {
            month: string;
            amount: number;
        }[] | undefined;
        installmentFees?: {
            purchase?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
            cash?: {
                count: number;
                pct: number;
                minFee?: number | undefined;
            }[] | undefined;
        } | undefined;
    }[];
    incomeAccountId?: string | undefined;
    fundAccountId?: string | undefined;
    surplusAccountId?: string | undefined;
    fundedVia?: Record<string, string> | undefined;
    defaultAccountId?: string | undefined;
    nonSpendingAccountIds?: string[] | undefined;
    categoryAccounts?: Record<string, string> | undefined;
    billAccounts?: Record<string, string> | undefined;
    operatingAccountIds?: unknown;
    topUpSources?: unknown;
    topUpSourcesByAccount?: unknown;
    incomeBuffer?: unknown;
    surplusDay?: unknown;
    surplusMinBalance?: unknown;
    prefundAccountIds?: unknown;
}>;
export type AccountsConfig = z.infer<typeof AccountsConfigSchema>;
/** Strict configuration schema (used when writing). */
export declare const CashflowConfigSchema: z.ZodObject<{
    version: z.ZodLiteral<1>;
    horizonMonths: z.ZodNumber;
    historyMonths: z.ZodNumber;
    excludedCategories: z.ZodArray<z.ZodString, "many">;
    subscriptionOnlyCategories: z.ZodArray<z.ZodString, "many">;
    excludedAccountIds: z.ZodArray<z.ZodString, "many">;
    holidays: z.ZodDefault<z.ZodArray<z.ZodEffects<z.ZodString, string, string>, "many">>;
    debtLinks: z.ZodArray<z.ZodObject<{
        liabilityId: z.ZodString;
        billId: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        liabilityId: string;
        billId: string;
    }, {
        liabilityId: string;
        billId: string;
    }>, "many">;
    fxOverrides: z.ZodRecord<z.ZodString, z.ZodNumber>;
    rangeMode: z.ZodEnum<["min", "mid", "max"]>;
    incomeGraceDays: z.ZodDefault<z.ZodNumber>;
    accounts: z.ZodDefault<z.ZodObject<{
        incomeAccountId: z.ZodOptional<z.ZodString>;
        fundAccountId: z.ZodOptional<z.ZodString>;
        surplusAccountId: z.ZodOptional<z.ZodString>;
        fundedVia: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
        defaultAccountId: z.ZodOptional<z.ZodString>;
        cards: z.ZodArray<z.ZodEffects<z.ZodObject<{
            accountId: z.ZodString;
            cutDay: z.ZodNumber;
            payDay: z.ZodNumber;
            fromAccountId: z.ZodString;
            rule: z.ZodEnum<["statement", "fixed"]>;
            fixedAmount: z.ZodOptional<z.ZodNumber>;
            paymentOverrides: z.ZodOptional<z.ZodArray<z.ZodObject<{
                month: z.ZodEffects<z.ZodString, string, string>;
                amount: z.ZodNumber;
            }, "strict", z.ZodTypeAny, {
                month: string;
                amount: number;
            }, {
                month: string;
                amount: number;
            }>, "many">>;
            installmentFees: z.ZodOptional<z.ZodObject<{
                purchase: z.ZodOptional<z.ZodArray<z.ZodObject<{
                    count: z.ZodNumber;
                    pct: z.ZodNumber;
                    minFee: z.ZodOptional<z.ZodNumber>;
                }, "strip", z.ZodTypeAny, {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }, {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }>, "many">>;
                cash: z.ZodOptional<z.ZodArray<z.ZodObject<{
                    count: z.ZodNumber;
                    pct: z.ZodNumber;
                    minFee: z.ZodOptional<z.ZodNumber>;
                }, "strip", z.ZodTypeAny, {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }, {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }>, "many">>;
            }, "strict", z.ZodTypeAny, {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            }, {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            }>>;
        }, "strict", z.ZodTypeAny, {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }, {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }>, {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }, {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }>, "many">;
        nonSpendingAccountIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
        categoryAccounts: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
        billAccounts: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
        operatingAccountIds: z.ZodOptional<z.ZodUnknown>;
        topUpSources: z.ZodOptional<z.ZodUnknown>;
        topUpSourcesByAccount: z.ZodOptional<z.ZodUnknown>;
        incomeBuffer: z.ZodOptional<z.ZodUnknown>;
        surplusDay: z.ZodOptional<z.ZodUnknown>;
        surplusMinBalance: z.ZodOptional<z.ZodUnknown>;
        prefundAccountIds: z.ZodOptional<z.ZodUnknown>;
    }, "strict", z.ZodTypeAny, {
        cards: {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[];
        incomeAccountId?: string | undefined;
        fundAccountId?: string | undefined;
        surplusAccountId?: string | undefined;
        fundedVia?: Record<string, string> | undefined;
        defaultAccountId?: string | undefined;
        nonSpendingAccountIds?: string[] | undefined;
        categoryAccounts?: Record<string, string> | undefined;
        billAccounts?: Record<string, string> | undefined;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    }, {
        cards: {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[];
        incomeAccountId?: string | undefined;
        fundAccountId?: string | undefined;
        surplusAccountId?: string | undefined;
        fundedVia?: Record<string, string> | undefined;
        defaultAccountId?: string | undefined;
        nonSpendingAccountIds?: string[] | undefined;
        categoryAccounts?: Record<string, string> | undefined;
        billAccounts?: Record<string, string> | undefined;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    }>>;
    budgetGroups: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodArray<z.ZodString, "many">>>;
}, "strip", z.ZodTypeAny, {
    version: 1;
    horizonMonths: number;
    historyMonths: number;
    excludedCategories: string[];
    subscriptionOnlyCategories: string[];
    excludedAccountIds: string[];
    holidays: string[];
    debtLinks: {
        liabilityId: string;
        billId: string;
    }[];
    fxOverrides: Record<string, number>;
    rangeMode: "mid" | "min" | "max";
    incomeGraceDays: number;
    accounts: {
        cards: {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[];
        incomeAccountId?: string | undefined;
        fundAccountId?: string | undefined;
        surplusAccountId?: string | undefined;
        fundedVia?: Record<string, string> | undefined;
        defaultAccountId?: string | undefined;
        nonSpendingAccountIds?: string[] | undefined;
        categoryAccounts?: Record<string, string> | undefined;
        billAccounts?: Record<string, string> | undefined;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    };
    budgetGroups?: Record<string, string[]> | undefined;
}, {
    version: 1;
    horizonMonths: number;
    historyMonths: number;
    excludedCategories: string[];
    subscriptionOnlyCategories: string[];
    excludedAccountIds: string[];
    debtLinks: {
        liabilityId: string;
        billId: string;
    }[];
    fxOverrides: Record<string, number>;
    rangeMode: "mid" | "min" | "max";
    holidays?: string[] | undefined;
    incomeGraceDays?: number | undefined;
    accounts?: {
        cards: {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[];
        incomeAccountId?: string | undefined;
        fundAccountId?: string | undefined;
        surplusAccountId?: string | undefined;
        fundedVia?: Record<string, string> | undefined;
        defaultAccountId?: string | undefined;
        nonSpendingAccountIds?: string[] | undefined;
        categoryAccounts?: Record<string, string> | undefined;
        billAccounts?: Record<string, string> | undefined;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    } | undefined;
    budgetGroups?: Record<string, string[]> | undefined;
}>;
export type CashflowConfig = z.infer<typeof CashflowConfigSchema>;
/**
 * Tolerant configuration schema (used when reading): missing or invalid
 * fields fall back to their default value.
 */
export declare const CashflowConfigReadSchema: z.ZodCatch<z.ZodEffects<z.ZodObject<{
    version: z.ZodCatch<z.ZodLiteral<1>>;
    horizonMonths: z.ZodCatch<z.ZodNumber>;
    historyMonths: z.ZodCatch<z.ZodNumber>;
    excludedCategories: z.ZodCatch<z.ZodArray<z.ZodString, "many">>;
    subscriptionOnlyCategories: z.ZodCatch<z.ZodArray<z.ZodString, "many">>;
    excludedAccountIds: z.ZodCatch<z.ZodArray<z.ZodString, "many">>;
    holidays: z.ZodEffects<z.ZodCatch<z.ZodArray<z.ZodUnknown, "many">>, string[], unknown>;
    debtLinks: z.ZodCatch<z.ZodArray<z.ZodObject<{
        liabilityId: z.ZodString;
        billId: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        liabilityId: string;
        billId: string;
    }, {
        liabilityId: string;
        billId: string;
    }>, "many">>;
    fxOverrides: z.ZodCatch<z.ZodRecord<z.ZodString, z.ZodNumber>>;
    rangeMode: z.ZodCatch<z.ZodEnum<["min", "mid", "max"]>>;
    incomeGraceDays: z.ZodCatch<z.ZodNumber>;
    accounts: z.ZodCatch<z.ZodEffects<z.ZodObject<{
        incomeAccountId: z.ZodCatch<z.ZodOptional<z.ZodString>>;
        fundAccountId: z.ZodCatch<z.ZodOptional<z.ZodString>>;
        surplusAccountId: z.ZodCatch<z.ZodOptional<z.ZodString>>;
        defaultAccountId: z.ZodCatch<z.ZodOptional<z.ZodString>>;
        nonSpendingAccountIds: z.ZodEffects<z.ZodCatch<z.ZodArray<z.ZodUnknown, "many">>, string[], unknown>;
        categoryAccounts: z.ZodEffects<z.ZodCatch<z.ZodRecord<z.ZodString, z.ZodUnknown>>, Record<string, string>, unknown>;
        billAccounts: z.ZodEffects<z.ZodCatch<z.ZodRecord<z.ZodString, z.ZodUnknown>>, Record<string, string>, unknown>;
        fundedVia: z.ZodEffects<z.ZodCatch<z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>>, Record<string, string> | undefined, unknown>;
        operatingAccountIds: z.ZodOptional<z.ZodUnknown>;
        topUpSources: z.ZodOptional<z.ZodUnknown>;
        topUpSourcesByAccount: z.ZodOptional<z.ZodUnknown>;
        incomeBuffer: z.ZodOptional<z.ZodUnknown>;
        surplusDay: z.ZodOptional<z.ZodUnknown>;
        surplusMinBalance: z.ZodOptional<z.ZodUnknown>;
        prefundAccountIds: z.ZodOptional<z.ZodUnknown>;
        cards: z.ZodEffects<z.ZodCatch<z.ZodArray<z.ZodUnknown, "many">>, {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[], unknown>;
    }, "strip", z.ZodTypeAny, {
        cards: {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[];
        nonSpendingAccountIds: string[];
        categoryAccounts: Record<string, string>;
        billAccounts: Record<string, string>;
        incomeAccountId?: string | undefined;
        fundAccountId?: string | undefined;
        surplusAccountId?: string | undefined;
        fundedVia?: Record<string, string> | undefined;
        defaultAccountId?: string | undefined;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    }, {
        incomeAccountId?: unknown;
        fundAccountId?: unknown;
        surplusAccountId?: unknown;
        fundedVia?: unknown;
        defaultAccountId?: unknown;
        cards?: unknown;
        nonSpendingAccountIds?: unknown;
        categoryAccounts?: unknown;
        billAccounts?: unknown;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    }>, {
        cards: {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[];
        incomeAccountId?: string | undefined;
        fundAccountId?: string | undefined;
        surplusAccountId?: string | undefined;
        fundedVia?: Record<string, string> | undefined;
        defaultAccountId?: string | undefined;
        nonSpendingAccountIds?: string[] | undefined;
        categoryAccounts?: Record<string, string> | undefined;
        billAccounts?: Record<string, string> | undefined;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    }, {
        incomeAccountId?: unknown;
        fundAccountId?: unknown;
        surplusAccountId?: unknown;
        fundedVia?: unknown;
        defaultAccountId?: unknown;
        cards?: unknown;
        nonSpendingAccountIds?: unknown;
        categoryAccounts?: unknown;
        billAccounts?: unknown;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    }>>;
    budgetGroups: z.ZodEffects<z.ZodCatch<z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnknown>>>, Record<string, string[]> | undefined, unknown>;
}, "strip", z.ZodTypeAny, {
    version: 1;
    horizonMonths: number;
    historyMonths: number;
    excludedCategories: string[];
    subscriptionOnlyCategories: string[];
    excludedAccountIds: string[];
    holidays: string[];
    debtLinks: {
        liabilityId: string;
        billId: string;
    }[];
    fxOverrides: Record<string, number>;
    rangeMode: "mid" | "min" | "max";
    incomeGraceDays: number;
    accounts: {
        cards: {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[];
        incomeAccountId?: string | undefined;
        fundAccountId?: string | undefined;
        surplusAccountId?: string | undefined;
        fundedVia?: Record<string, string> | undefined;
        defaultAccountId?: string | undefined;
        nonSpendingAccountIds?: string[] | undefined;
        categoryAccounts?: Record<string, string> | undefined;
        billAccounts?: Record<string, string> | undefined;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    };
    budgetGroups?: Record<string, string[]> | undefined;
}, {
    version?: unknown;
    horizonMonths?: unknown;
    historyMonths?: unknown;
    excludedCategories?: unknown;
    subscriptionOnlyCategories?: unknown;
    excludedAccountIds?: unknown;
    holidays?: unknown;
    debtLinks?: unknown;
    fxOverrides?: unknown;
    rangeMode?: unknown;
    incomeGraceDays?: unknown;
    accounts?: unknown;
    budgetGroups?: unknown;
}>, {
    version: 1;
    horizonMonths: number;
    historyMonths: number;
    excludedCategories: string[];
    subscriptionOnlyCategories: string[];
    excludedAccountIds: string[];
    holidays: string[];
    debtLinks: {
        liabilityId: string;
        billId: string;
    }[];
    fxOverrides: Record<string, number>;
    rangeMode: "mid" | "min" | "max";
    incomeGraceDays: number;
    accounts: {
        cards: {
            accountId: string;
            cutDay: number;
            payDay: number;
            fromAccountId: string;
            rule: "statement" | "fixed";
            fixedAmount?: number | undefined;
            paymentOverrides?: {
                month: string;
                amount: number;
            }[] | undefined;
            installmentFees?: {
                purchase?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
                cash?: {
                    count: number;
                    pct: number;
                    minFee?: number | undefined;
                }[] | undefined;
            } | undefined;
        }[];
        incomeAccountId?: string | undefined;
        fundAccountId?: string | undefined;
        surplusAccountId?: string | undefined;
        fundedVia?: Record<string, string> | undefined;
        defaultAccountId?: string | undefined;
        nonSpendingAccountIds?: string[] | undefined;
        categoryAccounts?: Record<string, string> | undefined;
        billAccounts?: Record<string, string> | undefined;
        operatingAccountIds?: unknown;
        topUpSources?: unknown;
        topUpSourcesByAccount?: unknown;
        incomeBuffer?: unknown;
        surplusDay?: unknown;
        surplusMinBalance?: unknown;
        prefundAccountIds?: unknown;
    };
    budgetGroups?: Record<string, string[]> | undefined;
}, {
    version?: unknown;
    horizonMonths?: unknown;
    historyMonths?: unknown;
    excludedCategories?: unknown;
    subscriptionOnlyCategories?: unknown;
    excludedAccountIds?: unknown;
    holidays?: unknown;
    debtLinks?: unknown;
    fxOverrides?: unknown;
    rangeMode?: unknown;
    incomeGraceDays?: unknown;
    accounts?: unknown;
    budgetGroups?: unknown;
}>>;
/** Parses a stored configuration tolerantly (never throws). */
export declare function parseConfig(raw: unknown): CashflowConfig;
export interface CurrencyInfo {
    code: string;
    decimalPlaces: number;
}
export interface AccountInput {
    id: string;
    name: string;
    type: 'asset' | 'liabilities';
    role: string | null;
    active: boolean;
    currentBalance: number;
    currency: string;
    pcCurrentBalance: number | null;
    liabilityType: string | null;
}
export type BillRepeatFreq = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'half-year' | 'yearly';
export interface BillInput {
    id: string;
    name: string;
    active: boolean;
    currency: string;
    amountMin: number;
    amountMax: number;
    pcAmountMin: number | null;
    pcAmountMax: number | null;
    startDate: string;
    repeatFreq: BillRepeatFreq | string;
    skip: number;
    endDate: string | null;
    extensionDate: string | null;
    paidDatesThisMonth: string[];
}
export interface HistoryTransaction {
    journalId: string;
    groupId: string;
    type: 'withdrawal' | 'deposit';
    date: string;
    amount: number;
    currency: string;
    pcAmount: number | null;
    category: string | null;
    billId: string | null;
    sourceId: string | null;
    sourceType: string | null;
    destinationId: string | null;
    destinationType: string | null;
    description: string;
    /** Firefly budget of the split (only present when it has one). */
    budgetId?: string | null;
    budgetName?: string | null;
}
/** A Firefly budget limit (`/budgets/{id}/limits`). Dates `YYYY-MM-DD`. */
export interface BudgetLimitInput {
    start: string;
    end: string;
    amount: number;
    currency: string;
}
export type BudgetAutoType = 'reset' | 'rollover' | 'adjusted';
/** An active Firefly budget with its limits from the start of the current month to the end of the horizon. */
export interface BudgetInput {
    id: string;
    name: string;
    active: boolean;
    autoType: BudgetAutoType | null;
    autoAmount: number | null;
    /** `monthly`, `weekly`, `quarterly`, … (only `monthly` is supported). */
    autoPeriod: string | null;
    /** Currency of the auto-budget amount (the primary one when the budget has none). */
    currency: string;
    limits: BudgetLimitInput[];
}
/** A Firefly rule reduced to what the budget groups need: `category_is` triggers and the budget of its `set_budget` action. */
export interface BudgetRuleInput {
    id: string;
    active: boolean;
    /** Name of the budget set by the rule's active `set_budget` action. */
    budgetName: string;
    /** Values of the rule's active, non-prohibited `category_is` triggers. */
    categories: string[];
}
/** A transfer of the current month (from the first day of the month up to today). */
export interface CurrentMonthTransfer {
    journalId: string;
    groupId: string;
    date: string;
    amount: number;
    currency: string;
    pcAmount: number | null;
    sourceId: string | null;
    destinationId: string | null;
    description: string;
}
export interface RateUsed {
    /** Multiply an amount in this currency by `factor` to get the primary currency. */
    factor: number;
    /** Date of the Firefly rate (`YYYY-MM-DD`), or null for overrides. */
    date: string | null;
    source: 'firefly' | 'override';
}
export interface ProjectionData {
    today: string;
    currency: CurrencyInfo;
    accounts: AccountInput[];
    bills: BillInput[];
    transactions: HistoryTransaction[];
    /** Transfers dated from the first day of the current month up to today (default `[]`). Used for the actual card payments of the month. */
    currentMonthTransfers?: CurrentMonthTransfer[];
    ratesUsed: Record<string, RateUsed>;
    /** Non-primary currencies that appeared in the data but have no factor. */
    missingRates: string[];
    itemsDoc: ItemsDoc;
    config: CashflowConfig;
    /** Range of history requested from Firefly. */
    historyRange: {
        from: string;
        to: string;
    };
    /** Firefly budgets (default none: no budget groups). */
    budgets?: BudgetInput[];
    /** Firefly rules with a `set_budget` action and `category_is` triggers (budget membership of categories without budgeted transactions). */
    budgetRules?: BudgetRuleInput[];
    /** The budgets, their limits or the rules could not be loaded: no budget groups and warning `budgetsUnavailable`. */
    budgetsUnavailable?: boolean;
}
export type WarningCode = 'overdue' | 'overdueIncome' | 'possiblyPaid' | 'negativeBalance' | 'negativeBalanceAtMax' | 'noIncome' | 'noHistory' | 'missingRate' | 'unknownBill' | 'unknownAccount' | 'invalidBill' | 'staleRate' | 'overdueBill'
/** @deprecated Not emitted since 0.6.0 (kept so consumers compile). */
 | 'topUpNeeded'
/** @deprecated Not emitted since 0.6.0: see `insufficientFunds`. */
 | 'overdraft' | 'cardDebtGrowing' | 'invalidAccountsConfig' | 'shortBeforeIncome'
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
 | 'unknownBudget';
/** @deprecated Cause of the old `overdraft` warnings; not emitted since 0.6.0. */
export type WarningCause = 'insufficientFunds' | 'notOperating' | 'noIncomeAccount';
export interface Warning {
    code: WarningCode;
    /** @deprecated Not emitted since 0.6.0. */
    cause?: WarningCause;
    month?: string;
    itemId?: string;
    /** possiblyPaid: candidate journal. */
    journalId?: string;
    /** missingRate / staleRate: affected currency. */
    currency?: string;
    /**
     * negativeBalance / negativeBalanceAtMax: balance at the end of `month`.
     * cardDebtGrowing: debt after the payment; shortBeforeIncome: worst minimum of the run of months;
     * insufficientFunds: worst total shortfall of the run, negative (all in the primary currency).
     */
    amount?: number;
    /** cardDebtGrowing / invalidAccountsConfig: account concerned; insufficientFunds: the most short account on the first day. */
    accountId?: string;
    /** Budget warnings: category concerned. */
    category?: string;
    /** Budget warnings: name of the budget concerned. */
    budget?: string;
    /** memberWithoutBudget / memberOtherBudget / inactiveBudget / memberAmbiguous: number of transactions (with the budget). */
    count?: number;
    /** memberAmbiguous: variable transactions of the category in the history. */
    total?: number;
    /** cardDebtGrowing: payment date; shortBeforeIncome: day of the worst minimum (absent when it is a month's opening balance); insufficientFunds: first day of the run; expectedIncomeNotReceived: date of the occurrence. */
    date?: string;
    message: string;
}
export interface Cell {
    manual?: boolean;
    estimated?: boolean;
    range?: {
        min: number;
        max: number;
    };
    itemIds?: string[];
    dates?: string[];
    /** `from` (YYYY-MM) of each schedule entry applied in this cell, so consumers can see which stretch applied. */
    scheduleFrom?: string[];
}
export interface Row {
    id: string;
    label: string;
    values: number[];
    cells: (Cell | null)[];
    /** Original currency of the row, when all its sources share one. */
    currency?: string;
    /** Current month as planned (whole month, primary currency). Set on every row of income, variable, bills and payments. */
    plan?: number;
    /** What really happened in Firefly in the current month up to today (primary currency). */
    actual?: number;
    /** Only on `other-outflows` and `other-income`: the transactions behind `actual`, grouped by category (sum of `actual` = row `actual`). */
    breakdown?: RowBreakdownCategory[];
    /** `'budgetGroup'`: variable spending of a Firefly budget (its member categories are in `children`). Absent on every other row. */
    kind?: 'budgetGroup';
    /**
     * Budget of a `budgetGroup` row (`id` is '' for the plan-only row of a `budget` override while the budgets could not be loaded;
     * that row's id is `budget-name:<name>`). `autoType`: Firefly auto-budget type (null without auto-budget). `rollover`: only in a
     * rollover budget with a limit this month, `limit − auto_budget_amount` (primary currency; informative, already in the plan).
     */
    budget?: {
        id: string;
        name: string;
        autoType: BudgetAutoType | null;
        rollover: number | null;
    };
    /**
     * `budgetGroup` rows: one row per member category (and per other category whose spending carried this budget), with its
     * `actual` of the current month. They add nothing to `values`, `plan`, the section totals or the balance (all already in the group row).
     */
    children?: Row[];
}
export interface RowBreakdownTransaction {
    journalId: string;
    groupId: string;
    date: string;
    description: string;
    /** Source account for outflows, destination account for income. */
    accountId: string | null;
    accountName: string | null;
    amount: number;
    currency: string;
    /** Amount in the primary currency. */
    amountPrimary: number;
}
export interface RowBreakdownCategory {
    category: string;
    /** Sum of `amountPrimary` of the category (primary currency). */
    actual: number;
    transactions: RowBreakdownTransaction[];
}
export interface Section {
    total: number[];
    rows: Row[];
    /** Sum of the rows' `plan`. */
    planTotal: number;
    /** Sum of the rows' `actual`. */
    actualTotal: number;
}
/** Plan vs actual totals of the current month (outflow = variable + bills + payments; net = income − outflow). */
export interface CurrentMonthTotals {
    income: number;
    outflow: number;
    net: number;
}
export interface CurrentMonth {
    /** `YYYY-MM`. */
    month: string;
    plan: CurrentMonthTotals;
    actual: CurrentMonthTotals;
}
export interface CategoryStat {
    category: string;
    mode: 'average' | 'subscriptionOnly' | 'excluded';
    mean: number;
    median: number;
    monthsWithData: number;
}
export interface Debt {
    id: string;
    label: string;
    kind: 'liability' | 'installments';
    startRemaining: number;
    remaining: number[];
    payoffMonth: string | null;
    projectedEndDate?: string;
    /** Row `cardInstallments:<id>` only: principal (primary currency) of the installments already paid earlier this month (pay date before today). Not part of `startRemaining`. */
    paidThisMonth?: number;
}
export interface AccountNeed {
    accountId: string;
    accountName: string;
    month: string;
    amount: number;
    earliestDate: string;
}
/** Balance of one asset account (or of the unassigned bucket) along the horizon. */
export interface AccountBalanceRow {
    /** Firefly account id, or `unassigned` for flows whose account is unknown. */
    id: string;
    name: string;
    /** Original currency of the account (the primary currency for `unassigned`). */
    currency: string;
    kind: 'asset' | 'card' | 'unassigned';
    /** Current balance in the account currency (= startPrimary / factor). */
    start: number;
    /** Current balance in the primary currency (same formula as `startingBalance`). */
    startPrimary: number;
    /** Balance at the end of each month of `months`, in the account currency. */
    endOfMonth: number[];
    /** Balance at the end of each month of `months`, in the primary currency. */
    endOfMonthPrimary: number[];
    /**
     * Balance of this account at the moment the TOTAL reached `minBeforeIncome.value` of each month, in the account
     * currency (the opening balance when that is the minimum, the end-of-day balance of `minBeforeIncome.date` otherwise).
     */
    minBeforeIncome: number[];
    /** Same as `minBeforeIncome`, in the primary currency. Over all rows it adds up to `minBeforeIncome.value`. */
    minBeforeIncomePrimary: number[];
    /** Lowest end-of-day balance in the horizon (primary currency), never above `startPrimary`. */
    minPrimary: number;
    /** Day of `minPrimary`, or null when the balance never drops below the starting one. */
    minDate: string | null;
    /** Card detail, only on rows of kind `card`; every array is aligned with `months`. */
    card?: CardDetail;
}
/** Card payments and deferred installments by month (card currency and primary currency, rounded to cents). */
export interface CardDetail {
    /** Card payments made in the month (actual amount transferred, after the cap at the debt and `paymentOverrides`), by pay date. */
    payment: number[];
    paymentPrimary: number[];
    /**
     * Part of `payment` already transferred this month (transfers to the card from the first day of the month up to today).
     * Only the current month (index 0) can be non-zero; the rest of `payment[0]` is the projected payment still to come.
     */
    paymentActual: number[];
    paymentActualPrimary: number[];
    /** Part of those payments that is installment principal billed plus installment fees billed that month (never above the payment; 0 with the `fixed` rule). */
    installments: number[];
    installmentsPrimary: number[];
    /** Deferred principal still pending at the end of the month (same as `remaining` of the debts row `cardInstallments:<id>`; 0 without plans). */
    installmentsRemaining: number[];
    installmentsRemainingPrimary: number[];
    /** The card has some pending installment plan in the horizon. */
    hasInstallments: boolean;
}
/** Internal transfer projected by the breakdown (does not change the total balance). */
export interface ProjectedTransfer {
    date: string;
    fromId: string;
    toId: string;
    amountPrimary: number;
    /**
     * cardPayment: one per payment. allocation (income/fund → spending account, on allocation days), fund (income
     * account's residual → fund) and cover (safety net at the end of a day): aggregated per (reason, from, to, month),
     * dated at the first one. `autoTopUp` and `surplus` are deprecated (not emitted since 0.6.0).
     */
    reason: 'cardPayment' | 'allocation' | 'fund' | 'cover' | 'autoTopUp' | 'surplus';
}
/** Account a bill or a variable category is paid from, and how it was chosen. */
export interface AccountAssignment {
    kind: 'bill' | 'category';
    /** Bill id or category name. */
    key: string;
    /** Bill name or category name. */
    label: string;
    accountId: string;
    accountName: string;
    source: 'item' | 'config' | 'inferred' | 'default' | 'unassigned' | 'split';
}
/** Projected balance broken down by asset account. */
export interface AccountBalances {
    rows: AccountBalanceRow[];
    transfers: ProjectedTransfer[];
    /**
     * One entry per bill and per category with projected flows. If an item (billAdjustment / categoryOverride
     * `accountId`) changes the account in some months, the item-based entry (`source: 'item'`) is listed in addition
     * to the base one, but only for the accounts actually used by those flows. Sorted by kind, then label.
     */
    assignments: AccountAssignment[];
    /** Per month: sum of the rows' `endOfMonthPrimary` minus `balance` (0 when consistent). */
    check: number[];
    /** Per month: sum of the rows' `minBeforeIncomePrimary` minus `minBeforeIncome.value` (0 when consistent). */
    checkMinBeforeIncome: number[];
}
/**
 * Lowest TOTAL balance (all accounts, primary currency) of each month before its main income
 * (the largest single income flow of the month; earliest on ties). Without income that month,
 * the minimum over the whole month and `incomeDate` is null. Candidates: the opening balance of
 * the month (for the current month, today's starting position) and every end-of-day total of the
 * days before `incomeDate` (the current month only from today).
 */
export interface MinBeforeIncome {
    value: number[];
    /** Day of the minimum; null when it is the opening balance. */
    date: (string | null)[];
    incomeDate: (string | null)[];
}
/**
 * Lowest CASH of each month before its main income: the sum of the non-card rows ('asset' and
 * 'unassigned'; card debt not counted), over exactly the same window as `MinBeforeIncome`.
 * It has its own minimum, not necessarily on the date of the total's minimum.
 */
export interface CashBeforeIncome {
    value: number[];
    /** Day of the minimum; null when it is the opening balance. */
    date: (string | null)[];
}
/** Key dates derived from the projection (see `computeMilestones`). */
export interface Milestones {
    /** Same order as `ProjectionResult.debts`; `beyondHorizon` = no payoff month or one after the last month. */
    debts: {
        id: string;
        label: string;
        payoffMonth: string | null;
        beyondHorizon: boolean;
        projectedEndDate?: string;
    }[];
    /** First month from which cash before income is >= 0 in every later month; null if the last month is negative. */
    cashPositiveFrom: string | null;
    /** Same with the total balance before income. */
    totalPositiveFrom: string | null;
    worstCash: {
        value: number;
        month: string;
    };
    /** Average net of the months after the last debt payoff; null if any debt is beyond the horizon or no months qualify. */
    savings: {
        monthlyAverage: number;
        months: number;
        fromMonth: string;
    } | null;
}
export interface ProjectionResult {
    months: string[];
    currency: CurrencyInfo;
    income: Section;
    variable: Section;
    bills: Section;
    payments: Section;
    outflow: number[];
    net: number[];
    balance: number[];
    startingBalance: number;
    debts: Debt[];
    accountNeeds: AccountNeed[];
    incomeReference: number | null;
    categoryStats: CategoryStat[];
    /** Current month: plan (whole month) and actual (up to today); index 0 of `values` is what is still pending. */
    currentMonth: CurrentMonth;
    /** Projected balance by asset account at each month end, card payments and automatic transfers between own accounts. */
    accountBalances: AccountBalances;
    /** Per month (aligned with `months`): lowest total balance before the month's main income. */
    minBeforeIncome: MinBeforeIncome;
    /** Per month (aligned with `months`): lowest cash (non-card accounts) before the month's main income. */
    cashBeforeIncome: CashBeforeIncome;
    milestones: Milestones;
    /** Non-empty notes of the annotation scopes (most general first). Empty without `annotations`. */
    notes: ScopeNote[];
    /** Reminders visible today, by `dueDate` and then scope order. Empty without `annotations`. */
    reminders: ActiveReminder[];
    warnings: Warning[];
    meta: {
        today: string;
        horizonMonths: number;
        historyMonths: number;
        historyMonthsUsed: number;
        historyRange: {
            from: string;
            to: string;
        };
        rangeMode: RangeMode;
        ratesUsed: Record<string, RateUsed>;
        scenario: boolean;
    };
}
export declare const MAX_NOTE_LENGTH = 4000;
export declare const DEFAULT_REMINDER_LEAD_DAYS = 7;
/** A reminder of a scope (Base or a scenario). Exactly one of `date`, `itemId` or `seriesId`. */
export declare const ReminderSchema: z.ZodEffects<z.ZodObject<{
    id: z.ZodString;
    text: z.ZodString;
    /** Days before the due date from which the reminder is shown. */
    leadDays: z.ZodDefault<z.ZodNumber>;
    /** `YYYY-MM-DD` (due that day) or `YYYY-MM` (due the last day of the month, shown from the first day − leadDays). */
    date: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    /** Payment item: due on its `date`, shown until it is paid. */
    itemId: z.ZodOptional<z.ZodString>;
    /** Payment series: one reminder per unpaid occurrence. */
    seriesId: z.ZodOptional<z.ZodString>;
    dismissed: z.ZodOptional<z.ZodBoolean>;
    /** Series reminders: occurrences (item ids) dismissed one by one. */
    dismissedItemIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
}, "strip", z.ZodTypeAny, {
    id: string;
    text: string;
    leadDays: number;
    date?: string | undefined;
    itemId?: string | undefined;
    seriesId?: string | undefined;
    dismissed?: boolean | undefined;
    dismissedItemIds?: string[] | undefined;
}, {
    id: string;
    text: string;
    date?: string | undefined;
    leadDays?: number | undefined;
    itemId?: string | undefined;
    seriesId?: string | undefined;
    dismissed?: boolean | undefined;
    dismissedItemIds?: string[] | undefined;
}>, {
    id: string;
    text: string;
    leadDays: number;
    date?: string | undefined;
    itemId?: string | undefined;
    seriesId?: string | undefined;
    dismissed?: boolean | undefined;
    dismissedItemIds?: string[] | undefined;
}, {
    id: string;
    text: string;
    date?: string | undefined;
    leadDays?: number | undefined;
    itemId?: string | undefined;
    seriesId?: string | undefined;
    dismissed?: boolean | undefined;
    dismissedItemIds?: string[] | undefined;
}>;
export type Reminder = z.infer<typeof ReminderSchema>;
/** Notes and reminders of one scope, as passed to `computeProjection` (see `resolveAnnotationsChain`). */
export interface AnnotationScope {
    /** `'base'` or a scenario id. */
    scopeId: string;
    /** `'Base'` or the scenario name. */
    scopeName: string;
    note: string;
    reminders: Reminder[];
}
export interface ScopeNote {
    scopeId: string;
    scopeName: string;
    text: string;
}
export interface ActiveReminder {
    scopeId: string;
    scopeName: string;
    reminderId: string;
    text: string;
    dueDate: string;
    /** `dueDate − today` in days; negative when overdue. */
    daysLeft: number;
    /** Only item and series reminders can be overdue (date reminders close after their date). */
    overdue: boolean;
    itemId?: string;
    itemDescription?: string;
    /** Item amount in the primary currency (absent when there is no rate). */
    amount?: number;
}
