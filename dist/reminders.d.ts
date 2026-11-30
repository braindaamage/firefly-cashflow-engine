import type { ActiveReminder, AnnotationScope, Item, ScopeNote, Warning } from './schemas.js';
/**
 * Notes and reminders visible on `today` for a chain of annotation scopes (most general first).
 * Pure; `factorOf` converts a currency to the primary one (null when there is no rate).
 */
export declare function activeAnnotations(scopes: AnnotationScope[], items: Item[], today: string, factorOf: (currency: string) => number | null): {
    notes: ScopeNote[];
    reminders: ActiveReminder[];
    warnings: Warning[];
};
