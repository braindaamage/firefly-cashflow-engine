import { z } from 'zod'
import { InvalidOperationError, ItemNotFoundError } from './items-ops.js'
import {
  DocumentTooLargeError,
  getPreference,
  InvalidDocumentError,
  putPreference,
  RevConflictError,
  serializedSize,
} from './load.js'
import type { FireflyClient } from './load.js'
import { readScenarioIndex, scenarioChain } from './scenarios.js'
import { MAX_ITEMS_BYTES, MAX_NOTE_LENGTH, ReminderSchema } from './schemas.js'
import type { AnnotationScope, Reminder } from './schemas.js'

// ─── Constants and types ──────────────────────────────────────────────────────

/** Prefix of the annotations preference of each scope (`costExplorer.annotations.<'base' | scenario id>`). */
export const ANNOTATIONS_PREFERENCE_PREFIX = 'costExplorer.annotations.'
export const annotationsPreference = (scopeId: string): string => `${ANNOTATIONS_PREFERENCE_PREFIX}${scopeId}`

/** Notes and reminders of one scope (Base or a scenario), stored apart from its items. */
export interface AnnotationsDoc {
  version: 1
  rev: number
  updatedAt: string
  note: string
  reminders: Reminder[]
}

export type AnnotationsOperation =
  | { op: 'setNote'; text: string }
  | { op: 'upsertReminder'; reminder: z.input<typeof ReminderSchema> }
  /** With `itemId` (series reminders only) dismisses that occurrence; without it, the whole reminder. */
  | { op: 'dismissReminder'; id: string; itemId?: string }
  | { op: 'deleteReminder'; id: string }

// Firefly turns '' into null: read empty strings back as ''.
const Nullish = z.string().nullable().optional().transform((v) => v ?? '')

const ReadSchema = z.object({
  version: z.literal(1),
  rev: z.number().int().nonnegative(),
  updatedAt: Nullish,
  note: Nullish,
  reminders: z
    .array(z.unknown())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
})

const WriteSchema = z
  .object({
    version: z.literal(1),
    rev: z.number().int().nonnegative(),
    updatedAt: z.string(),
    note: z.string().max(MAX_NOTE_LENGTH),
    reminders: z.array(ReminderSchema),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>()
    for (const r of doc.reminders) {
      if (seen.has(r.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate reminder id "${r.id}"` })
      seen.add(r.id)
    }
  })

const issues = (e: z.ZodError): string =>
  e.issues
    .slice(0, 10)
    .map((i) => `${i.path.join('.') || '(doc)'}: ${i.message}`)
    .join('; ')

// ─── Pure operations ──────────────────────────────────────────────────────────

/**
 * Applies an operation to an annotations document. Pure: returns a new document (same `rev`:
 * `writeAnnotations` bumps it) and never mutates the input. Throws `ItemNotFoundError` / `InvalidOperationError`.
 */
export function applyAnnotationsOperation(
  doc: AnnotationsDoc,
  op: AnnotationsOperation,
  options: { now?: string } = {},
): { doc: AnnotationsDoc } {
  let note = doc.note
  let reminders = [...doc.reminders]
  const find = (id: string): number => {
    const idx = reminders.findIndex((r) => r.id === id)
    if (idx < 0) throw new ItemNotFoundError(id)
    return idx
  }
  switch (op.op) {
    case 'setNote':
      if (typeof op.text !== 'string' || op.text.length > MAX_NOTE_LENGTH) {
        throw new InvalidOperationError(`The note must be a string of at most ${MAX_NOTE_LENGTH} characters`)
      }
      note = op.text
      break
    case 'upsertReminder': {
      const res = ReminderSchema.safeParse(op.reminder)
      if (!res.success) throw new InvalidOperationError(`Invalid reminder: ${issues(res.error)}`)
      const idx = reminders.findIndex((r) => r.id === res.data.id)
      if (idx >= 0) reminders[idx] = res.data
      else reminders.push(res.data)
      break
    }
    case 'dismissReminder': {
      const idx = find(op.id)
      const r = reminders[idx]!
      if (op.itemId === undefined) reminders[idx] = { ...r, dismissed: true }
      else if (r.seriesId === undefined) {
        throw new InvalidOperationError(`Reminder "${r.id}" is not a series reminder: dismiss it without itemId`)
      } else reminders[idx] = { ...r, dismissedItemIds: [...new Set([...(r.dismissedItemIds ?? []), op.itemId])] }
      break
    }
    case 'deleteReminder':
      reminders.splice(find(op.id), 1)
      break
    default: {
      const never: never = op
      throw new InvalidOperationError(`Unknown operation ${JSON.stringify(never)}`)
    }
  }
  return { doc: { ...doc, note, reminders, ...(options.now ? { updatedAt: options.now } : {}) } }
}

// ─── Storage ──────────────────────────────────────────────────────────────────

/** Reads the annotations of a scope. Missing → rev 0, empty. Lenient: invalid or repeated reminders are dropped one by one. */
export async function readAnnotations(client: FireflyClient, scopeId: string): Promise<AnnotationsDoc> {
  const name = annotationsPreference(scopeId)
  const raw = await getPreference(client, name)
  if (raw === null) return { version: 1, rev: 0, updatedAt: '', note: '', reminders: [] }
  const res = ReadSchema.safeParse(raw)
  if (!res.success) throw new InvalidDocumentError(`Invalid ${name} document: ${issues(res.error)}`)
  const seen = new Set<string>()
  const reminders: Reminder[] = []
  for (const r of res.data.reminders) {
    const p = ReminderSchema.safeParse(r)
    if (!p.success || seen.has(p.data.id)) continue
    seen.add(p.data.id)
    reminders.push(p.data)
  }
  return { ...res.data, reminders }
}

async function writeDoc(
  client: FireflyClient,
  scopeId: string,
  doc: Pick<AnnotationsDoc, 'note' | 'reminders'>,
  expectedRev: number,
  now?: string,
): Promise<AnnotationsDoc> {
  const current = await readAnnotations(client, scopeId)
  if (current.rev !== expectedRev) throw new RevConflictError(expectedRev, current.rev)
  const name = annotationsPreference(scopeId)
  const res = WriteSchema.safeParse({
    version: 1,
    rev: expectedRev + 1,
    updatedAt: now ?? new Date().toISOString(),
    note: doc.note,
    reminders: doc.reminders,
  })
  if (!res.success) throw new InvalidDocumentError(`Invalid ${name} document: ${issues(res.error)}`)
  const bytes = serializedSize(res.data)
  if (bytes > MAX_ITEMS_BYTES) throw new DocumentTooLargeError(bytes)
  await putPreference(client, name, res.data)
  return res.data
}

/**
 * Saves the annotations of `'base'` or an existing scenario with `rev = expectedRev + 1`;
 * throws `RevConflictError` if the stored rev is no longer `expectedRev`.
 */
export async function writeAnnotations(
  client: FireflyClient,
  scopeId: string,
  doc: Pick<AnnotationsDoc, 'note' | 'reminders'>,
  expectedRev: number,
  options: { now?: string } = {},
): Promise<AnnotationsDoc> {
  if (scopeId !== 'base') scenarioChain(await readScenarioIndex(client), scopeId)
  return writeDoc(client, scopeId, doc, expectedRev, options.now)
}

/** Empties the annotations of a scope (preferences cannot be deleted); does nothing when there are none. */
export async function clearAnnotations(client: FireflyClient, scopeId: string, now?: string): Promise<void> {
  const old = await readAnnotations(client, scopeId)
  if (old.note === '' && old.reminders.length === 0) return
  await writeDoc(client, scopeId, { note: '', reminders: [] }, old.rev, now)
}

/**
 * Annotations a scenario sees: those of every scope in its chain, most general first
 * (Base when the root is based on Base, …, the scenario itself last). `'base'` sees only Base.
 */
export async function resolveAnnotationsChain(client: FireflyClient, scenarioId: string): Promise<AnnotationScope[]> {
  const scopes: { scopeId: string; scopeName: string }[] = []
  if (scenarioId === 'base') scopes.push({ scopeId: 'base', scopeName: 'Base' })
  else {
    const { chain, rootIsBase } = scenarioChain(await readScenarioIndex(client), scenarioId)
    if (rootIsBase) scopes.push({ scopeId: 'base', scopeName: 'Base' })
    for (const e of [...chain].reverse()) scopes.push({ scopeId: e.id, scopeName: e.name })
  }
  return Promise.all(
    scopes.map(async (s) => {
      const doc = await readAnnotations(client, s.scopeId)
      return { ...s, note: doc.note, reminders: doc.reminders }
    }),
  )
}
