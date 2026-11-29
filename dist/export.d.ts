import type { ItemsDoc } from './schemas.js';
export type ExportFormat = 'json' | 'markdown';
/** Exports the items document as JSON (the document as is) or Markdown (one table per kind, by date). */
export declare function exportItems(doc: ItemsDoc, format: ExportFormat): string;
