import { z } from 'zod'
import { round2 } from './compute.js'
import { clearAnnotations } from './annotations.js'
import { applyItemsOperation, InvalidOperationError } from './items-ops.js'
import type { ItemsOperation } from './items-ops.js'
import {
  DocumentTooLargeError,
  getPreference,
  InvalidDocumentError,
  putPreference,
  readItems,
  RevConflictError,
  serializedSize,
} from './load.js'
import type { FireflyClient } from './load.js'
import { ItemIdSchema, ItemSchema, MAX_ITEMS_BYTES } from './schemas.js'
import type { CashflowConfig, Item, Milestones, ProjectionResult } from './schemas.js'

// ─── Constants and types ──────────────────────────────────────────────────────

/** Firefly preference that stores the scenario index. */
export const SCENARIOS_PREFERENCE = 'costExplorer.scenarios'
/** Prefix of the preference of each scenario (`costExplorer.scenario.<id>`). */
export const SCENARIO_PREFERENCE_PREFIX = 'costExplorer.scenario.'
export const scenarioPreference = (id: string): string => `${SCENARIO_PREFERENCE_PREFIX}${id}`

const RESERVED_IDS = ['base', 'empty']

const IsoSchema = z.string().nullable().optional().transform((v) => v ?? '')

const ScenarioEntrySchema = z.object({
  id: ItemIdSchema,
  name: z.string().min(1).max(80),
  /** `'base'`, another scenario id, or null (empty origin). */
  basedOn: z.string().nullable(),
  createdAt: IsoSchema,
  updatedAt: IsoSchema,
})
export type ScenarioEntry = z.infer<typeof ScenarioEntrySchema>

const ScenarioIndexSchema = z.object({
  version: z.literal(1),
  rev: z.number().int().nonnegative(),
  updatedAt: IsoSchema,
  scenarios: z.array(z.unknown()),
})
export interface ScenarioIndex {
  version: 1
  rev: number
  updatedAt: string
  scenarios: ScenarioEntry[]
}

/** Lenient read: drops entries that are invalid, use a reserved id or repeat an id. */
function cleanEntries(raw: unknown[]): ScenarioEntry[] {
  const seen = new Set<string>(RESERVED_IDS)
  const out: ScenarioEntry[] = []
  for (const r of raw) {
    const e = ScenarioEntrySchema.safeParse(r)
    if (!e.success || seen.has(e.data.id)) continue
    seen.add(e.data.id)
    out.push(e.data)
  }
  return out
}

const ScenarioDocSchema = z
  .object({
    version: z.literal(1),
    rev: z.number().int().nonnegative(),
    updatedAt: IsoSchema,
    upserts: z.array(ItemSchema),
    removedIds: z.array(z.string()),
    /** Ids of `upserts` that replaced an origin item when written (the rest were added). Absent in old documents. */
    modifiedIds: z.array(z.string()).optional(),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>()
    for (const i of doc.upserts) {
      if (seen.has(i.id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate item id "${i.id}"` })
      seen.add(i.id)
    }
  })
export interface ScenarioDoc {
  version: 1
  rev: number
  updatedAt: string
  upserts: Item[]
  removedIds: string[]
  modifiedIds?: string[]
}

function parseDoc<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, raw: unknown, name: string): T {
  const res = schema.safeParse(raw)
  if (!res.success) {
    const detail = res.error.issues
      .slice(0, 10)
      .map((i) => `${i.path.join('.') || '(doc)'}: ${i.message}`)
      .join('; ')
    throw new InvalidDocumentError(`Invalid ${name} document: ${detail}`)
  }
  return res.data
}

// ─── Storage ──────────────────────────────────────────────────────────────────

/** Reads the scenario index; a missing preference gives an empty index (rev 0). */
export async function readScenarioIndex(client: FireflyClient): Promise<ScenarioIndex> {
  const raw = await getPreference(client, SCENARIOS_PREFERENCE)
  if (raw === null) return { version: 1, rev: 0, updatedAt: '', scenarios: [] }
  const doc = parseDoc(ScenarioIndexSchema, raw, SCENARIOS_PREFERENCE)
  return { ...doc, scenarios: cleanEntries(doc.scenarios) }
}

/** Saves the index with `rev = index.rev + 1`; throws `RevConflictError` if the stored rev is no longer `index.rev`. */
async function writeIndex(client: FireflyClient, index: ScenarioIndex, now?: string): Promise<ScenarioIndex> {
  const current = await readScenarioIndex(client)
  if (current.rev !== index.rev) throw new RevConflictError(index.rev, current.rev)
  const next: ScenarioIndex = {
    version: 1,
    rev: index.rev + 1,
    updatedAt: now ?? new Date().toISOString(),
    scenarios: index.scenarios,
  }
  await putPreference(client, SCENARIOS_PREFERENCE, next)
  return next
}

/** Runs an index change, retrying (up to 3 attempts, re-reading and re-checking everything) on a rev conflict. */
async function withIndex<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (!(err instanceof RevConflictError) || attempt >= 3) throw err
    }
  }
}

async function readScenarioDoc(client: FireflyClient, id: string): Promise<ScenarioDoc> {
  const name = scenarioPreference(id)
  const raw = await getPreference(client, name)
  if (raw === null) return { version: 1, rev: 0, updatedAt: '', upserts: [], removedIds: [] }
  return parseDoc(ScenarioDocSchema, raw, name) as ScenarioDoc
}

async function writeScenarioDoc(
  client: FireflyClient,
  id: string,
  diff: { upserts: Item[]; removedIds: string[]; modifiedIds?: string[] },
  expectedRev: number,
  now?: string,
): Promise<ScenarioDoc> {
  const current = await readScenarioDoc(client, id)
  if (current.rev !== expectedRev) throw new RevConflictError(expectedRev, current.rev)
  const name = scenarioPreference(id)
  const next = parseDoc(
    ScenarioDocSchema,
    { version: 1, rev: expectedRev + 1, updatedAt: now ?? new Date().toISOString(), ...diff },
    name,
  ) as ScenarioDoc
  const bytes = serializedSize(next)
  if (bytes > MAX_ITEMS_BYTES) throw new DocumentTooLargeError(bytes)
  await putPreference(client, name, next)
  return next
}

function findEntry(index: ScenarioIndex, id: string): ScenarioEntry {
  const e = index.scenarios.find((s) => s.id === id)
  if (!e) throw new InvalidOperationError(`Scenario "${id}" does not exist`)
  return e
}

function slugify(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70)
    .replace(/-+$/g, '')
  return s || 'scenario'
}

// ─── Index operations ─────────────────────────────────────────────────────────

export interface CreateScenarioInput {
  name: string
  /** `'base'`, an existing scenario id, or `'empty'`. */
  from: string
  /** Optional explicit id (slug); derived from the name when absent. */
  id?: string
}

export async function createScenario(
  client: FireflyClient,
  input: CreateScenarioInput,
  options: { now?: string } = {},
): Promise<ScenarioEntry> {
  return withIndex(() => createOnce(client, input, options.now ?? new Date().toISOString()))
}

async function createOnce(client: FireflyClient, input: CreateScenarioInput, now: string): Promise<ScenarioEntry> {
  const index = await readScenarioIndex(client)
  const taken = new Set([...index.scenarios.map((s) => s.id), ...RESERVED_IDS])
  let id: string
  if (input.id !== undefined) {
    id = ItemIdSchema.parse(input.id)
    if (taken.has(id)) throw new InvalidOperationError(`Scenario id "${id}" is already in use or reserved`)
  } else {
    const root = slugify(input.name)
    id = root
    for (let n = 2; taken.has(id); n++) id = `${root}-${n}`
  }
  let basedOn: string | null
  if (input.from === 'empty') basedOn = null
  else if (input.from === 'base') basedOn = 'base'
  else basedOn = findEntry(index, input.from).id
  const entry = ScenarioEntrySchema.parse({ id, name: input.name, basedOn, createdAt: now, updatedAt: now })
  // A previous scenario with the same id may have left its document behind: start from a clean diff.
  const old = await readScenarioDoc(client, id)
  await writeScenarioDoc(client, id, { upserts: [], removedIds: [] }, old.rev, now)
  await writeIndex(client, { ...index, scenarios: [...index.scenarios, entry] }, now)
  return entry
}

export async function renameScenario(
  client: FireflyClient,
  id: string,
  name: string,
  options: { now?: string } = {},
): Promise<ScenarioEntry> {
  const now = options.now ?? new Date().toISOString()
  return withIndex(async () => {
    const index = await readScenarioIndex(client)
    const entry = ScenarioEntrySchema.parse({ ...findEntry(index, id), name, updatedAt: now })
    await writeIndex(client, { ...index, scenarios: index.scenarios.map((s) => (s.id === id ? entry : s)) }, now)
    return entry
  })
}

/** Removes the scenario from the index; refuses while other scenarios are based on it. */
export async function deleteScenario(client: FireflyClient, id: string, options: { now?: string } = {}): Promise<void> {
  await withIndex(async () => {
    const index = await readScenarioIndex(client)
    findEntry(index, id)
    const dependents = index.scenarios.filter((s) => s.basedOn === id).map((s) => s.id)
    if (dependents.length > 0) {
      throw new InvalidOperationError(
        `Scenario "${id}" cannot be deleted: scenarios based on it: ${dependents.join(', ')}. Delete or rebase them first`,
      )
    }
    await writeIndex(client, { ...index, scenarios: index.scenarios.filter((s) => s.id !== id) }, options.now)
  })
  // Preferences cannot be deleted: leave an empty diff and empty annotations behind.
  const old = await readScenarioDoc(client, id)
  await writeScenarioDoc(client, id, { upserts: [], removedIds: [] }, old.rev, options.now)
  await clearAnnotations(client, id, options.now)
}

// ─── Resolution ───────────────────────────────────────────────────────────────

export interface ResolvedScenarioItems {
  items: Item[]
  /**
   * Combined version: the sum of the revs of the base document (when the root is the base) and of every scenario
   * document in the chain. It changes whenever any of them changes. Use `docRev` for optimistic edits.
   */
  rev: number
  /** `rev` of the requested document itself (the base items document, or the scenario document). */
  docRev: number
  /** Latest `updatedAt` in the chain. */
  updatedAt: string
  /** Ids from the requested one to its root; ends with `'base'` when the root is the base (an empty origin ends at a scenario). */
  origin: string[]
}

const PAID_FIELDS = ['status', 'paidJournals', 'paidAmount'] as const
const isSettled = (i: Item | undefined): boolean => i !== undefined && 'status' in i && (i.status === 'paid' || i.status === 'partial')

/** Copies the paid-state fields of the origin item over a scenario item (Base's `markPaid` wins). */
function withOriginPaidState(item: Item, origin: Item): Item {
  if (!isSettled(origin)) return item
  const out = { ...item } as Record<string, unknown>
  for (const f of PAID_FIELDS) {
    if (f in origin) out[f] = (origin as unknown as Record<string, unknown>)[f]
    else delete out[f]
  }
  return out as unknown as Item
}

/** Applies a scenario diff to its origin items. `applied` lists the upserts that took effect. */
function applyDiff(
  origin: Item[],
  doc: Pick<ScenarioDoc, 'upserts' | 'removedIds' | 'modifiedIds'>,
): { items: Item[]; applied: { item: Item; change: 'added' | 'modified' }[] } {
  const originById = new Map(origin.map((i) => [i.id, i]))
  const tagged = doc.modifiedIds ? new Set(doc.modifiedIds) : null
  const applied: { item: Item; change: 'added' | 'modified' }[] = []
  for (const u of doc.upserts) {
    const o = originById.get(u.id)
    if (o) applied.push({ item: withOriginPaidState(u, o), change: 'modified' })
    // Modified when written but gone from the origin now (archived/deleted in Base): dropped, not resurrected.
    else if (!tagged?.has(u.id)) applied.push({ item: u, change: 'added' })
  }
  const byId = new Map(applied.map((a) => [a.item.id, a.item]))
  const removed = new Set(doc.removedIds)
  const items = origin.map((i) => byId.get(i.id) ?? i)
  for (const a of applied) if (!originById.has(a.item.id)) items.push(a.item)
  return { items: items.filter((i) => !removed.has(i.id)), applied }
}

interface Resolved extends ResolvedScenarioItems {
  originItems: Item[]
  doc: ScenarioDoc | null
  entry: ScenarioEntry | null
  applied: { item: Item; change: 'added' | 'modified' }[]
}

/**
 * Entries from the requested scenario to its root (validates that each exists and that there is no cycle).
 * `rootIsBase` = the root is based on Base (false for an empty origin). Not for `'base'`.
 */
export function scenarioChain(index: ScenarioIndex, id: string): { chain: ScenarioEntry[]; rootIsBase: boolean } {
  const chain: ScenarioEntry[] = []
  const seen = new Set<string>()
  let cur: string | null = id
  while (cur !== null && cur !== 'base') {
    if (seen.has(cur)) throw new InvalidOperationError(`Scenario cycle detected: ${[...seen, cur].join(' -> ')}`)
    seen.add(cur)
    const e = findEntry(index, cur)
    chain.push(e)
    cur = e.basedOn
  }
  return { chain, rootIsBase: cur === 'base' }
}

async function resolveWith(client: FireflyClient, index: ScenarioIndex, id: string): Promise<Resolved> {
  if (id === 'base') {
    const doc = await readItems(client)
    return {
      items: doc.items,
      rev: doc.rev,
      docRev: doc.rev,
      updatedAt: doc.updatedAt,
      origin: ['base'],
      originItems: [],
      doc: null,
      entry: null,
      applied: [],
    }
  }
  const { chain, rootIsBase } = scenarioChain(index, id)
  let items: Item[] = []
  let rev = 0
  let updatedAt = ''
  if (rootIsBase) {
    const b = await readItems(client)
    items = b.items
    rev = b.rev
    updatedAt = b.updatedAt
  }
  let originItems = items
  let doc: ScenarioDoc | null = null
  let applied: Resolved['applied'] = []
  for (const e of [...chain].reverse()) {
    originItems = items
    doc = await readScenarioDoc(client, e.id)
    const r = applyDiff(items, doc)
    items = r.items
    applied = r.applied
    rev += doc.rev
    if (doc.updatedAt > updatedAt) updatedAt = doc.updatedAt
  }
  return {
    items,
    rev,
    docRev: doc!.rev,
    updatedAt,
    origin: [...chain.map((e) => e.id), ...(rootIsBase ? ['base'] : [])],
    originItems,
    doc,
    entry: chain[0]!,
    applied,
  }
}

/** Items of a scenario (or of `'base'`) with its origin chain applied. */
export async function resolveScenarioItems(client: FireflyClient, id: string): Promise<ResolvedScenarioItems> {
  const index = id === 'base' ? null : await readScenarioIndex(client)
  const { items, rev, docRev, updatedAt, origin } = await resolveWith(client, index as ScenarioIndex, id)
  return { items, rev, docRev, updatedAt, origin }
}

// ─── Editing ──────────────────────────────────────────────────────────────────

const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a as object)
  const kb = Object.keys(b as object)
  if (ka.length !== kb.length) return false
  return ka.every((k) => k in (b as object) && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

const IGNORED = ['createdAt', 'updatedAt']

/** Item without timestamps (and without paid-state fields when the origin is settled), for comparison. */
function comparable(item: Item, origin: Item | undefined): unknown {
  const out = { ...item } as Record<string, unknown>
  for (const f of IGNORED) delete out[f]
  if (isSettled(origin)) for (const f of PAID_FIELDS) delete out[f]
  return out
}

function diffAgainst(origin: Item[], result: Item[]): { upserts: Item[]; removedIds: string[]; modifiedIds: string[] } {
  const byId = new Map(origin.map((i) => [i.id, i]))
  const resultIds = new Set(result.map((i) => i.id))
  const upserts = result.filter((i) => {
    const o = byId.get(i.id)
    return o === undefined || !sameValue(comparable(o, o), comparable(i, o))
  })
  return {
    upserts,
    removedIds: origin.filter((i) => !resultIds.has(i.id)).map((i) => i.id),
    modifiedIds: upserts.filter((i) => byId.has(i.id)).map((i) => i.id),
  }
}

/**
 * Applies an items operation to a scenario: runs `applyItemsOperation` on the
 * resolved items and stores only the diff against the origin.
 */
export async function applyScenarioItemsOperation(
  client: FireflyClient,
  id: string,
  op: ItemsOperation,
  expectedRev: number,
  options: { now?: string } = {},
): Promise<{ doc: ScenarioDoc; removed: Item[] }> {
  if (id === 'base') throw new InvalidOperationError('"base" is not a scenario: edit the base items document directly')
  if (op.op === 'markPaid') {
    throw new InvalidOperationError('Mark payments as paid in Base; scenarios see it')
  }
  const index = await readScenarioIndex(client)
  const r = await resolveWith(client, index, id)
  if (r.docRev !== expectedRev) throw new RevConflictError(expectedRev, r.docRev)
  const res = applyItemsOperation(
    { version: 1, rev: r.rev, updatedAt: r.updatedAt, items: r.items },
    op,
    options.now ? { now: options.now } : {},
  )
  const doc = await writeScenarioDoc(client, id, diffAgainst(r.originItems, res.doc.items), expectedRev, options.now)
  return { doc, removed: res.removed }
}

export interface ScenarioDiff {
  basedOn: string | null
  upserts: { item: Item; change: 'added' | 'modified' }[]
  removedIds: string[]
}

/** What the scenario changes with respect to its origin. */
export async function scenarioDiff(client: FireflyClient, id: string): Promise<ScenarioDiff> {
  const index = await readScenarioIndex(client)
  const r = await resolveWith(client, index, id)
  if (!r.entry) throw new InvalidOperationError('"base" is not a scenario')
  return {
    basedOn: r.entry.basedOn,
    upserts: r.applied,
    removedIds: r.doc!.removedIds,
  }
}

// ─── Comparison ───────────────────────────────────────────────────────────────

export interface ScenarioComparisonRow {
  id: string
  name: string
  closingBalance: number[]
  minBeforeIncome: number[]
  worstMin: { value: number; month: string }
  negativeMonths: number
  /** Lowest cash (non-card accounts) before each month's income. */
  cashBeforeIncome: number[]
  worstCash: { value: number; month: string }
  negativeCashMonths: number
  milestones: Milestones
  /** By debt id. */
  debtPayoff: Record<string, { label: string; payoffMonth: string | null }>
  fundBalanceAtEnd: number | null
  diffVsBaseAtEnd: number
}

/**
 * Side-by-side figures of several projections (base first). The fund account is
 * `accounts.fundAccountId ?? surplusAccountId` of `config` (null balance when absent).
 */
export function compareScenarios(
  base: { name: string; result: ProjectionResult },
  others: { id: string; name: string; result: ProjectionResult }[],
  config?: CashflowConfig,
): ScenarioComparisonRow[] {
  const months = base.result.months
  for (const o of others) {
    if (o.result.months.length !== months.length || o.result.months.some((m, i) => m !== months[i])) {
      throw new Error(`Scenario "${o.id}" has different months than the base projection`)
    }
  }
  const fundId = config?.accounts?.fundAccountId ?? config?.accounts?.surplusAccountId ?? null
  const last = (xs: number[]): number => (xs.length > 0 ? xs[xs.length - 1]! : 0)
  const baseEnd = last(base.result.balance)
  const row = (id: string, name: string, result: ProjectionResult): ScenarioComparisonRow => {
    const mins = result.minBeforeIncome.value
    let worst = 0
    mins.forEach((v, i) => {
      if (i === 0 || v < mins[worst]!) worst = i
    })
    const cash = result.cashBeforeIncome.value
    let worstC = 0
    cash.forEach((v, i) => {
      if (i === 0 || v < cash[worstC]!) worstC = i
    })
    const fund = fundId === null ? undefined : result.accountBalances.rows.find((r) => r.id === fundId)
    return {
      id,
      name,
      closingBalance: result.balance,
      minBeforeIncome: mins,
      worstMin: { value: mins[worst] ?? 0, month: months[worst] ?? '' },
      negativeMonths: mins.filter((v) => v < 0).length,
      cashBeforeIncome: cash,
      worstCash: { value: cash[worstC] ?? 0, month: months[worstC] ?? '' },
      negativeCashMonths: cash.filter((v) => v < 0).length,
      milestones: result.milestones,
      debtPayoff: Object.fromEntries(result.debts.map((d) => [d.id, { label: d.label, payoffMonth: d.payoffMonth }])),
      fundBalanceAtEnd: fund ? last(fund.endOfMonthPrimary) : null,
      diffVsBaseAtEnd: round2(last(result.balance) - baseEnd),
    }
  }
  return [row('base', base.name, base.result), ...others.map((o) => row(o.id, o.name, o.result))]
}
