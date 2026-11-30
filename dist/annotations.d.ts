import { z } from 'zod';
import type { FireflyClient } from './load.js';
import { ReminderSchema } from './schemas.js';
import type { AnnotationScope, Reminder } from './schemas.js';
/** Prefix of the annotations preference of each scope (`costExplorer.annotations.<'base' | scenario id>`). */
export declare const ANNOTATIONS_PREFERENCE_PREFIX = "costExplorer.annotations.";
export declare const annotationsPreference: (scopeId: string) => string;
/** Notes and reminders of one scope (Base or a scenario), stored apart from its items. */
export interface AnnotationsDoc {
    version: 1;
    rev: number;
    updatedAt: string;
    note: string;
    reminders: Reminder[];
}
export type AnnotationsOperation = {
    op: 'setNote';
    text: string;
} | {
    op: 'upsertReminder';
    reminder: z.input<typeof ReminderSchema>;
}
/** With `itemId` (series reminders only) dismisses that occurrence; without it, the whole reminder. */
 | {
    op: 'dismissReminder';
    id: string;
    itemId?: string;
} | {
    op: 'deleteReminder';
    id: string;
};
/**
 * Applies an operation to an annotations document. Pure: returns a new document (same `rev`:
 * `writeAnnotations` bumps it) and never mutates the input. Throws `ItemNotFoundError` / `InvalidOperationError`.
 */
export declare function applyAnnotationsOperation(doc: AnnotationsDoc, op: AnnotationsOperation, options?: {
    now?: string;
}): {
    doc: AnnotationsDoc;
};
/** Reads the annotations of a scope. Missing → rev 0, empty. Lenient: invalid or repeated reminders are dropped one by one. */
export declare function readAnnotations(client: FireflyClient, scopeId: string): Promise<AnnotationsDoc>;
/**
 * Saves the annotations of `'base'` or an existing scenario with `rev = expectedRev + 1`;
 * throws `RevConflictError` if the stored rev is no longer `expectedRev`.
 */
export declare function writeAnnotations(client: FireflyClient, scopeId: string, doc: Pick<AnnotationsDoc, 'note' | 'reminders'>, expectedRev: number, options?: {
    now?: string;
}): Promise<AnnotationsDoc>;
/** Empties the annotations of a scope (preferences cannot be deleted); does nothing when there are none. */
export declare function clearAnnotations(client: FireflyClient, scopeId: string, now?: string): Promise<void>;
/**
 * Annotations a scenario sees: those of every scope in its chain, most general first
 * (Base when the root is based on Base, …, the scenario itself last). `'base'` sees only Base.
 */
export declare function resolveAnnotationsChain(client: FireflyClient, scenarioId: string): Promise<AnnotationScope[]>;
