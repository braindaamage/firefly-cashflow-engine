import { addMonthsToMonth, firstDayOfMonth, formatDate, lastDayOfMonth, monthOf, parseDate, toDateOnly } from './dates.js'
import {
  CONFIG_PREFERENCE,
  CashflowConfigSchema,
  ITEMS_PREFERENCE,
  ItemsDocSchema,
  MAX_ITEMS_BYTES,
  PAGE_LIMIT,
  emptyItemsDoc,
  parseConfig,
} from './schemas.js'
import { resolveScenarioItems } from './scenarios.js'
import type {
  AccountInput,
  BillInput,
  BudgetAutoType,
  BudgetInput,
  BudgetRuleInput,
  CashflowConfig,
  CurrencyInfo,
  CurrentMonthTransfer,
  HistoryTransaction,
  Item,
  ItemsDoc,
  ProjectionData,
  RateUsed,
} from './schemas.js'

// ─── HTTP client ──────────────────────────────────────────────────────────────

/** Minimal response shape used by the engine (compatible with the WHATWG `Response`). */
export interface FetchResponseLike {
  ok: boolean
  status: number
  statusText: string
  json(): Promise<unknown>
  text(): Promise<string>
}

/** Minimal `fetch` signature (compatible with the global `fetch` of Node ≥ 22 and browsers). */
export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<FetchResponseLike>

export interface FireflyClientOptions {
  /** Firefly III base URL, without `/api/v1`. */
  baseUrl: string
  /** Personal access token. */
  token: string
  /** Injected `fetch`; defaults to `globalThis.fetch`. */
  fetch?: FetchLike
}

export class FireflyApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly path: string,
  ) {
    super(message)
    this.name = 'FireflyApiError'
  }
}

export interface FireflyClient {
  get<T = unknown>(path: string): Promise<T>
  /** GETs every page (`limit=500`) and concatenates `data`. */
  getAll<T = unknown>(path: string): Promise<T[]>
  put<T = unknown>(path: string, body: unknown): Promise<T>
  post<T = unknown>(path: string, body: unknown): Promise<T>
}

interface Paginated<T> {
  data: T[]
  meta?: { pagination?: { total_pages?: number } }
}

export function createFireflyClient(options: FireflyClientOptions): FireflyClient {
  const base = options.baseUrl.replace(/\/+$/, '')
  const doFetch = options.fetch ?? (globalThis as { fetch?: FetchLike }).fetch
  if (!doFetch) throw new Error('No fetch implementation available: pass one in options.fetch')

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.token}`,
      Accept: 'application/vnd.api+json',
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await doFetch!(`${base}/api/v1${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    if (!res.ok) {
      let detail = ''
      try {
        detail = (await res.text()).slice(0, 300)
      } catch {
        // ignore
      }
      throw new FireflyApiError(
        `Firefly API ${method} ${path} failed: ${res.status} ${res.statusText}${detail ? ` — ${detail}` : ''}`,
        res.status,
        path,
      )
    }
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  }

  return {
    get: (path) => request('GET', path),
    put: (path, body) => request('PUT', path, body),
    post: (path, body) => request('POST', path, body),
    async getAll<T>(path: string): Promise<T[]> {
      const sep = path.includes('?') ? '&' : '?'
      const out: T[] = []
      for (let page = 1; ; page++) {
        const res = await request<Paginated<T>>('GET', `${path}${sep}limit=${PAGE_LIMIT}&page=${page}`)
        out.push(...(res.data ?? []))
        const totalPages = res.meta?.pagination?.total_pages ?? 1
        if (page >= totalPages || (res.data ?? []).length === 0) break
      }
      return out
    },
  }
}

// ─── Preferences ──────────────────────────────────────────────────────────────

interface PreferenceResponse {
  data?: { attributes?: { name?: string; data?: unknown } }
}

export async function getPreference(client: FireflyClient, name: string): Promise<unknown | null> {
  try {
    const res = await client.get<PreferenceResponse>(`/preferences/${encodeURIComponent(name)}`)
    return res?.data?.attributes?.data ?? null
  } catch (err) {
    if (err instanceof FireflyApiError && err.status === 404) return null
    throw err
  }
}

export async function putPreference(client: FireflyClient, name: string, data: unknown): Promise<void> {
  try {
    await client.put(`/preferences/${encodeURIComponent(name)}`, { data })
  } catch (err) {
    if (err instanceof FireflyApiError && err.status === 404) {
      await client.post('/preferences', { name, data })
      return
    }
    throw err
  }
}

export class InvalidDocumentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidDocumentError'
  }
}

export class RevConflictError extends Error {
  constructor(
    public readonly expectedRev: number,
    public readonly currentRev: number,
  ) {
    super(`Revision conflict: expected rev ${expectedRev} but the stored document is at rev ${currentRev}`)
    this.name = 'RevConflictError'
  }
}

export class DocumentTooLargeError extends Error {
  constructor(
    public readonly bytes: number,
    public readonly limit: number = MAX_ITEMS_BYTES,
  ) {
    super(`Projection items document is ${bytes} bytes; the limit is ${limit} bytes. Archive or delete old items.`)
    this.name = 'DocumentTooLargeError'
  }
}

function parseItemsDoc(raw: unknown): ItemsDoc {
  const res = ItemsDocSchema.safeParse(raw)
  if (!res.success) {
    const detail = res.error.issues
      .slice(0, 10)
      .map((i) => `${i.path.join('.') || '(doc)'}: ${i.message}`)
      .join('; ')
    throw new InvalidDocumentError(`Invalid ${ITEMS_PREFERENCE} document: ${detail}`)
  }
  return res.data as ItemsDoc
}

/** Reads the items document; returns an empty document (rev 0) when the preference does not exist. */
export async function readItems(client: FireflyClient): Promise<ItemsDoc> {
  const raw = await getPreference(client, ITEMS_PREFERENCE)
  if (raw === null) return emptyItemsDoc()
  return parseItemsDoc(raw)
}

/** UTF-8 size of the serialized document. */
export function serializedSize(doc: unknown): number {
  const s = JSON.stringify(doc)
  let bytes = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) bytes += 1
    else if (c < 0x800) bytes += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      bytes += 4
      i++
    } else bytes += 3
  }
  return bytes
}

/**
 * Saves the items document with optimistic concurrency: throws
 * `RevConflictError` if the stored rev is not `expectedRev`, validates, checks
 * the size limit and saves with `rev = expectedRev + 1`.
 */
export async function writeItems(
  client: FireflyClient,
  doc: ItemsDoc,
  expectedRev: number,
  options: { now?: string } = {},
): Promise<ItemsDoc> {
  const current = await readItems(client)
  if (current.rev !== expectedRev) throw new RevConflictError(expectedRev, current.rev)
  const next = parseItemsDoc({
    ...doc,
    version: 1,
    rev: expectedRev + 1,
    updatedAt: options.now ?? new Date().toISOString(),
  })
  const bytes = serializedSize(next)
  if (bytes > MAX_ITEMS_BYTES) throw new DocumentTooLargeError(bytes)
  await putPreference(client, ITEMS_PREFERENCE, next)
  return next
}

/** Reads the configuration tolerantly (defaults for missing fields or a missing preference). */
export async function readConfig(client: FireflyClient): Promise<CashflowConfig> {
  return parseConfig(await getPreference(client, CONFIG_PREFERENCE))
}

/** Validates (strictly) and saves the configuration. */
export async function writeConfig(client: FireflyClient, config: CashflowConfig): Promise<CashflowConfig> {
  const res = CashflowConfigSchema.safeParse({ ...config, version: 1 })
  if (!res.success) {
    const detail = res.error.issues.map((i) => `${i.path.join('.') || '(config)'}: ${i.message}`).join('; ')
    throw new InvalidDocumentError(`Invalid ${CONFIG_PREFERENCE}: ${detail}`)
  }
  await putPreference(client, CONFIG_PREFERENCE, res.data)
  return res.data
}

// ─── Firefly raw shapes ───────────────────────────────────────────────────────

interface Resource<A> {
  id: string
  attributes: A
}

type CurrencyRaw = Resource<{ code: string; decimal_places?: number; primary?: boolean }>
type AccountRaw = Resource<{
  name: string
  active?: boolean
  account_role?: string | null
  currency_code?: string | null
  current_balance?: string | null
  pc_current_balance?: string | null
  liability_type?: string | null
}>
type BillRaw = Resource<{
  name: string
  active?: boolean
  currency_code?: string | null
  amount_min?: string | null
  amount_max?: string | null
  pc_amount_min?: string | null
  pc_amount_max?: string | null
  date?: string | null
  repeat_freq?: string | null
  skip?: number | string | null
  end_date?: string | null
  extension_date?: string | null
  paid_dates?: { date?: string | null }[] | null
}>
interface SplitRaw {
  transaction_journal_id?: string | number | null
  type: string
  date: string
  amount: string
  currency_code?: string | null
  pc_amount?: string | null
  description?: string | null
  category_name?: string | null
  budget_id?: string | number | null
  budget_name?: string | null
  bill_id?: string | number | null
  source_id?: string | number | null
  source_type?: string | null
  destination_id?: string | number | null
  destination_type?: string | null
}
type TransactionGroupRaw = Resource<{ transactions?: SplitRaw[] }>
type BudgetRaw = Resource<{
  name: string
  active?: boolean
  auto_budget_type?: string | null
  auto_budget_amount?: string | number | null
  auto_budget_period?: string | null
  currency_code?: string | null
}>
type BudgetLimitRaw = Resource<{ start: string; end: string; amount: string | number; currency_code?: string | null }>
interface RuleTriggerRaw {
  type: string
  value?: string | null
  active?: boolean
  prohibited?: boolean
}
interface RuleActionRaw {
  type: string
  value?: string | null
  active?: boolean
}
type RuleRaw = Resource<{ active?: boolean; triggers?: RuleTriggerRaw[]; actions?: RuleActionRaw[] }>
type ExchangeRateRaw = Resource<{ rate: string; date: string }>

function num(v: string | number | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : parseFloat(v)
  return Number.isFinite(n) ? n : null
}

/** Firefly `pc_*` value: a 0 next to a non-zero original amount means "not converted", so it is null. */
function pcNum(pc: string | number | null | undefined, original: number): number | null {
  const v = num(pc)
  if (v === null) return null
  return v === 0 && original !== 0 ? null : v
}

function str(v: string | number | null | undefined): string | null {
  return v === null || v === undefined || v === '' ? null : String(v)
}

export function mapAccount(raw: AccountRaw, type: 'asset' | 'liabilities', primary: string): AccountInput {
  const a = raw.attributes
  return {
    id: String(raw.id),
    name: a.name,
    type,
    role: a.account_role ?? null,
    active: a.active ?? true,
    currentBalance: num(a.current_balance) ?? 0,
    currency: a.currency_code ?? primary,
    pcCurrentBalance: pcNum(a.pc_current_balance, num(a.current_balance) ?? 0),
    liabilityType: a.liability_type ?? null,
  }
}

export function mapBill(raw: BillRaw, primary: string): BillInput {
  const a = raw.attributes
  return {
    id: String(raw.id),
    name: a.name,
    active: a.active ?? true,
    currency: a.currency_code ?? primary,
    amountMin: num(a.amount_min) ?? 0,
    amountMax: num(a.amount_max) ?? 0,
    pcAmountMin: pcNum(a.pc_amount_min, num(a.amount_min) ?? 0),
    pcAmountMax: pcNum(a.pc_amount_max, num(a.amount_max) ?? 0),
    startDate: toDateOnly(a.date ?? ''),
    repeatFreq: a.repeat_freq ?? 'monthly',
    skip: num(a.skip) ?? 0,
    endDate: a.end_date ? toDateOnly(a.end_date) : null,
    extensionDate: a.extension_date ? toDateOnly(a.extension_date) : null,
    paidDatesThisMonth: (a.paid_dates ?? []).filter((p) => p.date).map((p) => toDateOnly(p.date!)),
  }
}

/** Flattens the splits of transaction groups into history transactions. */
export function flattenTransactions(groups: TransactionGroupRaw[], primary: string): HistoryTransaction[] {
  const out: HistoryTransaction[] = []
  for (const g of groups) {
    for (const s of g.attributes.transactions ?? []) {
      if (s.type !== 'withdrawal' && s.type !== 'deposit') continue
      out.push({
        journalId: str(s.transaction_journal_id) ?? '',
        groupId: String(g.id),
        type: s.type,
        date: toDateOnly(s.date),
        amount: Math.abs(num(s.amount) ?? 0),
        currency: s.currency_code ?? primary,
        pcAmount: pcNum(s.pc_amount, num(s.amount) ?? 0) === null ? null : Math.abs(pcNum(s.pc_amount, num(s.amount) ?? 0)!),
        category: s.category_name ?? null,
        billId: str(s.bill_id),
        sourceId: str(s.source_id),
        sourceType: s.source_type ?? null,
        destinationId: str(s.destination_id),
        destinationType: s.destination_type ?? null,
        description: s.description ?? '',
        // Only when the split has a budget, so transactions without one keep the shape of 0.18.0.
        ...(str(s.budget_id) !== null ? { budgetId: str(s.budget_id), budgetName: s.budget_name ?? null } : {}),
      })
    }
  }
  return out
}

const AUTO_TYPES: readonly string[] = ['reset', 'rollover', 'adjusted']

export function mapBudget(raw: BudgetRaw, limits: BudgetLimitRaw[], primary: string): BudgetInput {
  const a = raw.attributes
  const type = a.auto_budget_type ?? null
  return {
    id: String(raw.id),
    name: a.name,
    active: a.active ?? true,
    autoType: type !== null && AUTO_TYPES.includes(type) ? (type as BudgetAutoType) : null,
    autoAmount: num(a.auto_budget_amount),
    autoPeriod: a.auto_budget_period ?? null,
    currency: a.currency_code ?? primary,
    limits: limits.map((l) => ({
      start: toDateOnly(l.attributes.start),
      end: toDateOnly(l.attributes.end),
      amount: num(l.attributes.amount) ?? 0,
      currency: l.attributes.currency_code ?? a.currency_code ?? primary,
    })),
  }
}

/** Rules with an active `set_budget` action and active, non-prohibited `category_is` triggers (others are dropped). */
export function mapBudgetRules(raws: RuleRaw[]): BudgetRuleInput[] {
  const out: BudgetRuleInput[] = []
  for (const r of raws) {
    const a = r.attributes
    const action = (a.actions ?? []).find((x) => x.type === 'set_budget' && x.active !== false && x.value)
    if (!action) continue
    const categories = (a.triggers ?? [])
      .filter((t) => t.type === 'category_is' && t.active !== false && t.prohibited !== true && t.value)
      .map((t) => t.value!)
    if (categories.length === 0) continue
    out.push({ id: String(r.id), active: a.active ?? true, budgetName: action.value!, categories })
  }
  return out
}

/**
 * Active budgets with their limits from the start of the current month to `end`, and the budget rules.
 * Any failure gives `{ unavailable: true }` (the projection goes on without budget groups).
 */
async function loadBudgets(
  client: FireflyClient,
  primary: string,
  start: string,
  end: string,
): Promise<{ budgets: BudgetInput[]; rules: BudgetRuleInput[]; unavailable: boolean }> {
  try {
    const [budgets, rules] = await Promise.all([client.getAll<BudgetRaw>('/budgets'), client.getAll<RuleRaw>('/rules')])
    const active = budgets.filter((b) => b.attributes.active !== false)
    const limits = await Promise.all(
      active.map((b) => client.getAll<BudgetLimitRaw>(`/budgets/${encodeURIComponent(String(b.id))}/limits?start=${start}&end=${end}`)),
    )
    return { budgets: active.map((b, i) => mapBudget(b, limits[i]!, primary)), rules: mapBudgetRules(rules), unavailable: false }
  } catch {
    return { budgets: [], rules: [], unavailable: true }
  }
}

/** Flattens the splits of transaction groups into transfers (other split types are ignored). */
export function flattenTransfers(groups: TransactionGroupRaw[], primary: string): CurrentMonthTransfer[] {
  const out: CurrentMonthTransfer[] = []
  for (const g of groups) {
    for (const s of g.attributes.transactions ?? []) {
      if (s.type !== 'transfer') continue
      const amount = Math.abs(num(s.amount) ?? 0)
      const pc = pcNum(s.pc_amount, num(s.amount) ?? 0)
      out.push({
        journalId: str(s.transaction_journal_id) ?? '',
        groupId: String(g.id),
        date: toDateOnly(s.date),
        amount,
        currency: s.currency_code ?? primary,
        pcAmount: pc === null ? null : Math.abs(pc),
        sourceId: str(s.source_id),
        destinationId: str(s.destination_id),
        description: s.description ?? '',
      })
    }
  }
  return out
}

// ─── loadProjectionData ───────────────────────────────────────────────────────

export interface LoadOptions {
  baseUrl: string
  token: string
  fetch?: FetchLike
  /** `YYYY-MM-DD`; defaults to the host's local date (always pass it). */
  today?: string
  /** Configuration to use instead of the stored `costExplorer.cashflow` preference. */
  config?: CashflowConfig
  /** Saved scenario whose resolved items replace the base items document (default `'base'`). */
  scenario?: string
  /**
   * Scenario items (not stored). Only used to discover the currencies whose
   * exchange rate must be loaded; they are not added to the result.
   */
  extraItems?: Item[]
}

function localToday(): string {
  const d = new Date()
  return formatDate(d.getFullYear(), d.getMonth() + 1, d.getDate())
}

async function fetchLatestRate(
  client: FireflyClient,
  primary: string,
  code: string,
): Promise<{ factor: number; date: string } | null> {
  let rows: ExchangeRateRaw[]
  try {
    rows = await client.getAll<ExchangeRateRaw>(
      `/exchange-rates/${encodeURIComponent(primary)}/${encodeURIComponent(code)}`,
    )
  } catch (err) {
    if (err instanceof FireflyApiError && err.status === 404) return null
    throw err
  }
  const valid = rows.filter((r) => {
    const rate = num(r.attributes.rate)
    return rate !== null && rate > 0
  })
  if (valid.length === 0) return null
  const latest = valid.reduce((a, b) => (b.attributes.date > a.attributes.date ? b : a))
  return { factor: 1 / num(latest.attributes.rate)!, date: toDateOnly(latest.attributes.date) }
}

async function loadItemsDoc(client: FireflyClient, scenario: string | undefined): Promise<ItemsDoc> {
  if (scenario === undefined || scenario === 'base') return readItems(client)
  const r = await resolveScenarioItems(client, scenario)
  return { version: 1, rev: r.rev, updatedAt: r.updatedAt, items: r.items }
}

/** Loads everything `computeProjection` needs from the Firefly III API. */
export async function loadProjectionData(options: LoadOptions): Promise<ProjectionData> {
  const client = createFireflyClient(options)
  const today = options.today ?? localToday()
  parseDate(today)
  const curMonth = monthOf(today)

  const [config, itemsDoc, currencies, assets, liabilities, bills] = await Promise.all([
    options.config ? Promise.resolve(options.config) : readConfig(client),
    loadItemsDoc(client, options.scenario),
    client.getAll<CurrencyRaw>('/currencies'),
    client.getAll<AccountRaw>('/accounts?type=asset'),
    client.getAll<AccountRaw>('/accounts?type=liabilities'),
    client.getAll<BillRaw>(`/bills?start=${firstDayOfMonth(curMonth)}&end=${lastDayOfMonth(curMonth)}`),
  ])

  const primaryRaw = currencies.find((c) => c.attributes.primary === true)
  if (!primaryRaw) throw new Error('Firefly has no primary currency (attributes.primary)')
  const currency: CurrencyInfo = {
    code: primaryRaw.attributes.code,
    decimalPlaces: primaryRaw.attributes.decimal_places ?? 2,
  }
  const primary = currency.code

  const historyFrom = firstDayOfMonth(addMonthsToMonth(curMonth, -config.historyMonths))
  const horizonEnd = lastDayOfMonth(addMonthsToMonth(curMonth, config.horizonMonths))
  const [withdrawals, deposits, transferGroups, budgetData] = await Promise.all([
    client.getAll<TransactionGroupRaw>(`/transactions?type=withdrawal&start=${historyFrom}&end=${today}`),
    client.getAll<TransactionGroupRaw>(`/transactions?type=deposit&start=${historyFrom}&end=${today}`),
    client.getAll<TransactionGroupRaw>(`/transactions?type=transfer&start=${firstDayOfMonth(curMonth)}&end=${today}`),
    loadBudgets(client, primary, firstDayOfMonth(curMonth), horizonEnd),
  ])

  const accounts = [
    ...assets.map((a) => mapAccount(a, 'asset', primary)),
    ...liabilities.map((a) => mapAccount(a, 'liabilities', primary)),
  ]
  const billInputs = bills.map((b) => mapBill(b, primary))
  const transactions = [...flattenTransactions(withdrawals, primary), ...flattenTransactions(deposits, primary)]

  const currentMonthTransfers = flattenTransfers(transferGroups, primary)

  // Currencies that need a factor.
  const needed = new Set<string>()
  for (const a of accounts) needed.add(a.currency)
  for (const b of billInputs) needed.add(b.currency)
  for (const i of [...itemsDoc.items, ...(options.extraItems ?? [])]) if ('currency' in i && i.currency) needed.add(i.currency)
  for (const t of transactions) if (t.pcAmount === null) needed.add(t.currency)
  for (const t of currentMonthTransfers) if (t.pcAmount === null) needed.add(t.currency)
  for (const b of budgetData.budgets) {
    if (b.autoAmount !== null) needed.add(b.currency)
    for (const l of b.limits) needed.add(l.currency)
  }
  needed.delete(primary)

  const ratesUsed: Record<string, RateUsed> = {}
  for (const [code, factor] of Object.entries(config.fxOverrides)) {
    if (code !== primary) ratesUsed[code] = { factor, date: null, source: 'override' }
  }
  const toFetch = [...needed].filter((c) => !ratesUsed[c]).sort()
  const fetched = await Promise.all(toFetch.map((code) => fetchLatestRate(client, primary, code)))
  const missingRates: string[] = []
  toFetch.forEach((code, i) => {
    const r = fetched[i]
    if (r) ratesUsed[code] = { factor: r.factor, date: r.date, source: 'firefly' }
    else missingRates.push(code)
  })

  return {
    today,
    currency,
    accounts,
    bills: billInputs,
    transactions,
    currentMonthTransfers,
    ratesUsed,
    missingRates,
    itemsDoc,
    config,
    historyRange: { from: historyFrom, to: today },
    budgets: budgetData.budgets,
    budgetRules: budgetData.rules,
    ...(budgetData.unavailable ? { budgetsUnavailable: true } : {}),
  }
}
