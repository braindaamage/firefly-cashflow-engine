import { z } from 'zod';
import type { ItemsOperation } from './items-ops.js';
import type { FireflyClient } from './load.js';
import type { CashflowConfig, Item, Milestones, ProjectionResult } from './schemas.js';
/** Firefly preference that stores the scenario index. */
export declare const SCENARIOS_PREFERENCE = "costExplorer.scenarios";
/** Prefix of the preference of each scenario (`costExplorer.scenario.<id>`). */
export declare const SCENARIO_PREFERENCE_PREFIX = "costExplorer.scenario.";
export declare const scenarioPreference: (id: string) => string;
declare const ScenarioEntrySchema: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    /** `'base'`, another scenario id, or null (empty origin). */
    basedOn: z.ZodNullable<z.ZodString>;
    createdAt: z.ZodEffects<z.ZodOptional<z.ZodNullable<z.ZodString>>, string, string | null | undefined>;
    updatedAt: z.ZodEffects<z.ZodOptional<z.ZodNullable<z.ZodString>>, string, string | null | undefined>;
}, "strip", z.ZodTypeAny, {
    id: string;
    createdAt: string;
    updatedAt: string;
    name: string;
    basedOn: string | null;
}, {
    id: string;
    name: string;
    basedOn: string | null;
    createdAt?: string | null | undefined;
    updatedAt?: string | null | undefined;
}>;
export type ScenarioEntry = z.infer<typeof ScenarioEntrySchema>;
export interface ScenarioIndex {
    version: 1;
    rev: number;
    updatedAt: string;
    scenarios: ScenarioEntry[];
}
export interface ScenarioDoc {
    version: 1;
    rev: number;
    updatedAt: string;
    upserts: Item[];
    removedIds: string[];
    modifiedIds?: string[];
}
/** Reads the scenario index; a missing preference gives an empty index (rev 0). */
export declare function readScenarioIndex(client: FireflyClient): Promise<ScenarioIndex>;
export interface CreateScenarioInput {
    name: string;
    /** `'base'`, an existing scenario id, or `'empty'`. */
    from: string;
    /** Optional explicit id (slug); derived from the name when absent. */
    id?: string;
}
export declare function createScenario(client: FireflyClient, input: CreateScenarioInput, options?: {
    now?: string;
}): Promise<ScenarioEntry>;
export declare function renameScenario(client: FireflyClient, id: string, name: string, options?: {
    now?: string;
}): Promise<ScenarioEntry>;
/** Removes the scenario from the index; refuses while other scenarios are based on it. */
export declare function deleteScenario(client: FireflyClient, id: string, options?: {
    now?: string;
}): Promise<void>;
export interface ResolvedScenarioItems {
    items: Item[];
    /**
     * Combined version: the sum of the revs of the base document (when the root is the base) and of every scenario
     * document in the chain. It changes whenever any of them changes. Use `docRev` for optimistic edits.
     */
    rev: number;
    /** `rev` of the requested document itself (the base items document, or the scenario document). */
    docRev: number;
    /** Latest `updatedAt` in the chain. */
    updatedAt: string;
    /** Ids from the requested one to its root; ends with `'base'` when the root is the base (an empty origin ends at a scenario). */
    origin: string[];
}
/**
 * Entries from the requested scenario to its root (validates that each exists and that there is no cycle).
 * `rootIsBase` = the root is based on Base (false for an empty origin). Not for `'base'`.
 */
export declare function scenarioChain(index: ScenarioIndex, id: string): {
    chain: ScenarioEntry[];
    rootIsBase: boolean;
};
/** Items of a scenario (or of `'base'`) with its origin chain applied. */
export declare function resolveScenarioItems(client: FireflyClient, id: string): Promise<ResolvedScenarioItems>;
/**
 * Applies an items operation to a scenario: runs `applyItemsOperation` on the
 * resolved items and stores only the diff against the origin.
 */
export declare function applyScenarioItemsOperation(client: FireflyClient, id: string, op: ItemsOperation, expectedRev: number, options?: {
    now?: string;
}): Promise<{
    doc: ScenarioDoc;
    removed: Item[];
}>;
export interface ScenarioDiff {
    basedOn: string | null;
    upserts: {
        item: Item;
        change: 'added' | 'modified';
    }[];
    removedIds: string[];
}
/** What the scenario changes with respect to its origin. */
export declare function scenarioDiff(client: FireflyClient, id: string): Promise<ScenarioDiff>;
export interface ScenarioComparisonRow {
    id: string;
    name: string;
    closingBalance: number[];
    minBeforeIncome: number[];
    worstMin: {
        value: number;
        month: string;
    };
    negativeMonths: number;
    /** Lowest cash (non-card accounts) before each month's income. */
    cashBeforeIncome: number[];
    worstCash: {
        value: number;
        month: string;
    };
    negativeCashMonths: number;
    milestones: Milestones;
    /** By debt id. */
    debtPayoff: Record<string, {
        label: string;
        payoffMonth: string | null;
    }>;
    fundBalanceAtEnd: number | null;
    diffVsBaseAtEnd: number;
}
/**
 * Side-by-side figures of several projections (base first). The fund account is
 * `accounts.fundAccountId ?? surplusAccountId` of `config` (null balance when absent).
 */
export declare function compareScenarios(base: {
    name: string;
    result: ProjectionResult;
}, others: {
    id: string;
    name: string;
    result: ProjectionResult;
}[], config?: CashflowConfig): ScenarioComparisonRow[];
export {};
