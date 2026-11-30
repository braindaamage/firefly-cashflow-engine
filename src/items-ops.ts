import { ItemSchema, ItemsDocSchema } from './schemas.js'
import type { Item, ItemsDoc, PaymentItem } from './schemas.js'

export type ItemsOperation =
  | { op: 'upsert'; item: Item }
  | { op: 'replaceSeries'; seriesId: string; items: Item[] }
  | { op: 'markPaid'; id: string; journalIds: string[]; paidAmount?: number }
  | { op: 'delete'; id: string }
  | { op: 'deleteSeries'; seriesId: string }
  | { op: 'archive'; beforeDate: string }

export interface ItemsOperationResult {
  /** New document (same `rev`: `writeItems` bumps it when saving). */
  doc: ItemsDoc
  /** Items removed by the operation (delete, deleteSeries, replaceSeries, archive). */
  removed: Item[]
}

export interface ItemsOperationOptions {
  /** ISO timestamp; when given, stamps `updatedAt` (and `createdAt` on new items) of touched items. */
  now?: string
}

export class ItemNotFoundError extends Error {
  constructor(public readonly id: string) {
    super(`Item "${id}" does not exist`)
    this.name = 'ItemNotFoundError'
  }
}

export class InvalidOperationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidOperationError'
  }
}

function validateItem(raw: unknown): Item {
  const res = ItemSchema.safeParse(raw)
  if (!res.success) {
    const detail = res.error.issues.map((i) => `${i.path.join('.') || '(item)'}: ${i.message}`).join('; ')
    throw new InvalidOperationError(`Invalid item: ${detail}`)
  }
  return res.data as Item
}

function stamp<T extends Item>(item: T, now: string | undefined, isNew: boolean): T {
  if (!now) return item
  return { ...item, ...(isNew && !item.createdAt ? { createdAt: now } : {}), updatedAt: now }
}

const inSeries = (item: Item, seriesId: string): boolean => item.kind === 'payment' && item.series?.id === seriesId

/**
 * Applies an operation to an items document. Pure: returns a new document and
 * never mutates the input. Throws `ItemNotFoundError` / `InvalidOperationError`.
 */
export function applyItemsOperation(
  doc: ItemsDoc,
  op: ItemsOperation,
  options: ItemsOperationOptions = {},
): ItemsOperationResult {
  const { now } = options
  let items = [...doc.items]
  let removed: Item[] = []

  switch (op.op) {
    case 'upsert': {
      const item = validateItem(op.item)
      const idx = items.findIndex((i) => i.id === item.id)
      if (idx >= 0) {
        const prev = items[idx]!
        items[idx] = stamp({ ...item, ...(prev.createdAt && !item.createdAt ? { createdAt: prev.createdAt } : {}) }, now, false)
      } else {
        items.push(stamp(item, now, true))
      }
      break
    }
    case 'replaceSeries': {
      const fresh = op.items.map(validateItem)
      for (const it of fresh) {
        if (!inSeries(it, op.seriesId)) {
          throw new InvalidOperationError(`Item "${it.id}" must be a payment with series.id "${op.seriesId}"`)
        }
      }
      const firstIdx = items.findIndex((i) => inSeries(i, op.seriesId))
      removed = items.filter((i) => inSeries(i, op.seriesId))
      const kept = items.filter((i) => !inSeries(i, op.seriesId))
      const keptIds = new Set(kept.map((i) => i.id))
      for (const it of fresh) {
        if (keptIds.has(it.id)) throw new InvalidOperationError(`Item id "${it.id}" is already used outside the series`)
      }
      const oldById = new Map(removed.map((i) => [i.id, i]))
      const stamped = fresh.map((it) => {
        const prev = oldById.get(it.id)
        const withCreated = prev?.createdAt && !it.createdAt ? { ...it, createdAt: prev.createdAt } : it
        return stamp(withCreated, now, !prev)
      })
      const insertAt = firstIdx < 0 ? kept.length : items.slice(0, firstIdx).filter((i) => !inSeries(i, op.seriesId)).length
      items = [...kept.slice(0, insertAt), ...stamped, ...kept.slice(insertAt)]
      break
    }
    case 'markPaid': {
      const idx = items.findIndex((i) => i.id === op.id)
      if (idx < 0) throw new ItemNotFoundError(op.id)
      const item = items[idx]!
      if (op.paidAmount !== undefined && !(op.paidAmount > 0)) {
        throw new InvalidOperationError('paidAmount must be > 0')
      }
      if (item.kind === 'payment') {
        const journals = [...new Set([...(item.paidJournals ?? []), ...op.journalIds])]
        const next: PaymentItem = { ...item, paidJournals: journals }
        if (op.paidAmount !== undefined && op.paidAmount < item.amount) {
          next.status = 'partial'
          next.paidAmount = op.paidAmount
        } else {
          next.status = 'paid'
          if (op.paidAmount !== undefined) next.paidAmount = op.paidAmount
          else delete next.paidAmount
        }
        items[idx] = stamp(validateItem(next) as PaymentItem, now, false)
      } else if (item.kind === 'income') {
        if (op.paidAmount !== undefined && op.paidAmount < item.amount) {
          throw new InvalidOperationError('Income cannot be partially paid')
        }
        const journals = [...new Set([...(item.paidJournals ?? []), ...op.journalIds])]
        // A repeating income only collects the deposits (each one marks an occurrence received); its status stays.
        items[idx] = stamp(item.repeat ? { ...item, paidJournals: journals } : { ...item, status: 'paid', paidJournals: journals }, now, false)
      } else {
        throw new InvalidOperationError(`Item "${item.id}" (${item.kind}) cannot be marked as paid`)
      }
      break
    }
    case 'delete': {
      const idx = items.findIndex((i) => i.id === op.id)
      if (idx < 0) throw new ItemNotFoundError(op.id)
      removed = items.splice(idx, 1)
      break
    }
    case 'deleteSeries': {
      removed = items.filter((i) => inSeries(i, op.seriesId))
      items = items.filter((i) => !inSeries(i, op.seriesId))
      break
    }
    case 'archive': {
      const isArchivable = (i: Item): boolean =>
        (i.kind === 'payment' || i.kind === 'income') && i.status === 'paid' && i.date < op.beforeDate
      removed = items.filter(isArchivable)
      items = items.filter((i) => !isArchivable(i))
      break
    }
    default: {
      const never: never = op
      throw new InvalidOperationError(`Unknown operation ${JSON.stringify(never)}`)
    }
  }

  const res = ItemsDocSchema.safeParse({ ...doc, items })
  if (!res.success) {
    throw new InvalidOperationError(res.error.issues.map((i) => i.message).join('; '))
  }
  return { doc: res.data as ItemsDoc, removed }
}
