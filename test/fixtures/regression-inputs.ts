/**
 * Rich inputs without Firefly budgets. Their 0.18.0 output is stored in `fixtures/v0180/*.json`
 * (generated with the 0.18.0 engine) and `v0190.test.ts` checks that 0.19.0 gives exactly the same.
 */
import { defaultConfig, emptyItemsDoc } from '../../src/index.js'
import type { AccountInput, BillInput, CashflowConfig, ComputeInput, HistoryTransaction, Item, ProjectionData } from '../../src/index.js'

let j = 5000
function t(p: Partial<HistoryTransaction> & { date: string; amount: number }): HistoryTransaction {
  j++
  return {
    journalId: String(j),
    groupId: String(j),
    type: 'withdrawal',
    currency: 'EUR',
    pcAmount: null,
    category: 'Supermercado',
    billId: null,
    sourceId: '1',
    sourceType: 'Asset account',
    destinationId: '99',
    destinationType: 'Expense account',
    description: `tx ${j}`,
    ...p,
  }
}
const acc = (p: Partial<AccountInput> & { id: string }): AccountInput => ({
  name: `Account ${p.id}`, type: 'asset', role: 'defaultAsset', active: true, currentBalance: 0, currency: 'EUR', pcCurrentBalance: null, liabilityType: null, ...p,
})
const bil = (p: Partial<BillInput> & { id: string }): BillInput => ({
  name: `Bill ${p.id}`, active: true, currency: 'EUR', amountMin: 10, amountMax: 10, pcAmountMin: null, pcAmountMax: null,
  startDate: '2026-01-01', repeatFreq: 'monthly', skip: 0, endDate: null, extensionDate: null, paidDatesThisMonth: [], ...p,
})

function history(): HistoryTransaction[] {
  j = 5000
  const out: HistoryTransaction[] = []
  const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
  months.forEach((m, k) => {
    out.push(t({ date: `${m}-03`, amount: 210.4 + k * 13.1, category: 'Supermercado', sourceId: '1' }))
    out.push(t({ date: `${m}-09`, amount: 55.55 + k, category: 'Restaurantes', sourceId: '3' }))
    if (k % 2 === 0) out.push(t({ date: `${m}-12`, amount: 120 + k * 7, category: 'Ropa', sourceId: '3' }))
    if (k % 3 === 0) out.push(t({ date: `${m}-15`, amount: 80, category: 'Compras', sourceId: '1' }))
    out.push(t({ date: `${m}-20`, amount: 33.33, billId: 'b1', category: 'Casa', sourceId: '1' }))
    out.push(t({ date: `${m}-21`, amount: 40, category: 'Salidas', sourceId: '3' }))
    out.push(t({ date: `${m}-25`, amount: 300, category: 'Impuestos', sourceId: '1' }))
    out.push(t({ date: `${m}-28`, amount: 12.5, category: null, sourceId: '1', currency: 'USD' }))
    out.push(t({ date: `${m}-27`, amount: 2500, type: 'deposit', category: 'Sueldo', sourceId: '50', sourceType: 'Revenue account', destinationId: '1', destinationType: 'Asset account' }))
  })
  // Current month (2026-12) up to today.
  out.push(t({ date: '2026-12-01', amount: 149.3, category: 'Ropa', sourceId: '3' }))
  out.push(t({ date: '2026-12-01', amount: 64.2, category: 'Supermercado', sourceId: '1' }))
  out.push(t({ date: '2026-12-01', amount: 18, category: 'Salidas', sourceId: '3' }))
  out.push(t({ date: '2026-12-01', amount: 9.99, category: 'Otros', sourceId: '1' }))
  return out
}

const baseConfig = (p: Partial<CashflowConfig> = {}): CashflowConfig => ({ ...defaultConfig(), horizonMonths: 6, ...p })

function input(items: Item[], cfg: CashflowConfig, d: Partial<ProjectionData> = {}): ComputeInput {
  const today = '2026-12-01'
  const data: ProjectionData = {
    today,
    currency: { code: 'EUR', decimalPlaces: 2 },
    accounts: [
      acc({ id: '1', name: 'Main', currentBalance: 3200.45 }),
      acc({ id: '2', name: 'Savings', currentBalance: 5000 }),
      acc({ id: '3', name: 'Visa', role: 'ccAsset', currentBalance: -412.37 }),
    ],
    bills: [bil({ id: 'b1', name: 'Luz', amountMin: 33.33, amountMax: 33.33, startDate: '2026-01-20' })],
    transactions: history(),
    ratesUsed: { USD: { factor: 0.9, date: '2026-11-28', source: 'firefly' } },
    missingRates: [],
    itemsDoc: emptyItemsDoc(),
    config: cfg,
    historyRange: { from: '2026-06-01', to: today },
    ...d,
  }
  return { today, data, config: cfg, items }
}

const overrides: Item[] = [
  { id: 'ropa-en-compras', kind: 'categoryOverride', status: 'fixed', category: 'Ropa', from: '2026-12', to: '2030-12', amount: 0, currency: 'EUR' },
  { id: 'compras-presupuesto', kind: 'categoryOverride', status: 'estimated', category: 'Compras', from: '2026-12', to: '2030-12', amount: 300, currency: 'EUR',
    schedule: [{ from: '2027-03', to: '2027-04', amount: 450 }] },
  { id: 'salidas-presupuesto', kind: 'categoryOverride', status: 'fixed', category: 'Salidas', from: '2026-12', to: '2030-12', amount: 200, currency: 'EUR', accountId: '3',
    accountSplits: [{ accountId: '2', amount: 50, currency: 'EUR', from: '2027-01' }] },
  { id: 'super-usd', kind: 'categoryOverride', status: 'estimated', category: 'Supermercado', from: '2027-02', amount: 260, currency: 'USD' },
  { id: 'pago-1', kind: 'payment', status: 'fixed', date: '2026-12-10', amount: 120, currency: 'EUR', description: 'Seguro coche', sourceAccountId: '1' },
  { id: 'sueldo', kind: 'income', status: 'fixed', date: '2026-12-29', amount: 2500, currency: 'EUR', description: 'Sueldo', destinationAccountId: '1', repeat: { every: 'month', day: 'lastBusinessDay' } },
]

export const regressionCases: Record<string, () => ComputeInput> = {
  plain: () => input([], baseConfig()),
  overrides: () => input(overrides, baseConfig()),
  accounts: () =>
    input(
      overrides,
      baseConfig({
        accounts: {
          cards: [{ accountId: '3', cutDay: 25, payDay: 6, fromAccountId: '1', rule: 'statement' }],
          nonSpendingAccountIds: ['2'],
          categoryAccounts: { Compras: '1' },
          billAccounts: {},
          defaultAccountId: '1',
        },
      }),
    ),
}
