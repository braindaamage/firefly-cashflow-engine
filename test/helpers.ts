import { defaultConfig, emptyItemsDoc } from '../src/index.js'
import type {
  AccountInput,
  BillInput,
  CashflowConfig,
  HistoryTransaction,
  IncomeItem,
  PaymentItem,
  ProjectionData,
} from '../src/index.js'

export function account(p: Partial<AccountInput> & { id: string }): AccountInput {
  return {
    name: `Account ${p.id}`,
    type: 'asset',
    role: 'defaultAsset',
    active: true,
    currentBalance: 0,
    currency: 'EUR',
    pcCurrentBalance: null,
    liabilityType: null,
    ...p,
  }
}

export function bill(p: Partial<BillInput> & { id: string }): BillInput {
  return {
    name: `Bill ${p.id}`,
    active: true,
    currency: 'EUR',
    amountMin: 10,
    amountMax: 10,
    pcAmountMin: null,
    pcAmountMax: null,
    startDate: '2026-01-01',
    repeatFreq: 'monthly',
    skip: 0,
    endDate: null,
    extensionDate: null,
    paidDatesThisMonth: [],
    ...p,
  }
}

let journal = 1000
export function tx(p: Partial<HistoryTransaction> & { date: string; amount: number }): HistoryTransaction {
  journal++
  return {
    journalId: String(journal),
    groupId: String(journal),
    type: 'withdrawal',
    currency: 'EUR',
    pcAmount: null,
    category: 'Supermercado',
    billId: null,
    sourceId: '1',
    sourceType: 'Asset account',
    destinationId: '99',
    destinationType: 'Expense account',
    description: 'tx',
    ...p,
  }
}

export function payment(p: Partial<PaymentItem> & { id: string; date: string; amount: number }): PaymentItem {
  return { kind: 'payment', status: 'fixed', currency: 'EUR', description: `Pago ${p.id}`, ...p } as PaymentItem
}

export function income(p: Partial<IncomeItem> & { id: string; date: string; amount: number }): IncomeItem {
  return { kind: 'income', status: 'fixed', currency: 'EUR', description: `Ingreso ${p.id}`, ...p } as IncomeItem
}

export function config(p: Partial<CashflowConfig> = {}): CashflowConfig {
  return { ...defaultConfig(), ...p }
}

export function data(p: Partial<ProjectionData> = {}): ProjectionData {
  return {
    today: '2026-11-29',
    currency: { code: 'EUR', decimalPlaces: 2 },
    accounts: [],
    bills: [],
    transactions: [],
    ratesUsed: {},
    missingRates: [],
    itemsDoc: emptyItemsDoc(),
    config: defaultConfig(),
    historyRange: { from: '2026-05-01', to: '2026-11-29' },
    ...p,
  }
}

/** Minimal fake Firefly API: routes by method + path (without /api/v1 and query) → handler. */
export interface FakeCall {
  method: string
  url: string
  path: string
  query: Record<string, string>
  body: unknown
  headers: Record<string, string>
}

export type Handler = (call: FakeCall) => { status: number; body?: unknown } | undefined

export function fakeFetch(handler: Handler) {
  const calls: FakeCall[] = []
  const fn = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const u = new URL(url)
    const path = u.pathname.replace(/^\/api\/v1/, '')
    const query: Record<string, string> = {}
    u.searchParams.forEach((v, k) => (query[k] = v))
    const call: FakeCall = {
      method: init.method ?? 'GET',
      url,
      path,
      query,
      body: init.body ? JSON.parse(init.body) : undefined,
      headers: init.headers ?? {},
    }
    calls.push(call)
    const res = handler(call) ?? { status: 404, body: { message: 'Not found' } }
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      statusText: String(res.status),
      json: async () => res.body,
      text: async () => JSON.stringify(res.body ?? ''),
    }
  }
  return { fetch: fn, calls }
}

export function page<T>(data: T[], current = 1, total = 1) {
  return { data, meta: { pagination: { total: data.length, count: data.length, per_page: 500, current_page: current, total_pages: total } } }
}
