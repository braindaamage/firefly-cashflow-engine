/**
 * Balance by account: breaks the projected total balance down per asset
 * account with a daily ledger in the primary currency (card statements and
 * payments, and the single automatic policy that moves money between own
 * accounts: allocation on allocation days, the income account's residual to the
 * fund, a cover safety net at the end of each day and total shortages).
 *
 * It only redistributes what the projection already counts: every flow comes
 * from a cell of `values` (index 0 = what is still pending this month) and the
 * internal transfers move money between ledger accounts, so the sum of all rows
 * equals `balance` month by month.
 */
import { addDays, addMonthsToMonth, dayDiff, firstDayOfMonth, lastDayOfMonth, monthOf } from './dates.js'
import { defaultAccountsConfig, DEPRECATED_ACCOUNT_KEYS, UNCATEGORIZED } from './schemas.js'
import type {
  AccountAssignment,
  AccountBalanceRow,
  AccountBalances,
  AccountInput,
  CardConfig,
  CashflowConfig,
  HistoryTransaction,
  MinBeforeIncome,
  CashBeforeIncome,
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
  | { kind: 'variable'; idx: number; amount: number; category: string; itemAccountId?: string | undefined; splits?: { accountId: string; amount: number }[] | undefined }
  | { kind: 'payment'; idx: number; date: string; amount: number; accountId?: string | undefined }
  /** One-off fee of a card installment plan, charged on the card on the pay day of month `idx` (new money). */
  | { kind: 'cardFee'; idx: number; amount: number; cardAccountId: string }

export interface AccountBalancesInput {
  today: string
  months: string[]
  /** Primary currency code. */
  primary: string
  accounts: AccountInput[]
  transactions: HistoryTransaction[]
  config: CashflowConfig
  flows: FlowEvent[]
  /** Principal of the pending card installments, by payment month (primary currency). Already in the card balance: only moves when it is paid. */
  installments?: { cardAccountId: string; month: string; amount: number }[]
  /** Installments of the current month already paid (pay date before today), primary currency. Counted in the installment part of this month's payment; never projected again. */
  paidInstallments?: { cardAccountId: string; amount: number }[]
  /** Transfers of the current month up to today (those to a card account are its actual payments). */
  currentMonthTransfers?: { destinationId: string | null; amount: number; currency: string; pcAmount: number | null }[]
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
  cashBeforeIncome: CashBeforeIncome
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
  /** Balance at the moment the total reached its minimum before income, per month (primary currency, unrounded). */
  minSnap: number[]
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
      minSnap: new Array<number>(n).fill(0),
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
    minSnap: new Array<number>(n).fill(0),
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
    configIssue(`accounts.incomeAccountId ${incomeId} is not an active, non-card asset account included in the balance: no allocation`, incomeId)
    incomeId = null
  }
  // fundAccountId, or the legacy surplusAccountId when it is absent.
  const fundKey = accCfg.fundAccountId !== undefined ? 'fundAccountId' : 'surplusAccountId'
  let fundId: string | null = accCfg.fundAccountId ?? accCfg.surplusAccountId ?? null
  if (fundId && (!ledger.has(fundId) || ledger.get(fundId)!.kind === 'card' || fundId === accCfg.incomeAccountId)) {
    configIssue(`accounts.${fundKey} ${fundId} is not an active, non-card asset account included in the balance and different from incomeAccountId: no fund account`, fundId)
    fundId = null
  }
  // fundedVia: destination → source (the fund or the income account). Bad entries are warned and ignored one by one.
  const fundedViaIds = new Map<string, string>()
  for (const [dest, src] of Object.entries(accCfg.fundedVia ?? {})) {
    const d = ledger.get(dest)
    if (!d || d.kind === 'card') {
      configIssue(`accounts.fundedVia["${dest}"]: ${dest} is not an active, non-card asset account included in the balance: ignored`, dest)
    } else if (src === dest) {
      configIssue(`accounts.fundedVia["${dest}"]: the source must be different from the destination: ignored`, dest)
    } else if (src !== fundId && src !== incomeId) {
      configIssue(`accounts.fundedVia["${dest}"]: source ${src} is not the (valid) fund account or income account: ignored`, dest)
    } else fundedViaIds.set(dest, src)
  }
  // Options removed in 0.6.0: accepted and ignored, one warning listing them.
  // Empty lists/objects and null were the old defaults: only a meaningful value is worth a warning.
  const meaningful = (v: unknown): boolean =>
    v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) && !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0)
  const deprecated = DEPRECATED_ACCOUNT_KEYS.filter((k) => meaningful(accCfg[k]))
  if (deprecated.length > 0) {
    const one = deprecated.length === 1
    warnings.push({
      code: 'deprecatedConfig',
      message: `accounts: ${deprecated.join(', ')} ${one ? 'is' : 'are'} ignored since 0.6.0 (money between own accounts follows one automatic policy): remove ${one ? 'it' : 'them'} from the configuration`,
    })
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
  // Card installment fees: charged on the card on its pay day (before the payment), and billed in that month's statement.
  const feeCharges = new Map<string, { card: CardState; amount: number }[]>()
  const feeBilled = new Map<string, number>()
  for (const f of input.flows) {
    if (f.idx < 0 || f.idx >= n || f.amount === 0) continue
    if (f.kind === 'cardFee') {
      const card = cards.find((c) => c.acc.id === f.cardAccountId)
      const month = months[f.idx]!
      if (card) {
        const payDate = dayOf(month, card.cfg.payDay)
        const date = payDate < today ? today : payDate
        const list = feeCharges.get(date) ?? []
        list.push({ card, amount: f.amount })
        feeCharges.set(date, list)
        feeBilled.set(`${card.acc.id}|${month}`, (feeBilled.get(`${card.acc.id}|${month}`) ?? 0) + f.amount)
      } else {
        // Card not modelled: the fee is an outflow of its ledger account (or unassigned).
        const first = firstDayOfMonth(month)
        add(first < today ? today : first, { phase: 'out', acc: ledger.has(f.cardAccountId) ? f.cardAccountId : UNASSIGNED_ACCOUNT, delta: -f.amount })
      }
      monthFlow[f.idx]! -= f.amount
      continue
    }
    if (f.kind === 'variable') {
      const { acc, source } = pick(
        [
          { id: f.itemAccountId, source: 'item', what: `categoryOverride of ${f.category}` },
          { id: accCfg.categoryAccounts?.[f.category], source: 'config', what: `accounts.categoryAccounts["${f.category}"]` },
        ],
        categoryAccount.get(f.category),
      )
      // Fixed parts paid from other accounts (already scaled and capped in compute.ts); an unusable account falls back into the remainder.
      let rest = f.amount
      const parts: { acc: string; amount: number }[] = []
      for (const sp of f.splits ?? []) {
        if (sp.amount === 0 || !usable(sp.accountId, `categoryOverride of ${f.category} accountSplits`)) continue
        parts.push({ acc: sp.accountId, amount: sp.amount })
        rest -= sp.amount
        record('category', f.category, f.category, sp.accountId, 'split')
      }
      if (rest < 0) rest = 0
      record('category', f.category, f.category, acc, source)
      const start = f.idx === 0 ? today : firstDayOfMonth(months[f.idx]!)
      const end = lastDayOfMonth(months[f.idx]!)
      const days = dayDiff(start, end) + 1
      for (let k = 0; k < days; k++) {
        const d = addDays(start, k)
        add(d, { phase: 'out', acc, delta: -(f.amount - parts.reduce((s, x) => s + x.amount, 0)) / days })
        for (const x of parts) add(d, { phase: 'out', acc: x.acc, delta: -x.amount / days })
      }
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
  // Statement of the payment of month `payMonth`: the card debt minus the deferred principal still pending then (this
  // month's included, it is added back below), plus the principal billed this month and the fees billed this month.
  const installments = input.installments ?? []
  const pendingFrom = (card: CardState, payMonth: string): { pending: number; billed: number } => {
    let billed = 0
    let pending = 0
    for (const x of installments) {
      if (x.cardAccountId !== card.acc.id || x.month < payMonth) continue
      pending += x.amount
      if (x.month === payMonth) billed += x.amount
    }
    return { pending, billed }
  }
  const statementDue = (card: CardState, debt: number, payMonth: string): number => {
    const { pending, billed } = pendingFrom(card, payMonth)
    return Math.max(0, debt - pending) + billed + (feeBilled.get(`${card.acc.id}|${payMonth}`) ?? 0)
  }
  const exceedWarned = new Set<string>()
  // Per card: payments actually transferred and the installment part of them, by month (primary currency, unrounded).
  const cardPaid = new Map<string, { payment: number[]; installments: number[]; actual: number[] }>()
  for (const card of cards) cardPaid.set(card.acc.id, { payment: months.map(() => 0), installments: months.map(() => 0), actual: months.map(() => 0) })
  // Actual payments of the current month: transfers into the card (primary via pc amount or rate). Already in the current balances.
  for (const t of input.currentMonthTransfers ?? []) {
    const paid = t.destinationId === null ? undefined : cardPaid.get(t.destinationId)
    if (!paid) continue
    const f = input.factorOf(t.currency)
    const v = t.pcAmount ?? (f === null ? null : t.amount * f)
    if (v === null) continue
    paid.actual[0]! += v
    paid.payment[0]! += v
  }
  const schedulePayment = (card: CardState, cut: string, debt: number): void => {
    const date = payDateAfter(cut, card.cfg.payDay)
    if (date < today || date > horizonEnd) return
    const payMonth = monthOf(date)
    const due = statementDue(card, debt, payMonth)
    const pending = pendingFrom(card, payMonth).pending
    if (card.cfg.rule === 'statement' && pending > debt + EPS && !exceedWarned.has(card.acc.id)) {
      exceedWarned.add(card.acc.id)
      warnings.push({
        code: 'installmentsExceedDebt',
        month: payMonth,
        accountId: card.acc.id,
        amount: round2(pending - debt),
        message: `Card ${card.acc.name}: pending installment principal (${fmt(pending / card.acc.factor)} ${card.acc.currency}) at the cut of ${cut} is greater than the card debt (${fmt(debt / card.acc.factor)} ${card.acc.currency}): the payment is capped at the debt. Delete finished plans`,
      })
    }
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
  // Card payments are listed one by one; allocation and fund transfers per (reason, from, to, day); cover per (reason, from, to, month).
  const transfers: (ProjectedTransfer & { raw: number })[] = []
  const aggregated = new Map<string, ProjectedTransfer & { raw: number }>()
  const transfer = (date: string, from: LedgerAccount, to: LedgerAccount, amount: number, reason: ProjectedTransfer['reason']): void => {
    from.bal -= amount
    to.bal += amount
    if (reason === 'cardPayment') {
      transfers.push({ date, fromId: from.id, toId: to.id, amountPrimary: 0, reason, raw: amount })
      return
    }
    // Allocation and fund transfers happen on a few known days: listed per day, so a small move today and the salary-day
    // move are not merged under today's date. Only cover (end-of-day safety net) is aggregated per month.
    const key = reason === 'cover' ? `${reason}|${from.id}|${to.id}|${monthOf(date)}` : `${reason}|${from.id}|${to.id}|${date}`
    const prev = aggregated.get(key)
    if (prev) {
      prev.raw += amount
      return
    }
    const t = { date, fromId: from.id, toId: to.id, amountPrimary: 0, reason, raw: amount }
    aggregated.set(key, t)
    transfers.push(t)
  }
  const all = [...ledger.values(), unassigned]
  const incomeAcc = incomeId ? ledger.get(incomeId)! : null
  const fundAcc = fundId ? ledger.get(fundId)! : null
  /** Accounts that back the others, in order: the income account, then the fund. */
  const sources = [incomeAcc, fundAcc].filter((x): x is LedgerAccount => x !== null)

  // ── Estimated card payments and reserves ──
  // Pay dates of the cards paid from each account (same schedule as the loop: cuts before today and in the horizon).
  const reservedCardDates = new Map<string, { card: CardState; month: string; cut: string }[]>()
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
      list.push({ card, month: monthOf(pay), cut })
      reservedCardDates.set(pay, list)
    }
  }
  /**
   * Card debt projected at its cut, seen from `from` (end of that day): today's debt plus the charges (minus refunds)
   * assigned to the card after `from` up to the cut. Before 0.14.1 only today's debt was used, so charges between the
   * salary day and the cut were missing from the allocation and needed a cover later.
   */
  const debtAtCut = (card: CardState, from: string, cut: string): number => {
    let debt = -card.acc.bal
    for (let d = addDays(from, 1); d <= cut; d = addDays(d, 1)) {
      for (const e of byDay.get(d) ?? []) if (e.acc === card.acc.id) debt -= e.delta
    }
    return Math.max(0, debt)
  }
  /** Estimated card payments taken from `acc` on day `d`, seen from `from`: the month's override, the fixed amount (capped by the debt) or the statement. */
  const cardOutOn = (acc: LedgerAccount, d: string, from: string): number => {
    let r = 0
    for (const { card, month, cut } of reservedCardDates.get(d) ?? []) {
      if (card.from !== acc.id) continue
      const override = card.cfg.paymentOverrides?.find((o) => o.month === month)
      const debt = cut > from ? debtAtCut(card, from, cut) : Math.max(0, -card.acc.bal)
      if (override) r += override.amount * card.acc.factor
      // A fixed payment never exceeds the card's debt (same cap as the payment itself).
      else if (card.cfg.rule === 'fixed') r += Math.min((card.cfg.fixedAmount ?? 0) * card.acc.factor, debt)
      else r += cardPayments.get(d)?.find((p) => p.card === card)?.due ?? statementDue(card, debt, month)
    }
    return r
  }
  /** Outflows assigned to `acc` dated after `date` up to `end` (inclusive), card payments from it included (estimated). */
  const reserveAfter = (acc: LedgerAccount, date: string, end: string): number => {
    let r = 0
    for (let d = addDays(date, 1); d <= end; d = addDays(d, 1)) {
      for (const e of byDay.get(d) ?? []) if (e.phase === 'out' && e.acc === acc.id && e.delta < 0) r -= e.delta
      r += cardOutOn(acc, d, date)
    }
    return r
  }
  /**
   * What `acc` needs, cumulatively, to stay ≥ 0 at the end of each day of [date, end], projecting from its current
   * balance only its own flows and estimated card payments: entry k is −(lowest end-of-day balance up to day k), ≥ 0.
   * The last entry is the account's need for the whole window.
   */
  const needCurve = (acc: LedgerAccount, date: string, end: string): number[] => {
    let bal = acc.bal
    let low = Math.min(0, bal)
    const curve = [-low]
    for (let d = addDays(date, 1); d <= end; d = addDays(d, 1)) {
      for (const e of byDay.get(d) ?? []) if (e.acc === acc.id) bal += e.delta
      bal -= cardOutOn(acc, d, date)
      if (bal < low) low = bal
      curve.push(-low)
    }
    return curve
  }

  // ── Spending accounts and allocation days ──
  // Spending accounts: non-card ledger assets other than the income and fund accounts with any assigned outflow or card payment from them.
  const spendingIds = new Set<string>()
  for (const list of byDay.values()) for (const e of list) if (e.phase === 'out' && e.delta < 0) spendingIds.add(e.acc)
  for (const card of cards) spendingIds.add(card.from)
  const byName = (a: LedgerAccount, b: LedgerAccount): number => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  const spending = [...ledger.values()]
    .filter((a) => a.kind === 'asset' && a !== incomeAcc && a !== fundAcc && spendingIds.has(a.id))
    .sort(byName)
  // Main income of each account per month: the day of its largest income flow that month (ties → earliest).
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
  // Allocation days: today and each main-income day of the income account (none without an income account).
  const allocationDays: string[] = []
  if (incomeAcc) {
    const days = new Set<string>([today])
    for (const { day } of mainIncome.get(incomeAcc.id)?.values() ?? []) if (day >= today && day <= horizonEnd) days.add(day)
    allocationDays.push(...[...days].sort())
  }
  const allocationSet = new Set(allocationDays)
  /** Last day of the window that starts at `date`: the day before the next allocation day, else the end of the following month (capped at the horizon). */
  const windowEnd = (date: string): string => {
    const next = allocationDays.find((d) => d > date)
    if (next) return addDays(next, -1)
    const end = lastDayOfMonth(addMonthsToMonth(monthOf(date), 1))
    return end < horizonEnd ? end : horizonEnd
  }
  /** Sources of an account in fundedVia: only its configured one. */
  const fundedSource = (acc: LedgerAccount): LedgerAccount[] | undefined => {
    const id = fundedViaIds.get(acc.id)
    return id === undefined ? undefined : [ledger.get(id)!]
  }
  /** What a source can give at `date`: its balance above its own payments until `end`. */
  const availableFrom = (src: LedgerAccount, date: string, end: string): number => Math.max(0, src.bal - reserveAfter(src, date, end))
  /** Moves up to `amount` to `to` from the sources in order (never from itself); returns what is still missing. */
  const takeFromSources = (
    date: string,
    to: LedgerAccount,
    amount: number,
    end: string,
    reason: ProjectedTransfer['reason'],
    from: LedgerAccount[] = sources,
  ): number => {
    let missing = amount
    for (const src of from) {
      if (missing <= EPS) break
      if (src === to) continue
      const give = Math.min(missing, availableFrom(src, date, end))
      if (give <= EPS) continue
      transfer(date, src, to, give, reason)
      missing -= give
    }
    return missing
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
  // Same window for the CASH (non-card rows: 'asset' and 'unassigned'), with its own minimum and date.
  const cashNow = (): number => all.reduce((sum, a) => (a.kind === 'card' ? sum : sum + a.bal), 0)
  const minCash = new Array<number>(n).fill(0)
  const minCashDate = new Array<string | null>(n).fill(null)
  minCash[0] = cashNow()
  /** Records every account's balance as the one at the current minimum of month `i`. */
  const snapshot = (i: number): void => {
    for (const a of all) a.minSnap[i] = a.bal
  }
  snapshot(0)

  // Total shortages: one run per stretch of consecutive days with some non-card asset account still below 0.
  type ShortRun = { date: string; month: string; first: { acc: LedgerAccount; short: number }[]; worst: number; worstDate: string }
  const shortRuns: ShortRun[] = []
  let openShort: ShortRun | null = null
  const assets = [...ledger.values()].filter((a) => a.kind === 'asset')
  // Cover order: spending accounts, then the income account and the fund, then any other asset.
  const coverOrder = [...spending, ...sources, ...assets.filter((a) => !spending.includes(a) && !sources.includes(a)).sort(byName)]

  let idx = 0
  for (let date = today; date <= horizonEnd; date = addDays(date, 1)) {
    while (idx < n - 1 && monthOf(date) > months[idx]!) idx++
    const month = months[idx]!
    const entries = byDay.get(date) ?? []
    // 1. income
    for (const e of entries) if (e.phase === 'income') accOf(e.acc).bal += e.delta
    // 2. card payments (the fees of the installment plans are charged first, so the payment clears them)
    for (const { card, amount } of feeCharges.get(date) ?? []) card.acc.bal -= amount
    for (const { card, due } of cardPayments.get(date) ?? []) {
      const debt = Math.max(0, -card.acc.bal)
      const override = card.cfg.paymentOverrides?.find((o) => o.month === month)
      let amount: number
      if (override) amount = override.amount * card.acc.factor
      else if (card.cfg.rule === 'fixed') amount = Math.min((card.cfg.fixedAmount ?? 0) * card.acc.factor, debt)
      else amount = due
      // Never pay more than the debt on the pay day (after the fee is charged): a stale plan cannot leave the card in credit.
      amount = Math.min(amount, debt)
      if (amount > EPS) {
        transfer(date, accOf(card.from), card.acc, amount, 'cardPayment')
        const paid = cardPaid.get(card.acc.id)!
        paid.payment[idx]! += amount
        // Installment part: principal and fees billed in this payment's month, never more than what was paid (0 with the fixed rule).
        if (card.cfg.rule === 'statement') {
          const billed = pendingFrom(card, month).billed + (feeBilled.get(`${card.acc.id}|${month}`) ?? 0)
          paid.installments[idx]! += Math.min(amount, billed)
        }
      }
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
    // 4. statement cuts (end of day)
    for (const card of cards) {
      if (date === dayOf(month, card.cfg.cutDay)) schedulePayment(card, date, Math.max(0, -card.acc.bal))
    }
    const end = windowEnd(date)
    // 5. allocation: each spending account gets what it needs until the next allocation day, then the income
    //    account's residual (above its own reserve) goes to the fund.
    //    Needs are served in date order (earliest first, then by account name), so when money is short an early
    //    payment is not starved by a later one; with enough money each account gets exactly its need.
    if (incomeAcc && allocationSet.has(date)) {
      // Needs are served by date within each group: first the accounts funded from the income account (those without
      // fundedVia take the income account, then the fund; those with fundedVia → income only the income account), then,
      // after the income residual has gone to the fund, the accounts funded from the fund (only from it).
      const serve = (group: LedgerAccount[]): void => {
        const curves = group.map((acc) => ({ acc, curve: needCurve(acc, date, end), given: 0 }))
        const days = curves[0]?.curve.length ?? 0
        for (let k = 0; k < days; k++) {
          for (const c of curves) {
            const missing = c.curve[k]! - c.given
            if (missing <= EPS) continue
            c.given += missing - takeFromSources(date, c.acc, missing, end, 'allocation', fundedSource(c.acc))
          }
        }
      }
      // Accounts funded from the income account (fundedVia → income, or no fundedVia) are served BEFORE the residual
      // leaves for the fund; only accounts funded from the fund wait for it.
      const viaFund = (a: LedgerAccount): boolean => fundedViaIds.has(a.id) && fundedViaIds.get(a.id) !== incomeAcc.id
      serve(spending.filter((a) => !viaFund(a)))
      if (fundAcc) {
        const residual = availableFrom(incomeAcc, date, end)
        if (residual > EPS) transfer(date, incomeAcc, fundAcc, residual, 'fund')
      }
      serve(spending.filter((a) => viaFund(a)))
    }
    // 6. cover: any non-card asset account below 0 takes from the income account, then the fund.
    for (const acc of coverOrder) if (acc.bal < -EPS) takeFromSources(date, acc, -acc.bal, end, 'cover', fundedSource(acc))
    // 7. minimums, total shortages and month ends
    for (const acc of all) {
      if (acc.bal < acc.min) {
        acc.min = acc.bal
        acc.minDate = date
      }
    }
    const short = assets.filter((a) => a.bal < -EPS).map((acc) => ({ acc, short: -acc.bal }))
    if (short.length > 0) {
      const totalShort = short.reduce((s, x) => s + x.short, 0)
      if (!openShort) {
        openShort = { date, month, first: short.sort((a, b) => b.short - a.short), worst: totalShort, worstDate: date }
        shortRuns.push(openShort)
      } else if (totalShort > openShort.worst + EPS) {
        openShort.worst = totalShort
        openShort.worstDate = date
      }
    } else openShort = null
    if (date === lastDayOfMonth(month)) for (const acc of all) acc.eom[idx] = acc.bal
    const total = totalNow()
    const inc = incomeDate[idx]!
    if ((inc === null || date < inc) && total < minTotal[idx]!) {
      minTotal[idx] = total
      minTotalDate[idx] = date
      snapshot(idx)
    }
    const cash = cashNow()
    if ((inc === null || date < inc) && cash < minCash[idx]!) {
      minCash[idx] = cash
      minCashDate[idx] = date
    }
    if (date === lastDayOfMonth(month) && idx + 1 < n) {
      minCash[idx + 1] = cash
      minTotal[idx + 1] = total
      snapshot(idx + 1)
    }
  }

  // Runs that start in the same month as, or the month after, the previous one are merged into one warning.
  const merged: (ShortRun & { lastMonth: string; runs: number })[] = []
  for (const r of shortRuns) {
    const prev = merged[merged.length - 1]
    if (prev && (r.month === prev.lastMonth || r.month === addMonthsToMonth(prev.lastMonth, 1))) {
      prev.lastMonth = r.month
      prev.runs++
      if (r.worst > prev.worst) {
        prev.worst = r.worst
        prev.worstDate = r.worstDate
      }
    } else merged.push({ ...r, lastMonth: r.month, runs: 1 })
  }
  for (const r of merged) {
    const who = r.first.map(({ acc, short }) => `${acc.name} short ${fmt(short / acc.factor)} ${acc.currency}`).join(', ')
    warnings.push({
      code: 'insufficientFunds',
      month: r.month,
      accountId: r.first[0]!.acc.id,
      date: r.date,
      amount: round2(-r.worst),
      message: `Not enough money in the income account and the fund from ${r.date}: ${who} (worst total shortfall of all accounts ${fmt(r.worst)} ${primary} on ${r.worstDate}${r.runs > 1 ? `; ${r.runs} short periods until ${r.lastMonth}` : ''}). Money sitting in other accounts is not used`,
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

  const cashBeforeIncome: CashBeforeIncome = { value: minCash.map(round2), date: minCashDate }
  for (let i = 0; i < n; i++) {
    if (!(cashBeforeIncome.value[i]! < 0)) continue
    let j = i
    while (j + 1 < n && cashBeforeIncome.value[j + 1]! < 0) j++
    const when = (k: number): string => (cashBeforeIncome.date[k] ? `on ${cashBeforeIncome.date[k]}` : 'at the start of the month')
    const inc = minBeforeIncome.incomeDate[i]
    let worst = i
    let worstRest = -1
    for (let k = i; k <= j; k++) {
      if (cashBeforeIncome.value[k]! < cashBeforeIncome.value[worst]!) worst = k
      if (k > i && (worstRest < 0 || cashBeforeIncome.value[k]! < cashBeforeIncome.value[worstRest]!)) worstRest = k
    }
    let message = `Not enough cash in the accounts ${inc ? `before the income of ${inc}` : `in ${months[i]} (no income that month)`}: short ${fmt(-cashBeforeIncome.value[i]!)} ${primary} (minimum ${when(i)})`
    if (j > i) {
      message += ` (also in ${j - i} following month${j - i === 1 ? '' : 's'}, worst ${fmt(-cashBeforeIncome.value[worstRest]!)} ${primary} ${when(worstRest)})`
    }
    message += '; card debt not counted'
    const worstDate = cashBeforeIncome.date[worst]
    warnings.push({
      code: 'shortCashBeforeIncome',
      month: months[i]!,
      amount: cashBeforeIncome.value[worst]!,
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
  if (fundAcc) push(fundAcc)
  for (const acc of [...ledger.values()].filter((a) => a.kind === 'asset').sort(byName)) push(acc)
  for (const acc of [...ledger.values()].filter((a) => a.kind === 'card').sort(byName)) push(acc)

  const eomPrimary = new Map<LedgerAccount, number[]>()
  for (const acc of [...ordered, unassigned]) eomPrimary.set(acc, acc.eom.map(round2))
  // Unassigned is shown when it holds money at a month end or at a month's minimum before income.
  const showUnassigned = unassigned.eom.some((v) => round2(v) !== 0) || unassigned.minSnap.some((v) => round2(v) !== 0)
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

  // Same for the balances at the minimum before income: they must add up to round2(minBeforeIncome.value).
  const minPrimary = new Map<LedgerAccount, number[]>()
  for (const acc of finalRows) minPrimary.set(acc, acc.minSnap.map(round2))
  const checkMinBeforeIncome: number[] = []
  for (let i = 0; i < n; i++) {
    const target = minBeforeIncome.value[i]!
    const residual = round2(target - finalRows.reduce((s, a) => s + minPrimary.get(a)![i]!, 0))
    if (residual !== 0 && Math.abs(residual) <= 0.01 * (finalRows.length + 1) && finalRows.length > 0) {
      const dest = finalUnassigned
        ? unassigned
        : ordered.reduce((m, a) => (Math.abs(minPrimary.get(a)![i]!) > Math.abs(minPrimary.get(m)![i]!) ? a : m), ordered[0]!)
      minPrimary.get(dest)![i] = round2(minPrimary.get(dest)![i]! + residual)
    }
    checkMinBeforeIncome.push(round2(finalRows.reduce((s, a) => s + minPrimary.get(a)![i]!, 0) - target))
  }

  const rows: AccountBalanceRow[] = finalRows.map((acc) => {
    const primaryEom = eomPrimary.get(acc)!
    const primaryMin = minPrimary.get(acc)!
    let card: AccountBalanceRow['card']
    const paid = cardPaid.get(acc.id)
    if (acc.kind === 'card' && paid) {
      const own = installments.filter((x) => x.cardAccountId === acc.id)
      const remaining = months.map((m) => round2(own.filter((x) => x.month > m).reduce((s, x) => s + x.amount, 0)))
      const perCard = (v: number[]): number[] => v.map((x) => round2(x / acc.factor))
      // Installments already paid this month count in this month's payment (never above it).
      const paidInst = (input.paidInstallments ?? []).filter((x) => x.cardAccountId === acc.id).reduce((s, x) => s + x.amount, 0)
      const instRaw = paid.installments.slice()
      instRaw[0] = Math.min(instRaw[0]! + paidInst, paid.payment[0]!)
      const inst = instRaw.map(round2)
      card = {
        payment: perCard(paid.payment),
        paymentPrimary: paid.payment.map(round2),
        paymentActual: perCard(paid.actual),
        paymentActualPrimary: paid.actual.map(round2),
        installments: perCard(instRaw),
        installmentsPrimary: inst,
        installmentsRemaining: perCard(remaining),
        installmentsRemainingPrimary: remaining,
        hasInstallments: own.some((x) => x.month <= months[n - 1]!),
      }
    }
    return {
      id: acc.id,
      name: acc.name,
      currency: acc.currency,
      kind: acc.kind,
      start: round2(acc.startPrimary / acc.factor),
      startPrimary: round2(acc.startPrimary),
      endOfMonth: primaryEom.map((v) => round2(v / acc.factor)),
      endOfMonthPrimary: primaryEom,
      minBeforeIncome: primaryMin.map((v) => round2(v / acc.factor)),
      minBeforeIncomePrimary: primaryMin,
      minPrimary: round2(acc.min),
      minDate: acc.minDate,
      ...(card ? { card } : {}),
    }
  })

  const KIND_ORDER = { bill: 0, category: 1 } as const
  const SOURCE_ORDER: Record<AccountAssignment['source'], number> = { item: 0, config: 1, inferred: 2, default: 3, unassigned: 4, split: 5 }
  const assignments = [...assignmentMap.values()].sort(
    (a, b) =>
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.label.localeCompare(b.label) ||
      a.key.localeCompare(b.key) ||
      SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] ||
      a.accountId.localeCompare(b.accountId),
  )
  const outTransfers: ProjectedTransfer[] = transfers.map(({ raw, ...t }) => ({ ...t, amountPrimary: round2(raw) }))

  return { accountBalances: { rows, transfers: outTransfers, check, checkMinBeforeIncome, assignments }, minBeforeIncome, cashBeforeIncome, warnings }
}
