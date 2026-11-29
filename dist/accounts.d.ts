import type { AccountBalances, AccountInput, CashflowConfig, HistoryTransaction, MinBeforeIncome, CashBeforeIncome, Warning } from './schemas.js';
/** Id of the bucket that collects flows without a usable account. */
export declare const UNASSIGNED_ACCOUNT = "unassigned";
/**
 * A projected flow as counted in a cell of `values` (primary currency, positive).
 * `date` is already moved to `today` when the item is overdue.
 */
export type FlowEvent = {
    kind: 'income';
    idx: number;
    date: string;
    amount: number;
    accountId?: string | undefined;
} | {
    kind: 'bill';
    idx: number;
    date: string;
    amount: number;
    billId: string;
    billName?: string | undefined;
    itemAccountId?: string | undefined;
} | {
    kind: 'variable';
    idx: number;
    amount: number;
    category: string;
    itemAccountId?: string | undefined;
    splits?: {
        accountId: string;
        amount: number;
    }[] | undefined;
} | {
    kind: 'payment';
    idx: number;
    date: string;
    amount: number;
    accountId?: string | undefined;
}
/** One-off fee of a card installment plan, charged on the card on the pay day of month `idx` (new money). */
 | {
    kind: 'cardFee';
    idx: number;
    amount: number;
    cardAccountId: string;
};
export interface AccountBalancesInput {
    today: string;
    months: string[];
    /** Primary currency code. */
    primary: string;
    accounts: AccountInput[];
    transactions: HistoryTransaction[];
    config: CashflowConfig;
    flows: FlowEvent[];
    /** Principal of the pending card installments, by payment month (primary currency). Already in the card balance: only moves when it is paid. */
    installments?: {
        cardAccountId: string;
        month: string;
        amount: number;
    }[];
    /** Installments of the current month already paid (pay date before today), primary currency. Counted in the installment part of this month's payment; never projected again. */
    paidInstallments?: {
        cardAccountId: string;
        amount: number;
    }[];
    /** Transfers of the current month up to today (those to a card account are its actual payments). */
    currentMonthTransfers?: {
        destinationId: string | null;
        amount: number;
        currency: string;
        pcAmount: number | null;
    }[];
    /** Unrounded net per month (what the flows must add up to). */
    net: number[];
    /** Unrounded balance per month. */
    balance: number[];
    /** Current balance of an account in the primary currency (same formula as `startingBalance`). */
    accountPrimary: (a: AccountInput) => number;
    /** A history transaction in the primary currency, or null without rate. */
    txPrimary: (tx: HistoryTransaction) => number | null;
    /** Factor to the primary currency, or null without rate. */
    factorOf: (currency: string) => number | null;
    /** True for the withdrawals that feed the variable-spending history. */
    isHistoryVariable: (tx: HistoryTransaction) => boolean;
}
export interface AccountBalancesOutput {
    accountBalances: AccountBalances;
    minBeforeIncome: MinBeforeIncome;
    cashBeforeIncome: CashBeforeIncome;
    warnings: Warning[];
}
export declare function computeAccountBalances(input: AccountBalancesInput): AccountBalancesOutput;
