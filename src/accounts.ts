/**
 * Balance by account: breaks the projected total balance down per asset
 * account with a daily ledger in the primary currency (card statements and
 * payments, automatic top-ups of the operating accounts and overdrafts).
 *
 * It only redistributes what the projection already counts: every flow comes
 * from a cell of `values` (index 0 = what is still pending this month) and the
 * internal transfers move money between ledger accounts, so the sum of all rows
 * equals `balance` month by month.
 */
import { addDays, addMonthsToMonth, dayDiff, firstDayOfMonth, lastDayOfMonth, monthOf } from './dates.js'
import { defaultAccountsConfig, UNCATEGORIZED } from './schemas.js'
import type {
  AccountAssignment,
  AccountBalanceRow,
  AccountBalances,
  AccountInput,
  CardConfig,
  CashflowConfig,
  HistoryTransaction,
  MinBeforeIncome,
  ProjectedTransfer,
  Warning,
} from './schemas.js'

/** Id of the bucket that collects flows without a usable account. */
export const UNASSIGNED_ACCOUNT = 'unassigned'

/** Balances below −EPS count as negative; amounts at or below EPS are not transferred. */
const EPS = 0.005

/**
 * A projected flow as counted in a cell of `values` (primary currency, positive).
 * `date` is already moved to `today` when the item is overdue.
 */
export type FlowEvent =
  | { kind: 'income'; idx: number; date: string; amount: number; accountId?: string | undefined }
  | { kind: 'bill'; idx: number; date: string; amount: number; billId: string; billName?: string | undefined; itemAccountId?: string | undefined }
  | { kind: 'variable'; idx: number; amount: number; category: string; itemAccountId?: string | undefined }
  | { kind: 'payment'; idx: number; date: string; amount: number; accountId?: string | undefined }

export interface AccountBalancesInput {
  today: string
  months: string[]
  /** Primary currency code. */
  primary: string
  accounts: AccountInput[]
  transactions: HistoryTransaction[]
  config: CashflowConfig
  flows: FlowEvent[]
  /** Unrounded net per month (what the flows must add up to). */
  net: number[]
  /** Unrounded balance per month. */
  balance: number[]
  /** Current balance of an account in the primary currency (same formula as `startingBalance`). */
  accountPrimary: (a: AccountInput) => number
  /** A history transaction in the primary currency, or null without rate. */
  txPrimary: (tx: HistoryTransaction) => number | null
  /** Factor to the primary currency, or null without rate. */
  factorOf: (currency: string) => number | null
  /** True for the withdrawals that feed the variable-spending history. */
  isHistoryVariable: (tx: HistoryTransaction) => boolean
}

export interface AccountBalancesOutput {
  accountBalances: AccountBalances
  minBeforeIncome: MinBeforeIncome
  warnings: Warning[]
}

// Same rounding as compute.ts (kept local to avoid a circular import).
function round2(x: number): number {
  const r = (Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7)) / 100
  return r === 0 ? 0 : r
}

const fmt = (x: number): string => round2(x).toFixed(2)

/** `day` of `month`, clamped to the length of the month. */
function dayOf(month: string, day: number): string {
  const last = lastDayOfMonth(month)
  const d = Math.min(day, Number(last.slice(8, 10)))
  return `${month}-${String(d).padStart(2, '0')}`
}

/** First pay day strictly after the cut date. */
function payDateAfter(cut: string, payDay: number): string {
  const same = dayOf(monthOf(cut), payDay)
  return same > cut ? same : dayOf(addMonthsToMonth(monthOf(cut), 1), payDay)
}

interface LedgerAccount {
  id: string
  name: string
  currency: string
  kind: AccountBalanceRow['kind']
  /** Display factor: original = primary / factor. */
  factor: number
  startPrimary: number
  bal: number
  eom: number[]
  min: number
  minDate: string | null
}

interface CardState {
  cfg: CardConfig
  acc: LedgerAccount
  from: string
  /** Debt after the previous payment (cardDebtGrowing). */
  lastDebt: number
  growingMonths: Set<string>
}

interface DayEntry {
  phase: 'income' | 'out'
  acc: string
  /** Signed amount in primary currency. */
  delta: number
}

export function computeAccountBalances(input: AccountBalancesInput): AccountBalancesOutput {
  const { today, months, primary, config } = input
  const n = months.length
  const horizonEnd = lastDayOfMonth(months[n - 1]!)
  const accCfg = config.accounts ?? defaultAccountsConfig()
  const warnings: Warning[] = []
  const configIssue = (message: string, accountId?: string): void => {
    warnings.push({ code: 'invalidAccountsConfig', ...(accountId ? { accountId } : {}), message })
  }

  // ── Ledger accounts: same set as startingBalance ──
  const excluded = new Set(config.excludedAccountIds)
  const ledger = new Map<string, LedgerAccount>()
  const configuredCards = new Set(accCfg.cards.map((c) => c.accountId))
  for (const a of input.accounts) {
    if (a.type !== 'asset' || !a.active || excluded.has(a.id)) continue
    const startPrimary = input.accountPrimary(a)
    let factor: number | null
    if (a.currency === primary) factor = 1
    else if (a.currentBalance !== 0 && startPrimary !== 0) factor = startPrimary / a.currentBalance
    else factor = input.factorOf(a.currency)
    ledger.set(a.id, {
      id: a.id,
      name: a.name,
      // Without any rate the row is shown in the primary currency.
      currency: factor === null ? primary : a.currency,
      kind: configuredCards.has(a.id) || a.role === 'ccAsset' ? 'card' : 'asset',
      factor: factor ?? 1,
      startPrimary,
      bal: startPrimary,
      eom: new Array<number>(n).fill(0),
      min: startPrimary,
      minDate: null,
    })
  }
  const unassigned: LedgerAccount = {
    id: UNASSIGNED_ACCOUNT,
    name: 'Unassigned',
    currency: primary,
    kind: 'unassigned',
    factor: 1,
    startPrimary: 0,
    bal: 0,
    eom: new Array<number>(n).fill(0),
    min: 0,
    minDate: null,
  }
  const accOf = (id: string): LedgerAccount => ledger.get(id) ?? unassigned
  /** First given candidate; unknown, excluded, inactive or liability accounts → unassigned. */
  const resolve = (...candidates: (string | null | undefined)[]): string => {
    const id = candidates.find((c) => c !== undefined && c !== null && c !== '')
    return id && ledger.has(id) ? id : UNASSIGNED_ACCOUNT
  }

  // ── Accounts configuration ──
  const defaultId = accCfg.defaultAccountId
  if (defaultId && !ledger.has(defaultId)) {
    configIssue(`accounts.defaultAccountId ${defaultId} is not an active asset account included in the balance: flows without account go to unassigned`, defaultId)
  }
  const nonSpending = new Set(accCfg.nonSpendingAccountIds ?? [])
  for (const id of nonSpending) {
    if (!ledger.has(id)) {
      configIssue(`accounts.nonSpendingAccountIds: ${id} is not an active asset account included in the balance: ignored`, id)
    }
  }
  // Configured accounts (config maps and items) fall through to the next candidate when they are not usable; one warning per id.
  const warnedIds = new Set<string>()
  const usable = (id: string, what: string): boolean => {
    if (ledger.has(id)) return true
    if (!warnedIds.has(id)) {
      warnedIds.add(id)
      configIssue(`${what}: account ${id} is not an active asset account included in the balance: skipped`, id)
    }
    return false
  }
  for (const [cat, id] of Object.entries(accCfg.categoryAccounts ?? {})) usable(id, `accounts.categoryAccounts["${cat}"]`)
  for (const [billId, id] of Object.entries(accCfg.billAccounts ?? {})) usable(id, `accounts.billAccounts["${billId}"]`)
  let incomeId: string | null = accCfg.incomeAccountId ?? null
  if (incomeId && (!ledger.has(incomeId) || ledger.get(incomeId)!.kind === 'card')) {
    configIssue(`accounts.incomeAccountId ${incomeId} is not an active, non-card asset account included in the balance: no automatic top-ups`, incomeId)
    incomeId = null
  }
  let surplusId: string | null = accCfg.surplusAccountId ?? null
  if (surplusId && (!ledger.has(surplusId) || ledger.get(surplusId)!.kind === 'card' || surplusId === accCfg.incomeAccountId)) {
    configIssue(`accounts.surplusAccountId ${surplusId} is not an active, non-card asset account included in the balance and different from incomeAccountId: no surplus transfers`, surplusId)
    surplusId = null
  }
  // Top-up sources, in priority order. Absent → only the income account (the behaviour before topUpSources existed).
  const customSources = accCfg.topUpSources !== undefined
  const sourceIds: string[] = []
  const validSource = (id: string, what: string): boolean => {
    const acc = ledger.get(id)
    if (acc && acc.kind !== 'card') return true
    configIssue(`${what}: ${id} is not an active, non-card asset account included in the balance: skipped`, id)
    return false
  }
  if (customSources) {
    for (const id of accCfg.topUpSources ?? []) {
      if (validSource(id, 'accounts.topUpSources') && !sourceIds.includes(id)) sourceIds.push(id)
    }
  } else if (incomeId) {
    sourceIds.push(incomeId)
  }
  // Per-account sources: for those destinations ONLY these sources are used.
  const byAccountIds = new Map<string, string[]>()
  for (const [dest, list] of Object.entries(accCfg.topUpSourcesByAccount ?? {})) {
    if (!validSource(dest, `accounts.topUpSourcesByAccount["${dest}"] (destination)`)) continue
    const ids: string[] = []
    for (const id of list) {
      if (validSource(id, `accounts.topUpSourcesByAccount["${dest}"]`) && !ids.includes(id)) ids.push(id)
    }
    byAccountIds.set(dest, ids)
  }
  const operating: string[] = []
  for (const id of accCfg.operatingAccountIds) {
    const acc = ledger.get(id)
    if (!acc || acc.kind === 'card') {
      configIssue(`Operating account ${id} is not an active, non-card asset account included in the balance: ignored`, id)
    } else if (id !== incomeId && !operating.includes(id)) {
      operating.push(id)
    }
  }
  const cards: CardState[] = []
  for (const cfg of accCfg.cards) {
    const acc = ledger.get(cfg.accountId)
    if (!acc) {
      configIssue(`Card ${cfg.accountId} is not an active asset account included in the balance: ignored`, cfg.accountId)
      continue
    }
    if (cards.some((c) => c.acc.id === acc.id)) {
      configIssue(`Card ${acc.name} is configured twice: only the first entry is used`, acc.id)
      continue
    }
    let from = cfg.fromAccountId
    if (!ledger.has(from) || from === acc.id || configuredCards.has(from)) {
      configIssue(`Card ${acc.name}: paying account ${from} is not an active, non-card asset account included in the balance: payments taken from unassigned`, acc.id)
      from = UNASSIGNED_ACCOUNT
    }
    cards.push({ cfg, acc, from, lastDebt: Math.max(0, -acc.startPrimary), growingMonths: new Set() })
  }

  // ── Account inference from history ──
  const billAccount = new Map<string, HistoryTransaction>()
  const catSpend = new Map<string, Map<string, number>>()
  for (const tx of input.transactions) {
    if (tx.type !== 'withdrawal') continue
    if (tx.billId && tx.sourceId && !nonSpending.has(tx.sourceId)) {
      const prev = billAccount.get(tx.billId)
      if (!prev || tx.date >= prev.date) billAccount.set(tx.billId, tx)
    }
    if (tx.sourceId && !nonSpending.has(tx.sourceId) && input.isHistoryVariable(tx)) {
      const v = input.txPrimary(tx)
      if (v === null) continue
      const cat = tx.category ?? UNCATEGORIZED
      const bySource = catSpend.get(cat) ?? new Map<string, number>()
      bySource.set(tx.sourceId, (bySource.get(tx.sourceId) ?? 0) + v)
      catSpend.set(cat, bySource)
    }
  }
  const categoryAccount = new Map<string, string>()
  for (const [cat, bySource] of catSpend) {
    let best: string | null = null
    let bestV = -Infinity
    for (const [id, v] of bySource) {
      if (v > bestV || (v === bestV && best !== null && id < best)) {
        best = id
        bestV = v
      }
    }
    if (best !== null) categoryAccount.set(cat, best)
  }

  // ── Flows by day ──
  const byDay = new Map<string, DayEntry[]>()
  const add = (date: string, e: DayEntry): void => {
    const list = byDay.get(date)
    if (list) list.push(e)
    else byDay.set(date, [e])
  }
  const monthFlow = new Array<number>(n).fill(0)
  type Source = AccountAssignment['source']
  /** First usable configured candidate; else the inferred account (as is: unknown → unassigned), the default, unassigned. */
  const pick = (configured: { id: string | undefined; source: 'item' | 'config'; what: string }[], inferred: string | undefined): { acc: string; source: Source } => {
    for (const c of configured) if (c.id && usable(c.id, c.what)) return { acc: c.id, source: c.source }
    if (inferred) {
      const acc = resolve(inferred)
      return { acc, source: acc === UNASSIGNED_ACCOUNT ? 'unassigned' : 'inferred' }
    }
    if (defaultId && ledger.has(defaultId)) return { acc: defaultId, source: 'default' }
    return { acc: UNASSIGNED_ACCOUNT, source: 'unassigned' }
  }
  const assignmentMap = new Map<string, AccountAssignment>()
  const record = (kind: 'bill' | 'category', key: string, label: string, acc: string, source: Source): void => {
    const k = `${kind}\u0000${key}\u0000${acc}\u0000${source}`
    if (!assignmentMap.has(k)) assignmentMap.set(k, { kind, key, label, accountId: acc, accountName: accOf(acc).name, source })
  }
  for (const f of input.flows) {
    if (f.idx < 0 || f.idx >= n || f.amount === 0) continue
    if (f.kind === 'variable') {
      const { acc, source } = pick(
        [
          { id: f.itemAccountId, source: 'item', what: `categoryOverride of ${f.category}` },
          { id: accCfg.categoryAccounts?.[f.category], source: 'config', what: `accounts.categoryAccounts["${f.category}"]` },
        ],
        categoryAccount.get(f.category),
      )
      record('category', f.category, f.category, acc, source)
      const start = f.idx === 0 ? today : firstDayOfMonth(months[f.idx]!)
      const end = lastDayOfMonth(months[f.idx]!)
      const days = dayDiff(start, end) + 1
      for (let k = 0; k < days; k++) add(addDays(start, k), { phase: 'out', acc, delta: -f.amount / days })
      monthFlow[f.idx]! -= f.amount
      continue
    }
    let acc: string
    if (f.kind === 'income') acc = resolve(f.accountId, incomeId ?? undefined, defaultId)
    else if (f.kind === 'payment') acc = resolve(f.accountId, defaultId)
    else {
      const picked = pick(
        [
          { id: f.itemAccountId, source: 'item', what: `billAdjustment of bill ${f.billId}` },
          { id: accCfg.billAccounts?.[f.billId], source: 'config', what: `accounts.billAccounts["${f.billId}"]` },
        ],
        billAccount.get(f.billId)?.sourceId ?? undefined,
      )
      acc = picked.acc
      record('bill', f.billId, f.billName ?? f.billId, acc, picked.source)
    }
    const date = f.date < today ? today : f.date
    const sign = f.kind === 'income' ? 1 : -1
    add(date, { phase: f.kind === 'income' ? 'income' : 'out', acc, delta: sign * f.amount })
    monthFlow[f.idx]! += sign * f.amount
  }
  // Whatever the assignment lost against `net` (float noise) goes to unassigned on the last day of the month.
  for (let i = 0; i < n; i++) {
    const diff = input.net[i]! - monthFlow[i]!
    if (diff !== 0) add(i === n - 1 ? horizonEnd : lastDayOfMonth(months[i]!), { phase: 'out', acc: UNASSIGNED_ACCOUNT, delta: diff })
  }

  // ── Card payments already decided by a cut before today ──
  const cardPayments = new Map<string, { card: CardState; due: number }[]>()
  const schedulePayment = (card: CardState, cut: string, due: number): void => {
    const date = payDateAfter(cut, card.cfg.payDay)
    if (date < today || date > horizonEnd) return
    const list = cardPayments.get(date) ?? []
    list.push({ card, due })
    cardPayments.set(date, list)
  }
  for (const card of cards) {
    const thisMonthCut = dayOf(monthOf(today), card.cfg.cutDay)
    const cut = thisMonthCut < today ? thisMonthCut : dayOf(addMonthsToMonth(monthOf(today), -1), card.cfg.cutDay)
    // Balance at the cut ≈ current balance + the card's withdrawals since then (transfers are not loaded).
    let spentSince = 0
    for (const tx of input.transactions) {
      if (tx.type !== 'withdrawal' || tx.sourceId !== card.acc.id || tx.date <= cut || tx.date > today) continue
      spentSince += input.txPrimary(tx) ?? 0
    }
    schedulePayment(card, cut, Math.max(0, -card.acc.startPrimary - spentSince))
  }

  // ── Daily ledger ──
  // Card payments are listed one by one; top-ups are aggregated per (source, receiving account, month) in the output.
  const transfers: (ProjectedTransfer & { raw: number })[] = []
  const topUpTransfers = new Map<string, ProjectedTransfer & { raw: number }>()
  const transfer = (date: string, from: LedgerAccount, to: LedgerAccount, amount: number, reason: ProjectedTransfer['reason']): void => {
    from.bal -= amount
    to.bal += amount
    if (reason === 'autoTopUp') {
      const key = `${from.id}|${to.id}|${monthOf(date)}`
      const prev = topUpTransfers.get(key)
      if (prev) {
        prev.raw += amount
        return
      }
      const t = { date, fromId: from.id, toId: to.id, amountPrimary: 0, reason, raw: amount }
      topUpTransfers.set(key, t)
      transfers.push(t)
      return
    }
    transfers.push({ date, fromId: from.id, toId: to.id, amountPrimary: 0, reason, raw: amount })
  }
  const topUps = new Map<string, { acc: LedgerAccount; month: string; date: string; before: number; total: number; parts: Map<LedgerAccount, number> }>()
  // One overdraft warning per negative run of an account (from the day it goes negative until it is back ≥ 0).
  type OverdraftRun = {
    acc: LedgerAccount
    month: string
    date: string
    min: number
    minDate: string
    endDate: string | null
    cause?: Warning['cause']
    suffix: string
  }
  const overdraftRuns: OverdraftRun[] = []
  const openRuns = new Map<string, OverdraftRun>()
  const all = [...ledger.values(), unassigned]
  const incomeAcc = incomeId ? ledger.get(incomeId)! : null
  const surplusAcc = surplusId && incomeAcc ? ledger.get(surplusId)! : null
  const defaultSources = sourceIds.map((id) => ledger.get(id)!)
  const byAccountSources = new Map<string, LedgerAccount[]>()
  for (const [dest, ids] of byAccountIds) byAccountSources.set(dest, ids.map((id) => ledger.get(id)!))
  /** Sources of a destination account: its own list when configured, else the default ones (never itself). */
  const sourcesOf = (acc: LedgerAccount): LedgerAccount[] => (byAccountSources.get(acc.id) ?? defaultSources).filter((x) => x !== acc)

  // ── Reserve of an account: what it will still pay itself this month ──
  // Pay dates of the cards paid from each account (same schedule as the loop: cuts before today and in the horizon).
  const reservedCardDates = new Map<string, { card: CardState; month: string }[]>()
  {
    for (const card of cards) {
      if (card.from === UNASSIGNED_ACCOUNT) continue
      const cuts: string[] = []
      const thisMonthCut = dayOf(monthOf(today), card.cfg.cutDay)
      cuts.push(thisMonthCut < today ? thisMonthCut : dayOf(addMonthsToMonth(monthOf(today), -1), card.cfg.cutDay))
      for (const m of months) {
        const c = dayOf(m, card.cfg.cutDay)
        if (c >= today) cuts.push(c)
      }
      for (const cut of cuts) {
        const pay = payDateAfter(cut, card.cfg.payDay)
        if (pay < today || pay > horizonEnd) continue
        const list = reservedCardDates.get(pay) ?? []
        list.push({ card, month: monthOf(pay) })
        reservedCardDates.set(pay, list)
      }
    }
  }
  /** Outflows assigned to `acc` dated after `date` up to `end` (inclusive) (card payments paid from it are estimated). */
  const reserveAfter = (acc: LedgerAccount, date: string, end: string): number => {
    let r = 0
    for (let d = addDays(date, 1); d <= end; d = addDays(d, 1)) {
      for (const e of byDay.get(d) ?? []) if (e.phase === 'out' && e.acc === acc.id && e.delta < 0) r -= e.delta
      for (const { card, month } of reservedCardDates.get(d) ?? []) {
        if (card.from !== acc.id) continue
        const override = card.cfg.paymentOverrides?.find((o) => o.month === month)
        if (override) r += override.amount * card.acc.factor
        // A fixed payment never exceeds the card's debt (same cap as the payment itself).
        else if (card.cfg.rule === 'fixed') r += Math.min((card.cfg.fixedAmount ?? 0) * card.acc.factor, Math.max(0, -card.acc.bal))
        else r += cardPayments.get(d)?.find((p) => p.card === card)?.due ?? Math.max(0, -card.acc.bal)
      }
    }
    return r
  }

  // Main income of each account per month: the day of its largest income flow that month (ties → earliest).
  // Only these set the reserve window, so a small refund or a one-off interest payment does not move it.
  const mainIncome = new Map<string, Map<string, { day: string; amount: number }>>()
  for (const [d, list] of byDay) {
    for (const e of list) {
      if (e.phase !== 'income' || e.delta <= 0) continue
      const perMonth = mainIncome.get(e.acc) ?? new Map<string, { day: string; amount: number }>()
      const m = monthOf(d)
      const cur = perMonth.get(m)
      if (!cur || e.delta > cur.amount || (e.delta === cur.amount && d < cur.day)) perMonth.set(m, { day: d, amount: e.delta })
      mainIncome.set(e.acc, perMonth)
    }
  }
  /**
   * Last day covered by the reserve of `acc` at `date`: never before `monthEnd`; extended to the day before the
   * account's next main income when that income falls in the following month (an account paid at the end of the
   * month keeps what it owes until the next salary). Further incomes (quarterly, yearly, one-off) do not extend it.
   */
  const reserveEnd = (acc: LedgerAccount, date: string, monthEnd: string): string => {
    const perMonth = mainIncome.get(acc.id)
    if (!perMonth) return monthEnd
    // This month's main income still ahead: it replenishes the account, so the month is enough.
    const thisMonth = perMonth.get(monthOf(monthEnd))
    if (thisMonth && thisMonth.day > date) return monthEnd
    // Otherwise cover until the day before next month's main income (if any), never less than the month.
    const next = perMonth.get(addMonthsToMonth(monthOf(monthEnd), 1))
    if (!next) return monthEnd
    const end = addDays(next.day, -1)
    return end > monthEnd ? end : monthEnd
  }

  /** What a source can give: its balance minus its own payments until its reserve end and, for the surplus account, its minimum. */
  const availableFrom = (src: LedgerAccount, date: string, monthEnd: string): number => {
    const minimum = src.id === surplusId ? (accCfg.surplusMinBalance ?? 0) * src.factor : 0
    return Math.max(0, src.bal - reserveAfter(src, date, reserveEnd(src, date, monthEnd)) - minimum)
  }

  // ── Minimum total balance before each month's main income ──
  // incomeDate = day of the largest single income flow of the month (earliest on ties).
  const incomeDate = new Array<string | null>(n).fill(null)
  {
    const best = new Array<number>(n).fill(0)
    for (const f of input.flows) {
      if (f.kind !== 'income' || f.idx < 0 || f.idx >= n || !(f.amount > 0)) continue
      const d = f.date < today ? today : f.date
      const cur = incomeDate[f.idx]!
      if (cur === null || f.amount > best[f.idx]! || (f.amount === best[f.idx]! && d < cur)) {
        incomeDate[f.idx] = d
        best[f.idx] = f.amount
      }
    }
  }
  const totalNow = (): number => all.reduce((sum, a) => sum + a.bal, 0)
  // Candidates: the opening balance of the month, then each end-of-day total strictly before incomeDate.
  const minTotal = new Array<number>(n).fill(0)
  const minTotalDate = new Array<string | null>(n).fill(null)
  minTotal[0] = totalNow()

  let idx = 0
  for (let date = today; date <= horizonEnd; date = addDays(date, 1)) {
    while (idx < n - 1 && monthOf(date) > months[idx]!) idx++
    const month = months[idx]!
    const entries = byDay.get(date) ?? []
    // 1. income
    for (const e of entries) if (e.phase === 'income') accOf(e.acc).bal += e.delta
    // 2. card payments
    for (const { card, due } of cardPayments.get(date) ?? []) {
      const debt = Math.max(0, -card.acc.bal)
      const override = card.cfg.paymentOverrides?.find((o) => o.month === month)
      let amount: number
      if (override) amount = override.amount * card.acc.factor
      else if (card.cfg.rule === 'fixed') amount = Math.min((card.cfg.fixedAmount ?? 0) * card.acc.factor, debt)
      else amount = due
      if (amount > EPS) transfer(date, accOf(card.from), card.acc, amount, 'cardPayment')
      if (card.cfg.rule === 'fixed') {
        const after = Math.max(0, -card.acc.bal)
        if (after > card.lastDebt + EPS && !card.growingMonths.has(month)) {
          card.growingMonths.add(month)
          warnings.push({
            code: 'cardDebtGrowing',
            month,
            accountId: card.acc.id,
            date,
            amount: round2(after),
            message: `Card ${card.acc.name}: debt after the ${date} payment (${fmt(after / card.acc.factor)} ${card.acc.currency}) is higher than after the previous one (${fmt(card.lastDebt / card.acc.factor)} ${card.acc.currency}) with the fixed payment rule`,
          })
        }
        card.lastDebt = after
      }
    }
    // 3. other outflows
    for (const e of entries) if (e.phase === 'out') accOf(e.acc).bal += e.delta
    // 4. automatic top-ups: each short operating account takes from its sources in order (never from itself).
    //    Run again after the surplus (6b) so accounts fed by the surplus account get that day's surplus.
    const runTopUps = (): void => {
      for (const id of operating) {
        const acc = ledger.get(id)!
        if (acc.bal >= -EPS) continue
        const before = acc.bal
        for (const src of sourcesOf(acc)) {
          if (acc.bal >= -EPS) break
          const amount = Math.min(-acc.bal, availableFrom(src, date, lastDayOfMonth(month)))
          if (amount <= EPS) continue
          transfer(date, src, acc, amount, 'autoTopUp')
          const key = `${id}|${month}`
          const t = topUps.get(key)
          if (t) {
            t.total += amount
            t.parts.set(src, (t.parts.get(src) ?? 0) + amount)
          } else topUps.set(key, { acc, month, date, before, total: amount, parts: new Map([[src, amount]]) })
        }
      }
    }
    runTopUps()
    // 5. statement cuts (end of day)
    for (const card of cards) {
      if (date === dayOf(month, card.cfg.cutDay)) schedulePayment(card, date, Math.max(0, -card.acc.bal))
    }
    // 6. surplus: on the surplus day, what the income account keeps beyond its own reserve and buffer goes to the surplus account
    if (incomeAcc && surplusAcc) {
      const end = lastDayOfMonth(month)
      const surplusDate = accCfg.surplusDay === undefined ? end : dayOf(month, accCfg.surplusDay)
      if (date === surplusDate) {
        const amount = Math.max(0, incomeAcc.bal - reserveAfter(incomeAcc, date, reserveEnd(incomeAcc, date, end)) - (accCfg.incomeBuffer ?? 0) * incomeAcc.factor)
        if (amount > EPS) transfer(date, incomeAcc, surplusAcc, amount, 'surplus')
      }
    }
    // 6b. second top-up pass: an account whose sources include the surplus account can use what just arrived
    runTopUps()
    // 7. overdrafts, minimums and month ends
    for (const acc of all) {
      if (acc.bal < acc.min) {
        acc.min = acc.bal
        acc.minDate = date
      }
      if (acc.kind !== 'asset') continue
      const run = openRuns.get(acc.id)
      if (acc.bal < -EPS) {
        if (!run) {
          let cause: OverdraftRun['cause']
          let suffix = ''
          if (acc !== incomeAcc) {
            const others = sourcesOf(acc)
            const perAccount = byAccountSources.has(acc.id)
            if (others.length > 0 && operating.includes(acc.id)) {
              cause = 'insufficientFunds'
              const names = others.map((x) => x.name).join(', ')
              if (perAccount) {
                suffix = ` — not enough in ${names} (the ${others.length === 1 ? 'only top-up source' : 'top-up sources'} for ${acc.name}): short ${fmt(-acc.bal / acc.factor)} ${acc.currency} on ${date}`
              } else if (customSources) {
                suffix = ` — not enough funds overall: no top-up source (${names}) had anything available after its own payments`
              } else {
                suffix = ` — not enough funds overall: the income account (${others[0]!.name}) had nothing available after its own payments this month`
              }
            } else if (!operating.includes(acc.id)) {
              cause = 'notOperating'
              suffix = ' — not in operatingAccountIds, so no automatic top-ups'
            } else {
              // Code kept as 'noIncomeAccount' for back-compat: it now means "no top-up source configured".
              cause = 'noIncomeAccount'
              suffix = customSources || perAccount ? ' — no top-up source configured, so no automatic top-ups' : ' — no income account configured, so no automatic top-ups'
            }
          }
          const r: OverdraftRun = { acc, month, date, min: acc.bal, minDate: date, endDate: null, ...(cause ? { cause } : {}), suffix }
          overdraftRuns.push(r)
          openRuns.set(acc.id, r)
        } else if (acc.bal < run.min) {
          run.min = acc.bal
          run.minDate = date
        }
      } else if (run) {
        run.endDate = date
        openRuns.delete(acc.id)
      }
    }
    if (date === lastDayOfMonth(month)) for (const acc of all) acc.eom[idx] = acc.bal
    const total = totalNow()
    const inc = incomeDate[idx]!
    if ((inc === null || date < inc) && total < minTotal[idx]!) {
      minTotal[idx] = total
      minTotalDate[idx] = date
    }
    if (date === lastDayOfMonth(month) && idx + 1 < n) minTotal[idx + 1] = total
  }

  for (const t of topUps.values()) {
    const parts = [...t.parts]
    let from: string
    if (parts.length === 1) {
      const [src, amt] = parts[0]!
      const srcPart = src.currency !== t.acc.currency ? ` (${fmt(amt / src.factor)} ${src.currency})` : ''
      from = `${fmt(t.total / t.acc.factor)} ${t.acc.currency}${srcPart} from ${src.name}`
    } else {
      from = parts.map(([src, amt]) => `${fmt(amt / t.acc.factor)} ${t.acc.currency} from ${src.name}`).join(' and ')
    }
    warnings.push({
      code: 'topUpNeeded',
      month: t.month,
      accountId: t.acc.id,
      date: t.date,
      amount: round2(t.total),
      message: `${t.acc.name} would be at ${fmt(t.before / t.acc.factor)} ${t.acc.currency} on ${t.date}: transfer ${from} before that day`,
    })
  }
  for (const o of overdraftRuns) {
    warnings.push({
      code: 'overdraft',
      ...(o.cause ? { cause: o.cause } : {}),
      month: o.month,
      accountId: o.acc.id,
      date: o.date,
      amount: round2(o.min),
      message: `${o.acc.name} goes negative on ${o.date} (minimum ${fmt(o.min / o.acc.factor)} ${o.acc.currency} on ${o.minDate}); ${o.endDate ? `back to ≥ 0 on ${o.endDate}` : 'still negative at the end of the horizon'}${o.suffix}`,
    })
  }

  const minBeforeIncome: MinBeforeIncome = { value: minTotal.map(round2), date: minTotalDate, incomeDate }
  // One warning per run of consecutive months below zero: the first month in detail, the rest summarised.
  for (let i = 0; i < n; i++) {
    if (!(minBeforeIncome.value[i]! < 0)) continue
    let j = i
    while (j + 1 < n && minBeforeIncome.value[j + 1]! < 0) j++
    const when = (k: number): string => (minBeforeIncome.date[k] ? `on ${minBeforeIncome.date[k]}` : 'at the start of the month')
    const inc = minBeforeIncome.incomeDate[i]
    let worst = i
    let worstRest = -1
    for (let k = i; k <= j; k++) {
      if (minBeforeIncome.value[k]! < minBeforeIncome.value[worst]!) worst = k
      if (k > i && (worstRest < 0 || minBeforeIncome.value[k]! < minBeforeIncome.value[worstRest]!)) worstRest = k
    }
    let message = `Not enough money ${inc ? `before the income of ${inc}` : `in ${months[i]} (no income that month)`}: short ${fmt(-minBeforeIncome.value[i]!)} ${primary} (minimum ${when(i)})`
    if (j > i) {
      message += ` (also in ${j - i} following month${j - i === 1 ? '' : 's'}, worst ${fmt(-minBeforeIncome.value[worstRest]!)} ${primary} ${when(worstRest)})`
    }
    const worstDate = minBeforeIncome.date[worst]
    warnings.push({
      code: 'shortBeforeIncome',
      month: months[i]!,
      amount: minBeforeIncome.value[worst]!,
      ...(worstDate ? { date: worstDate } : {}),
      message,
    })
    i = j
  }

  // ── Rows ──
  const ordered: LedgerAccount[] = []
  const push = (acc: LedgerAccount | undefined): void => {
    if (acc && !ordered.includes(acc)) ordered.push(acc)
  }
  if (incomeAcc) push(incomeAcc)
  for (const id of operating) push(ledger.get(id))
  const byName = (a: LedgerAccount, b: LedgerAccount): number => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  for (const acc of [...ledger.values()].filter((a) => a.kind === 'asset').sort(byName)) push(acc)
  for (const acc of [...ledger.values()].filter((a) => a.kind === 'card').sort(byName)) push(acc)

  const eomPrimary = new Map<LedgerAccount, number[]>()
  for (const acc of [...ordered, unassigned]) eomPrimary.set(acc, acc.eom.map(round2))
  const showUnassigned = unassigned.eom.some((v) => round2(v) !== 0)
  // Rounding each row can leave a few cents against round2(balance): they go to unassigned when it is shown,
  // otherwise to the row with the largest balance that month.
  const check: number[] = []
  for (let i = 0; i < n; i++) {
    const target = round2(input.balance[i]!)
    const rowsNow = showUnassigned ? [...ordered, unassigned] : ordered
    const total = rowsNow.reduce((s, a) => s + eomPrimary.get(a)![i]!, 0)
    const residual = round2(target - total)
    // Only rounding is absorbed (≤ 1 cent per row); anything larger is a real mismatch and stays visible in `check`.
    if (residual !== 0 && Math.abs(residual) <= 0.01 * (rowsNow.length + 1)) {
      let dest: LedgerAccount = unassigned
      if (!showUnassigned && ordered.length > 0) {
        dest = ordered.reduce((m, a) => (Math.abs(eomPrimary.get(a)![i]!) > Math.abs(eomPrimary.get(m)![i]!) ? a : m), ordered[0]!)
      }
      eomPrimary.get(dest)![i] = round2(eomPrimary.get(dest)![i]! + residual)
    }
  }
  const finalUnassigned = showUnassigned || eomPrimary.get(unassigned)!.some((v) => v !== 0)
  const finalRows = finalUnassigned ? [...ordered, unassigned] : ordered
  for (let i = 0; i < n; i++) {
    const total = finalRows.reduce((s, a) => s + eomPrimary.get(a)![i]!, 0)
    check.push(round2(total - round2(input.balance[i]!)))
  }

  const rows: AccountBalanceRow[] = finalRows.map((acc) => {
    const primaryEom = eomPrimary.get(acc)!
    return {
      id: acc.id,
      name: acc.name,
      currency: acc.currency,
      kind: acc.kind,
      start: round2(acc.startPrimary / acc.factor),
      startPrimary: round2(acc.startPrimary),
      endOfMonth: primaryEom.map((v) => round2(v / acc.factor)),
      endOfMonthPrimary: primaryEom,
      minPrimary: round2(acc.min),
      minDate: acc.minDate,
    }
  })

  const KIND_ORDER = { bill: 0, category: 1 } as const
  const SOURCE_ORDER: Record<AccountAssignment['source'], number> = { item: 0, config: 1, inferred: 2, default: 3, unassigned: 4 }
  const assignments = [...assignmentMap.values()].sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.label.localeCompare(b.label) ||
      a.key.localeCompare(b.key) ||
      SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] ||
      a.accountId.localeCompare(b.accountId),
  )
  const outTransfers: ProjectedTransfer[] = transfers.map(({ raw, ...t }) => ({ ...t, amountPrimary: round2(raw) }))

  return { accountBalances: { rows, transfers: outTransfers, check, assignments }, minBeforeIncome, warnings }
}
