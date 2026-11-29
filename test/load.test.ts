import { describe, expect, it } from 'vitest'
import {
  computeProjection,
  createFireflyClient,
  defaultConfig,
  DocumentTooLargeError,
  FireflyApiError,
  InvalidDocumentError,
  loadProjectionData,
  readConfig,
  readItems,
  RevConflictError,
  writeConfig,
  writeItems,
  CONFIG_PREFERENCE,
  ITEMS_PREFERENCE,
} from '../src/index.js'
import type { ItemsDoc } from '../src/index.js'
import { fakeFetch, page } from './helpers.js'
import type { FakeCall } from './helpers.js'

const BASE = 'https://firefly.example/'
const NOW = '2026-11-29T10:00:00.000Z'

function storedDoc(rev: number, items: unknown[] = []): ItemsDoc {
  return { version: 1, rev, updatedAt: '2026-11-01T00:00:00.000Z', items } as ItemsDoc
}

/** In-memory preferences store behind a fake Firefly API. */
function prefsServer(initial: Record<string, unknown> = {}, opts: { putCreates?: boolean } = {}) {
  const store = new Map(Object.entries(initial))
  return fakeFetch((c: FakeCall) => {
    const m = /^\/preferences\/(.+)$/.exec(c.path)
    if (m) {
      const name = decodeURIComponent(m[1]!)
      if (c.method === 'GET') {
        return store.has(name) ? { status: 200, body: { data: { attributes: { name, data: store.get(name) } } } } : { status: 404 }
      }
      if (c.method === 'PUT') {
        if (!store.has(name) && !opts.putCreates) return { status: 404 }
        store.set(name, (c.body as { data: unknown }).data)
        return { status: 200, body: { data: { attributes: { name, data: store.get(name) } } } }
      }
    }
    if (c.path === '/preferences' && c.method === 'POST') {
      const { name, data } = c.body as { name: string; data: unknown }
      store.set(name, data)
      return { status: 200, body: { data: { attributes: { name, data } } } }
    }
    return undefined
  })
}

const item = { id: 'p1', kind: 'payment', status: 'fixed', date: '2026-12-01', amount: 10, currency: 'EUR', description: 'x' }

describe('client', () => {
  it('sends auth headers, paginates with limit=500 and wraps errors', async () => {
    const { fetch, calls } = fakeFetch((c) => {
      if (c.path === '/things') {
        const p = Number(c.query['page'])
        return { status: 200, body: page([{ id: `t${p}` }], p, 3) }
      }
      if (c.path === '/boom') return { status: 500 }
      return undefined
    })
    const client = createFireflyClient({ baseUrl: BASE, token: 'TKN', fetch })
    expect(await client.getAll('/things?type=x')).toEqual([{ id: 't1' }, { id: 't2' }, { id: 't3' }])
    expect(calls.map((c) => c.query)).toEqual([1, 2, 3].map((p) => ({ type: 'x', limit: '500', page: String(p) })))
    expect(calls[0]!.url.startsWith('https://firefly.example/api/v1/things?')).toBe(true)
    expect(calls[0]!.headers).toMatchObject({ Authorization: 'Bearer TKN', Accept: 'application/vnd.api+json' })
    await expect(client.get('/boom')).rejects.toBeInstanceOf(FireflyApiError)
    await expect(client.get('/boom')).rejects.toMatchObject({ status: 500, path: '/boom' })
  })
})

describe('readItems / writeItems', () => {
  it('missing preference → empty document at rev 0', async () => {
    const { fetch } = prefsServer()
    const client = createFireflyClient({ baseUrl: BASE, token: 't', fetch })
    expect(await readItems(client)).toEqual({ version: 1, rev: 0, updatedAt: '', items: [] })
  })

  it('invalid stored document throws InvalidDocumentError', async () => {
    const { fetch } = prefsServer({ [ITEMS_PREFERENCE]: { version: 1, rev: 1, updatedAt: '', items: [{ id: 'X' }] } })
    await expect(readItems(createFireflyClient({ baseUrl: BASE, token: 't', fetch }))).rejects.toBeInstanceOf(InvalidDocumentError)
  })

  it('first write: PUT 404 falls back to POST and saves rev 1', async () => {
    const { fetch, calls } = prefsServer()
    const client = createFireflyClient({ baseUrl: BASE, token: 't', fetch })
    const saved = await writeItems(client, storedDoc(0, [item]), 0, { now: NOW })
    expect(saved).toMatchObject({ rev: 1, updatedAt: NOW })
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `GET /preferences/${ITEMS_PREFERENCE}`,
      `PUT /preferences/${ITEMS_PREFERENCE}`,
      'POST /preferences',
    ])
    expect(calls[2]!.body).toEqual({ name: ITEMS_PREFERENCE, data: saved })
    expect(await readItems(client)).toEqual(saved)
  })

  it('update with matching rev uses PUT {data} and bumps the rev', async () => {
    const { fetch, calls } = prefsServer({ [ITEMS_PREFERENCE]: storedDoc(7) })
    const client = createFireflyClient({ baseUrl: BASE, token: 't', fetch })
    const saved = await writeItems(client, storedDoc(7, [item]), 7, { now: NOW })
    expect(saved.rev).toBe(8)
    expect(calls.at(-1)!.method).toBe('PUT')
    expect(calls.at(-1)!.body).toEqual({ data: saved })
  })

  it('rev conflict throws RevConflictError with the current rev and writes nothing', async () => {
    const { fetch, calls } = prefsServer({ [ITEMS_PREFERENCE]: storedDoc(5) })
    const client = createFireflyClient({ baseUrl: BASE, token: 't', fetch })
    const err = await writeItems(client, storedDoc(4, [item]), 4).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RevConflictError)
    expect(err).toMatchObject({ currentRev: 5, expectedRev: 4 })
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0)
  })

  it('document over 60,000 bytes throws DocumentTooLargeError and writes nothing', async () => {
    const { fetch, calls } = prefsServer({ [ITEMS_PREFERENCE]: storedDoc(2) })
    const client = createFireflyClient({ baseUrl: BASE, token: 't', fetch })
    const big = Array.from({ length: 300 }, (_, i) => ({ ...item, id: `p${i}`, notes: 'ñ'.repeat(120) }))
    const err = await writeItems(client, storedDoc(2, big), 2, { now: NOW }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(DocumentTooLargeError)
    expect((err as DocumentTooLargeError).bytes).toBeGreaterThan(60_000)
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0)
  })

  it('invalid document is rejected before writing', async () => {
    const { fetch } = prefsServer()
    const client = createFireflyClient({ baseUrl: BASE, token: 't', fetch })
    await expect(writeItems(client, storedDoc(0, [item, item]), 0)).rejects.toBeInstanceOf(InvalidDocumentError)
  })
})

describe('readConfig / writeConfig', () => {
  it('defaults when missing, fills missing fields, strict on write', async () => {
    const empty = prefsServer()
    expect(await readConfig(createFireflyClient({ baseUrl: BASE, token: 't', fetch: empty.fetch }))).toEqual(defaultConfig())
    const partial = prefsServer({ [CONFIG_PREFERENCE]: { version: 1, horizonMonths: 18 } })
    const client = createFireflyClient({ baseUrl: BASE, token: 't', fetch: partial.fetch })
    expect(await readConfig(client)).toEqual({ ...defaultConfig(), horizonMonths: 18 })
    await expect(writeConfig(client, { ...defaultConfig(), horizonMonths: 0 })).rejects.toBeInstanceOf(InvalidDocumentError)
    const saved = await writeConfig(client, { ...defaultConfig(), rangeMode: 'max' })
    expect(await readConfig(client)).toEqual(saved)
  })
})

describe('loadProjectionData', () => {
  const TODAY = '2026-11-29'

  function firefly(prefs: Record<string, unknown> = {}) {
    const store = new Map(Object.entries(prefs))
    return fakeFetch((c) => {
      const pm = /^\/preferences\/(.+)$/.exec(c.path)
      if (pm) {
        const name = decodeURIComponent(pm[1]!)
        return store.has(name) ? { status: 200, body: { data: { attributes: { name, data: store.get(name) } } } } : { status: 404 }
      }
      switch (c.path) {
        case '/currencies':
          return {
            status: 200,
            body: page([
              { id: '1', attributes: { code: 'USD', decimal_places: 2, primary: false } },
              { id: '2', attributes: { code: 'EUR', decimal_places: 2, primary: true } },
            ]),
          }
        case '/accounts':
          if (c.query['type'] === 'asset') {
            return {
              status: 200,
              body: page([
                { id: '10', attributes: { name: 'Main', active: true, account_role: 'defaultAsset', currency_code: 'EUR', current_balance: '1500.50', pc_current_balance: null } },
                { id: '11', attributes: { name: 'Card', active: true, account_role: 'ccAsset', currency_code: 'EUR', current_balance: '-200.00', pc_current_balance: null } },
                { id: '12', attributes: { name: 'US', active: true, account_role: 'savingAsset', currency_code: 'USD', current_balance: '100', pc_current_balance: '92.00' } },
                { id: '13', attributes: { name: 'Chile', active: true, account_role: 'defaultAsset', currency_code: 'CLP', current_balance: '100000' } },
              ]),
            }
          }
          return {
            status: 200,
            body: page([{ id: '20', attributes: { name: 'Loan', active: true, currency_code: 'EUR', current_balance: '-3000', liability_type: 'loan' } }]),
          }
        case '/bills':
          return {
            status: 200,
            body: page([
              {
                id: '30',
                attributes: {
                  name: 'Internet',
                  active: true,
                  currency_code: 'GBP',
                  amount_min: '30.00',
                  amount_max: '40.00',
                  pc_amount_min: null,
                  pc_amount_max: null,
                  date: '2026-01-15T00:00:00+01:00',
                  repeat_freq: 'monthly',
                  skip: 0,
                  end_date: null,
                  extension_date: '2027-01-15T00:00:00+01:00',
                  paid_dates: [{ date: '2026-11-15T00:00:00+01:00', transaction_journal_id: '1' }],
                },
              },
            ]),
          }
        case '/transactions': {
          const p = Number(c.query['page'])
          if (c.query['type'] === 'withdrawal') {
            const groups = [
              {
                id: `g${p}`,
                attributes: {
                  transactions: [
                    { transaction_journal_id: `${p}01`, type: 'withdrawal', date: '2026-10-03T12:00:00+02:00', amount: '-20.5', currency_code: 'EUR', pc_amount: null, description: 'split A', category_name: 'Comida', bill_id: null, source_id: '10', source_type: 'Asset account', destination_id: '50', destination_type: 'Expense account' },
                    { transaction_journal_id: `${p}02`, type: 'withdrawal', date: '2026-10-03T12:00:00+02:00', amount: '10', currency_code: 'USD', pc_amount: '9.1', description: 'split B', category_name: null, bill_id: 30, source_id: 12, source_type: 'Asset account', destination_id: '51', destination_type: 'Loan' },
                  ],
                },
              },
            ]
            return { status: 200, body: page(groups, p, 2) }
          }
          return {
            status: 200,
            body: page([
              { id: 'g9', attributes: { transactions: [{ transaction_journal_id: '901', type: 'deposit', date: '2026-10-01', amount: '2000', currency_code: 'EUR', description: 'Nómina', source_id: '60', source_type: 'Revenue account', destination_id: '10', destination_type: 'Asset account' }] } },
            ]),
          }
        }
        case '/exchange-rates/EUR/GBP':
          return {
            status: 200,
            body: page([
              { id: 'r1', attributes: { rate: '0.80', date: '2026-11-01T00:00:00+00:00' } },
              { id: 'r2', attributes: { rate: '0.85', date: '2026-11-20T00:00:00+00:00' } },
              { id: 'r3', attributes: { rate: '0.90', date: '2026-10-01T00:00:00+00:00' } },
            ]),
          }
        case '/exchange-rates/EUR/CLP':
          return { status: 200, body: page([]) }
        case '/exchange-rates/EUR/USD':
          return { status: 200, body: page([{ id: 'r9', attributes: { rate: '1.25', date: '2026-11-25' } }]) }
      }
      return undefined
    })
  }

  it('loads, paginates, flattens splits and inverts exchange rates', async () => {
    const { fetch, calls } = firefly({ [ITEMS_PREFERENCE]: storedDoc(3, [item]) })
    const d = await loadProjectionData({ baseUrl: BASE, token: 't', fetch, today: TODAY })

    expect(d.currency).toEqual({ code: 'EUR', decimalPlaces: 2 })
    expect(d.config).toEqual(defaultConfig())
    expect(d.itemsDoc.rev).toBe(3)
    expect(d.historyRange).toEqual({ from: '2026-05-01', to: TODAY })

    const billsCall = calls.find((c) => c.path === '/bills')!
    expect(billsCall.query).toMatchObject({ start: '2026-11-01', end: '2026-11-30', limit: '500' })
    const txCalls = calls.filter((c) => c.path === '/transactions')
    expect(txCalls.map((c) => [c.query['type'], c.query['start'], c.query['end'], c.query['page']])).toEqual(
      expect.arrayContaining([
        ['withdrawal', '2026-05-01', TODAY, '1'],
        ['withdrawal', '2026-05-01', TODAY, '2'],
        ['deposit', '2026-05-01', TODAY, '1'],
      ]),
    )

    expect(d.accounts).toHaveLength(5)
    expect(d.accounts[0]).toEqual({ id: '10', name: 'Main', type: 'asset', role: 'defaultAsset', active: true, currentBalance: 1500.5, currency: 'EUR', pcCurrentBalance: null, liabilityType: null })
    expect(d.accounts[4]).toMatchObject({ id: '20', type: 'liabilities', role: null, liabilityType: 'loan', currentBalance: -3000 })

    expect(d.bills[0]).toEqual({
      id: '30', name: 'Internet', active: true, currency: 'GBP', amountMin: 30, amountMax: 40, pcAmountMin: null, pcAmountMax: null,
      startDate: '2026-01-15', repeatFreq: 'monthly', skip: 0, endDate: null, extensionDate: '2027-01-15', paidDatesThisMonth: ['2026-11-15'],
    })

    expect(d.transactions).toHaveLength(5) // 2 pages × 2 splits + 1 deposit
    expect(d.transactions[0]).toEqual({
      journalId: '101', groupId: 'g1', type: 'withdrawal', date: '2026-10-03', amount: 20.5, currency: 'EUR', pcAmount: null,
      category: 'Comida', billId: null, sourceId: '10', sourceType: 'Asset account', destinationId: '50', destinationType: 'Expense account', description: 'split A',
    })
    expect(d.transactions[1]).toMatchObject({ journalId: '102', billId: '30', sourceId: '12', pcAmount: 9.1, category: null, destinationType: 'Loan' })
    expect(d.transactions[4]).toMatchObject({ type: 'deposit', pcAmount: null, category: null, billId: null })

    // GBP: most recent rate 0.85 → factor 1/0.85. USD has pc amounts everywhere but the account currency needs it.
    expect(d.ratesUsed['GBP']).toEqual({ factor: 1 / 0.85, date: '2026-11-20', source: 'firefly' })
    expect(d.ratesUsed['USD']).toEqual({ factor: 0.8, date: '2026-11-25', source: 'firefly' })
    expect(d.missingRates).toEqual(['CLP'])
    expect(calls.some((c) => c.path === '/exchange-rates/EUR/EUR')).toBe(false)
  })

  it('fxOverrides win over Firefly (no request) and a passed config replaces the stored one', async () => {
    const { fetch, calls } = firefly({ [CONFIG_PREFERENCE]: { version: 1, historyMonths: 2, fxOverrides: { CLP: 0.001 } } })
    const d = await loadProjectionData({ baseUrl: BASE, token: 't', fetch, today: TODAY })
    expect(d.config.historyMonths).toBe(2)
    expect(d.historyRange.from).toBe('2026-09-01')
    expect(d.ratesUsed['CLP']).toEqual({ factor: 0.001, date: null, source: 'override' })
    expect(d.missingRates).toEqual([])
    expect(calls.some((c) => c.path === '/exchange-rates/EUR/CLP')).toBe(false)

    const passed = await loadProjectionData({
      baseUrl: BASE, token: 't', fetch, today: TODAY,
      config: { ...defaultConfig(), historyMonths: 1, fxOverrides: { GBP: 1.2 } },
    })
    expect(passed.historyRange.from).toBe('2026-10-01')
    expect(passed.ratesUsed['GBP']).toEqual({ factor: 1.2, date: null, source: 'override' })
  })

  it('feeds computeProjection end to end', async () => {
    const { fetch } = firefly()
    const d = await loadProjectionData({ baseUrl: BASE, token: 't', fetch, today: TODAY })
    const r = computeProjection({ today: TODAY, data: d, config: d.config, items: d.itemsDoc.items, horizonMonths: 2 })
    // 1500.5 − 200 + 92; CLP ignored (no rate)
    expect(r.startingBalance).toBe(1392.5)
    // Internet: GBP 35 / 0.85, already paid in November
    expect(r.bills.rows[0]!.values).toEqual([0, 41.18, 41.18])
    expect(r.warnings.map((w) => w.code)).toContain('missingRate')
    expect(r.variable.rows.map((x) => x.id)).toEqual(['Comida'])
  })

  it('fails clearly without a primary currency', async () => {
    const { fetch } = fakeFetch((c) => {
      if (c.path === '/currencies') return { status: 200, body: page([{ id: '1', attributes: { code: 'EUR', primary: false } }]) }
      if (c.path.startsWith('/preferences')) return { status: 404 }
      return { status: 200, body: page([]) }
    })
    await expect(loadProjectionData({ baseUrl: BASE, token: 't', fetch, today: TODAY })).rejects.toThrow(/primary currency/)
  })
})
