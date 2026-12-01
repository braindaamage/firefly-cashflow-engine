import type { AccountInput, BillInput, BudgetInput, BudgetRuleInput, CashflowConfig, CurrentMonthTransfer, HistoryTransaction, Item, ItemsDoc, ProjectionData } from './schemas.js';
/** Minimal response shape used by the engine (compatible with the WHATWG `Response`). */
export interface FetchResponseLike {
    ok: boolean;
    status: number;
    statusText: string;
    json(): Promise<unknown>;
    text(): Promise<string>;
}
/** Minimal `fetch` signature (compatible with the global `fetch` of Node ≥ 22 and browsers). */
export type FetchLike = (url: string, init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
}) => Promise<FetchResponseLike>;
export interface FireflyClientOptions {
    /** Firefly III base URL, without `/api/v1`. */
    baseUrl: string;
    /** Personal access token. */
    token: string;
    /** Injected `fetch`; defaults to `globalThis.fetch`. */
    fetch?: FetchLike;
}
export declare class FireflyApiError extends Error {
    readonly status: number;
    readonly path: string;
    constructor(message: string, status: number, path: string);
}
export interface FireflyClient {
    get<T = unknown>(path: string): Promise<T>;
    /** GETs every page (`limit=500`) and concatenates `data`. */
    getAll<T = unknown>(path: string): Promise<T[]>;
    put<T = unknown>(path: string, body: unknown): Promise<T>;
    post<T = unknown>(path: string, body: unknown): Promise<T>;
}
export declare function createFireflyClient(options: FireflyClientOptions): FireflyClient;
export declare function getPreference(client: FireflyClient, name: string): Promise<unknown | null>;
export declare function putPreference(client: FireflyClient, name: string, data: unknown): Promise<void>;
export declare class InvalidDocumentError extends Error {
    constructor(message: string);
}
export declare class RevConflictError extends Error {
    readonly expectedRev: number;
    readonly currentRev: number;
    constructor(expectedRev: number, currentRev: number);
}
export declare class DocumentTooLargeError extends Error {
    readonly bytes: number;
    readonly limit: number;
    constructor(bytes: number, limit?: number);
}
/** Reads the items document; returns an empty document (rev 0) when the preference does not exist. */
export declare function readItems(client: FireflyClient): Promise<ItemsDoc>;
/** UTF-8 size of the serialized document. */
export declare function serializedSize(doc: unknown): number;
/**
 * Saves the items document with optimistic concurrency: throws
 * `RevConflictError` if the stored rev is not `expectedRev`, validates, checks
 * the size limit and saves with `rev = expectedRev + 1`.
 */
export declare function writeItems(client: FireflyClient, doc: ItemsDoc, expectedRev: number, options?: {
    now?: string;
}): Promise<ItemsDoc>;
/** Reads the configuration tolerantly (defaults for missing fields or a missing preference). */
export declare function readConfig(client: FireflyClient): Promise<CashflowConfig>;
/** Validates (strictly) and saves the configuration. */
export declare function writeConfig(client: FireflyClient, config: CashflowConfig): Promise<CashflowConfig>;
interface Resource<A> {
    id: string;
    attributes: A;
}
type AccountRaw = Resource<{
    name: string;
    active?: boolean;
    account_role?: string | null;
    currency_code?: string | null;
    current_balance?: string | null;
    pc_current_balance?: string | null;
    liability_type?: string | null;
}>;
type BillRaw = Resource<{
    name: string;
    active?: boolean;
    currency_code?: string | null;
    amount_min?: string | null;
    amount_max?: string | null;
    pc_amount_min?: string | null;
    pc_amount_max?: string | null;
    date?: string | null;
    repeat_freq?: string | null;
    skip?: number | string | null;
    end_date?: string | null;
    extension_date?: string | null;
    paid_dates?: {
        date?: string | null;
    }[] | null;
}>;
interface SplitRaw {
    transaction_journal_id?: string | number | null;
    type: string;
    date: string;
    amount: string;
    currency_code?: string | null;
    pc_amount?: string | null;
    description?: string | null;
    category_name?: string | null;
    budget_id?: string | number | null;
    budget_name?: string | null;
    bill_id?: string | number | null;
    source_id?: string | number | null;
    source_type?: string | null;
    destination_id?: string | number | null;
    destination_type?: string | null;
}
type TransactionGroupRaw = Resource<{
    transactions?: SplitRaw[];
}>;
type BudgetRaw = Resource<{
    name: string;
    active?: boolean;
    auto_budget_type?: string | null;
    auto_budget_amount?: string | number | null;
    auto_budget_period?: string | null;
    currency_code?: string | null;
}>;
type BudgetLimitRaw = Resource<{
    start: string;
    end: string;
    amount: string | number;
    currency_code?: string | null;
}>;
interface RuleTriggerRaw {
    type: string;
    value?: string | null;
    active?: boolean;
    prohibited?: boolean;
}
interface RuleActionRaw {
    type: string;
    value?: string | null;
    active?: boolean;
}
type RuleRaw = Resource<{
    active?: boolean;
    triggers?: RuleTriggerRaw[];
    actions?: RuleActionRaw[];
}>;
export declare function mapAccount(raw: AccountRaw, type: 'asset' | 'liabilities', primary: string): AccountInput;
export declare function mapBill(raw: BillRaw, primary: string): BillInput;
/** Flattens the splits of transaction groups into history transactions. */
export declare function flattenTransactions(groups: TransactionGroupRaw[], primary: string): HistoryTransaction[];
export declare function mapBudget(raw: BudgetRaw, limits: BudgetLimitRaw[], primary: string): BudgetInput;
/** Rules with an active `set_budget` action and active, non-prohibited `category_is` triggers (others are dropped). */
export declare function mapBudgetRules(raws: RuleRaw[]): BudgetRuleInput[];
/** Flattens the splits of transaction groups into transfers (other split types are ignored). */
export declare function flattenTransfers(groups: TransactionGroupRaw[], primary: string): CurrentMonthTransfer[];
export interface LoadOptions {
    baseUrl: string;
    token: string;
    fetch?: FetchLike;
    /** `YYYY-MM-DD`; defaults to the host's local date (always pass it). */
    today?: string;
    /** Configuration to use instead of the stored `costExplorer.cashflow` preference. */
    config?: CashflowConfig;
    /** Saved scenario whose resolved items replace the base items document (default `'base'`). */
    scenario?: string;
    /**
     * Scenario items (not stored). Only used to discover the currencies whose
     * exchange rate must be loaded; they are not added to the result.
     */
    extraItems?: Item[];
}
/** Loads everything `computeProjection` needs from the Firefly III API. */
export declare function loadProjectionData(options: LoadOptions): Promise<ProjectionData>;
export {};
