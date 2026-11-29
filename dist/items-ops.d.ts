import type { Item, ItemsDoc } from './schemas.js';
export type ItemsOperation = {
    op: 'upsert';
    item: Item;
} | {
    op: 'replaceSeries';
    seriesId: string;
    items: Item[];
} | {
    op: 'markPaid';
    id: string;
    journalIds: string[];
    paidAmount?: number;
} | {
    op: 'delete';
    id: string;
} | {
    op: 'deleteSeries';
    seriesId: string;
} | {
    op: 'archive';
    beforeDate: string;
};
export interface ItemsOperationResult {
    /** New document (same `rev`: `writeItems` bumps it when saving). */
    doc: ItemsDoc;
    /** Items removed by the operation (delete, deleteSeries, replaceSeries, archive). */
    removed: Item[];
}
export interface ItemsOperationOptions {
    /** ISO timestamp; when given, stamps `updatedAt` (and `createdAt` on new items) of touched items. */
    now?: string;
}
export declare class ItemNotFoundError extends Error {
    readonly id: string;
    constructor(id: string);
}
export declare class InvalidOperationError extends Error {
    constructor(message: string);
}
/**
 * Applies an operation to an items document. Pure: returns a new document and
 * never mutates the input. Throws `ItemNotFoundError` / `InvalidOperationError`.
 */
export declare function applyItemsOperation(doc: ItemsDoc, op: ItemsOperation, options?: ItemsOperationOptions): ItemsOperationResult;
