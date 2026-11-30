import type { AnnotationScope, BillInput, CashflowConfig, IncomeItem, Item, ProjectionData, ProjectionResult, Milestones, Range, RangeMode, ScheduleEntryLike } from './schemas.js';
export interface ComputeInput {
    /** `YYYY-MM-DD`. */
    today: string;
    data: ProjectionData;
    config: CashflowConfig;
    items: Item[];
    scenarioItems?: Item[];
    horizonMonths?: number;
    rangeMode?: RangeMode;
    /** Notes and reminders of the scope chain, most general first (see `resolveAnnotationsChain`). */
    annotations?: AnnotationScope[];
}
/** Rounds to 2 decimals (half away from zero), normalising −0 to 0. */
export declare function round2(x: number): number;
export declare function median(xs: number[]): number;
/** Picks the main figure of an amount with an optional range according to `mode`. */
export declare function pickRange(amount: number, range: Range | undefined, mode: RangeMode): number;
/**
 * Merges scenario items into the stored ones: same `id` replaces (keeping the
 * position), the rest is appended.
 */
export declare function mergeScenario(items: Item[], scenarioItems?: Item[]): Item[];
/**
 * All occurrences of a bill between `from` and `to` (both inclusive), also
 * bounded by `endDate`. Monthly-or-longer periods keep the day of `startDate`,
 * clamped to the end of shorter months without carrying the clamp over.
 * Unknown frequencies yield no occurrences.
 */
export declare function billOccurrences(bill: Pick<BillInput, 'startDate' | 'repeatFreq' | 'skip' | 'endDate'>, from: string, to: string): string[];
/**
 * Occurrences of a repeating income from `date` every 1/3/12 months up to `to` (inclusive).
 * With `repeat.day: 'lastBusinessDay'` each period's month (still counted from the month of
 * `date`) is mapped to its last business day (Mon–Fri, not in `options.holidays`); `until`
 * and the `from`/`to` window then apply to the mapped date.
 */
export declare function incomeOccurrences(item: IncomeItem, from: string, to: string, options?: {
    holidays?: readonly string[];
}): string[];
/** The schedule entry covering `month` (YYYY-MM), if any; an entry without `to` is open-ended. */
export declare function scheduleEntryFor<E extends ScheduleEntryLike>(schedule: readonly E[] | undefined, month: string): E | undefined;
/** Key dates derived from the other fields of a projection result. */
export declare function computeMilestones(result: Pick<ProjectionResult, 'months' | 'net' | 'debts' | 'minBeforeIncome' | 'cashBeforeIncome'>): Milestones;
export declare function computeProjection(input: ComputeInput): ProjectionResult;
/**
 * Readable label for a series whose items have different descriptions
 * ("M100 Renta 2025 - cuota 4/12", "… cuota 5/12" → "M100 Renta 2025").
 * Returns null when the common part is too short to be useful.
 */
export declare function seriesLabel(descriptions: string[]): string | null;
