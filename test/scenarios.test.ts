import { describe, expect, it } from 'vitest'
import {
  applyScenarioItemsOperation,
  compareScenarios,
  createScenario,
  defaultConfig,
  deleteScenario,
  loadProjectionData,
  readItems,
  readScenarioIndex,
  renameScenario,
  resolveScenarioItems,
  scenarioDiff,
  scenarioPreference,
  writeItems,
  createFireflyClient,
  ITEMS_PREFERENCE,
  RevConflictError,
  SCENARIOS_PREFERENCE,
} from '../src/index.js'
import type { FireflyClient, ProjectionResult } from '../src/index.js'
import { fakeFetch, page, payment } from './helpers.js'
import type { FakeCall } from './helpers.js'

const NOW = '2026-11-29T10:00:00.000Z'

function server(initial: Record<string, unknown> = {}) {
  const store = new Map(Object.entries(initial))
  const { fetch } = fakeFetch((c: FakeCall) => {
    const m = /^\/preferences\/(.+)$/.exec(c.path)
    if (m) {
      const name = decodeURIComponent(m[1]!)
      if (c.method === 'GET') {
        return store.has(name) ? { status: 200, body: { data: { attributes: { name, data: store.get(name) } } } } : { status: 404 }
      }
      if (c.method === 'PUT' && store.has(name)) {
        store.set(name, (c.body as { data: unknown }).data)
        return { status: 200, body: {} }
      }
    }
    if (c.path === '/preferences' && c.method === 'POST') {
      const { name, data } = c.body as { name: string; data: unknown }
      store.set(name, data)
      return { status: 200, body: {} }
    }
    switch (c.path) {
      case '/currencies':
        return { status: 200, body: page([{ id: '1', attributes: { code: 'EUR', decimal_places: 2, primary: true } }]) }
      case '/accounts':
      case '/bills':
      case '/transactions':
        return { status: 200, body: page([]) }
    }
    return undefined
  })
  const client: FireflyClient = createFireflyClient({ baseUrl: 'https://f.example', token: 't', fetch })
  return { client, store, fetch }
}

const p1 = payment({ id: 'p1', date: '2026-12-01', amount: 10 })
const p2 = payment({ id: 'p2', date: '2026-12-05', amount: 20 })

async function withBase() {
  const s = server()
  await writeItems(s.client, { version: 1, rev: 0, updatedAt: '', items: [p1, p2] }, 0, { now: NOW })
  return s
}

describe('scenario index', () => {
  it('missing index is empty; creates from base / empty / another with unique slugs', async () => {
    const { client } = await withBase()
    expect(await readScenarioIndex(client)).toMatchObject({ rev: 0, scenarios: [] })
    const a = await createScenario(client, { name: 'Comprar coche', from: 'base' }, { now: NOW })
    const a2 = await createScenario(client, { name: 'Comprar  coche!', from: 'empty' }, { now: NOW })
    const b = await createScenario(client, { name: 'Sobre el coche', from: a.id, id: 'sub' }, { now: NOW })
    expect(a).toMatchObject({ id: 'comprar-coche', basedOn: 'base' })
    expect(a2).toMatchObject({ id: 'comprar-coche-2', basedOn: null })
    expect(b).toMatchObject({ id: 'sub', basedOn: 'comprar-coche' })
    expect((await readScenarioIndex(client)).rev).toBe(3)
    await expect(createScenario(client, { name: 'x', from: 'nope' })).rejects.toThrow(/does not exist/)
    await expect(createScenario(client, { name: 'x', from: 'base', id: 'sub' })).rejects.toThrow(/in use/)
  })

  it('renames and refuses deleting a scenario others depend on', async () => {
    const { client } = await withBase()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    const b = await createScenario(client, { name: 'B', from: a.id })
    expect((await renameScenario(client, a.id, 'Nuevo nombre')).name).toBe('Nuevo nombre')
    await expect(deleteScenario(client, a.id)).rejects.toThrow(/based on it: b/)
    await deleteScenario(client, b.id)
    await deleteScenario(client, a.id)
    expect((await readScenarioIndex(client)).scenarios).toEqual([])
  })

  it('recreating a deleted id starts from a clean diff', async () => {
    const { client } = await withBase()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    await applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'p1' }, 1)
    await deleteScenario(client, a.id)
    await createScenario(client, { name: 'A', from: 'base' })
    expect((await resolveScenarioItems(client, 'a')).items.map((i) => i.id)).toEqual(['p1', 'p2'])
  })
})

describe('resolution and editing', () => {
  it('resolves chains and sees base changes', async () => {
    const { client } = await withBase()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    const b = await createScenario(client, { name: 'B', from: a.id })
    await applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'p1' }, 1)
    await applyScenarioItemsOperation(client, b.id, { op: 'upsert', item: payment({ id: 'p3', date: '2026-12-09', amount: 5 }) }, 1)
    const rb = await resolveScenarioItems(client, b.id)
    expect(rb.items.map((i) => i.id)).toEqual(['p2', 'p3'])
    expect(rb.origin).toEqual(['b', 'a', 'base'])
    expect(rb.docRev).toBe(2)
    expect(rb.rev).toBe(5) // base 1 + a 2 + b 2
    // mark p2 paid in base: both scenarios see it
    const base = await readItems(client)
    await writeItems(client, { ...base, items: base.items.map((i) => (i.id === 'p2' ? { ...i, status: 'paid' } : i)) } as typeof base, base.rev)
    const after = await resolveScenarioItems(client, b.id)
    expect(after.items.find((i) => i.id === 'p2')).toMatchObject({ status: 'paid' })
    expect((await resolveScenarioItems(client, 'base')).items).toHaveLength(2)
  })

  it('an empty origin starts from no items', async () => {
    const { client } = await withBase()
    const e = await createScenario(client, { name: 'Vacío', from: 'empty' })
    expect((await resolveScenarioItems(client, e.id)).items).toEqual([])
  })

  it('detects cycles', async () => {
    const { client, store } = await withBase()
    store.set(SCENARIOS_PREFERENCE, {
      version: 1,
      rev: 1,
      updatedAt: '',
      scenarios: [
        { id: 'a', name: 'A', basedOn: 'b', createdAt: '', updatedAt: '' },
        { id: 'b', name: 'B', basedOn: 'a', createdAt: '', updatedAt: '' },
      ],
    })
    await expect(resolveScenarioItems(client, 'a')).rejects.toThrow(/cycle/)
  })

  it('stores only the diff for upsert, delete and replaceSeries', async () => {
    const { client, store } = await withBase()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    await applyScenarioItemsOperation(client, a.id, { op: 'upsert', item: { ...p1, amount: 99 } }, 1)
    await applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'p2' }, 2)
    await applyScenarioItemsOperation(client, a.id, { op: 'upsert', item: payment({ id: 'n1', date: '2026-12-20', amount: 7 }) }, 3)
    const doc = store.get(scenarioPreference(a.id)) as { rev: number; upserts: { id: string }[]; removedIds: string[] }
    expect(doc.rev).toBe(4)
    expect(doc.upserts.map((i) => i.id)).toEqual(['p1', 'n1'])
    expect(doc.removedIds).toEqual(['p2'])

    const series = (n: number) =>
      [1, 2].map((k) => payment({ id: `s${k}`, date: `2026-12-0${k}`, amount: n, series: { id: 'ser', n: k, of: 2 } } as never))
    const b = await createScenario(client, { name: 'B', from: 'base' })
    await applyScenarioItemsOperation(client, b.id, { op: 'replaceSeries', seriesId: 'ser', items: series(5) }, 1)
    const d2 = store.get(scenarioPreference(b.id)) as { upserts: { id: string }[]; removedIds: string[] }
    expect(d2.upserts.map((i) => i.id)).toEqual(['s1', 's2'])
    expect(d2.removedIds).toEqual([])
    // the base document is untouched
    expect((store.get(ITEMS_PREFERENCE) as { rev: number }).rev).toBe(1)
  })

  it('rejects markPaid and stale revisions', async () => {
    const { client } = await withBase()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    await expect(
      applyScenarioItemsOperation(client, a.id, { op: 'markPaid', id: 'p1', journalIds: ['1'] }, 1),
    ).rejects.toThrow(/Mark payments as paid in Base/)
    await expect(applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'p1' }, 0)).rejects.toBeInstanceOf(RevConflictError)
    await expect(applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'zz' }, 1)).rejects.toThrow(/does not exist/)
  })

  it('scenarioDiff reports added, modified and removed', async () => {
    const { client } = await withBase()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    await applyScenarioItemsOperation(client, a.id, { op: 'upsert', item: { ...p1, amount: 50 } }, 1)
    await applyScenarioItemsOperation(client, a.id, { op: 'upsert', item: payment({ id: 'n1', date: '2026-12-20', amount: 7 }) }, 2)
    await applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'p2' }, 3)
    const d = await scenarioDiff(client, a.id)
    expect(d.basedOn).toBe('base')
    expect(d.upserts.map((u) => [u.item.id, u.change])).toEqual([
      ['p1', 'modified'],
      ['n1', 'added'],
    ])
    expect(d.removedIds).toEqual(['p2'])
  })
})

describe('loadProjectionData with a scenario', () => {
  it('uses the resolved items and the scenario rev; base by default', async () => {
    const { client, fetch } = await withBase()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    await applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'p1' }, 1)
    const opts = { baseUrl: 'https://f.example', token: 't', fetch, today: '2026-11-29', config: defaultConfig() }
    const sc = await loadProjectionData({ ...opts, scenario: a.id })
    expect(sc.itemsDoc.items.map((i) => i.id)).toEqual(['p2'])
    expect(sc.itemsDoc.rev).toBe(3) // base 1 + scenario 2
    const base = await loadProjectionData(opts)
    expect(base.itemsDoc.items.map((i) => i.id)).toEqual(['p1', 'p2'])
    expect(base.itemsDoc.rev).toBe(1)
  })
})

describe('compareScenarios', () => {
  function result(balance: number[], mins: number[], fund: number[], debts: [string, string | null][]): ProjectionResult {
    return {
      months: ['2026-12', '2027-01', '2027-02'],
      balance,
      minBeforeIncome: { value: mins, date: [], incomeDate: [] },
      cashBeforeIncome: { value: mins, date: [] },
      debts: debts.map(([label, payoffMonth]) => ({ id: 'd1', label, payoffMonth })),
      accountBalances: { rows: [{ id: '10', endOfMonthPrimary: fund }] },
    } as unknown as ProjectionResult
  }
  it('computes the per-scenario figures', () => {
    const config = { ...defaultConfig(), accounts: { ...defaultConfig().accounts, fundAccountId: '10' } }
    const rows = compareScenarios(
      { name: 'Base', result: result([100, 200, 300], [50, -10, 20], [1, 2, 3], [['Loan', '2027-02']]) },
      [{ id: 'car', name: 'Coche', result: result([90, 100, 150], [40, -80, -5], [0, 0, 9], [['Loan', null]]) }],
      config,
    )
    expect(rows.map((r) => r.id)).toEqual(['base', 'car'])
    expect(rows[0]).toMatchObject({
      worstMin: { value: -10, month: '2027-01' },
      negativeMonths: 1,
      debtPayoff: { d1: { label: 'Loan', payoffMonth: '2027-02' } },
      fundBalanceAtEnd: 3,
      diffVsBaseAtEnd: 0,
    })
    expect(rows[1]).toMatchObject({
      closingBalance: [90, 100, 150],
      worstMin: { value: -80, month: '2027-01' },
      negativeMonths: 2,
      debtPayoff: { d1: { label: 'Loan', payoffMonth: null } },
      fundBalanceAtEnd: 9,
      diffVsBaseAtEnd: -150,
    })
    expect(compareScenarios({ name: 'B', result: result([0.1, 0.2, 0.3], [0, 0, 0], [0, 0, 0], []) }, [{ id: 'x', name: 'X', result: result([0, 0, 0.1], [0, 0, 0], [0, 0, 0], []) }])[1]).toMatchObject({
      diffVsBaseAtEnd: -0.2,
    })
  })
  it('fund balance is null without a fund account', () => {
    const r = result([1], [1], [1], [])
    expect(compareScenarios({ name: 'B', result: r }, [])[0]!.fundBalanceAtEnd).toBeNull()
  })
})

describe('review fixes', () => {
  const store0 = () => withBase()

  it('1. Base markPaid is seen by a scenario that modified the item; dropped when Base removes it', async () => {
    const { client } = await store0()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    await applyScenarioItemsOperation(client, a.id, { op: 'upsert', item: { ...p1, amount: 99 } }, 1)
    expect((await resolveScenarioItems(client, a.id)).items[0]).toMatchObject({ amount: 99, status: 'fixed' })
    let base = await readItems(client)
    await writeItems(
      client,
      { ...base, items: base.items.map((i) => (i.id === 'p1' ? { ...i, status: 'paid', paidJournals: ['7'] } : i)) } as typeof base,
      base.rev,
    )
    expect((await resolveScenarioItems(client, a.id)).items[0]).toMatchObject({ amount: 99, status: 'paid', paidJournals: ['7'] })
    // editing the scenario again does not store the paid state as a change
    await applyScenarioItemsOperation(client, a.id, { op: 'upsert', item: { ...p2, amount: 1 } }, 2)
    const d = await scenarioDiff(client, a.id)
    expect(d.upserts.map((u) => [u.item.id, u.change])).toEqual([['p1', 'modified'], ['p2', 'modified']])
    // Base deletes p1: the modified upsert is not resurrected
    base = await readItems(client)
    await writeItems(client, { ...base, items: base.items.filter((i) => i.id !== 'p1') }, base.rev)
    expect((await resolveScenarioItems(client, a.id)).items.map((i) => i.id)).toEqual(['p2'])
    expect((await scenarioDiff(client, a.id)).upserts.map((u) => u.item.id)).toEqual(['p2'])
  })

  it('1. untagged documents: modified if the origin has the id, else added', async () => {
    const { client, store } = await store0()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    store.set(scenarioPreference(a.id), {
      version: 1, rev: 5, updatedAt: '', removedIds: [],
      upserts: [{ ...p1, amount: 3 }, payment({ id: 'n', date: '2026-12-02', amount: 1 })],
    })
    const d = await scenarioDiff(client, a.id)
    expect(d.upserts.map((u) => u.change)).toEqual(['modified', 'added'])
  })

  it('2. index writes detect a stale rev and operations retry', async () => {
    const { client, store, fetch } = await store0()
    await createScenario(client, { name: 'A', from: 'base' })
    // another writer bumps the index between this operation read and write: simulate on the first PUT
    let reads = 0
    const racing: FireflyClient = {
      ...client,
      get: async (path) => {
        if (path.includes(encodeURIComponent(SCENARIOS_PREFERENCE)) && ++reads === 2) {
          const cur = store.get(SCENARIOS_PREFERENCE) as { rev: number; scenarios: unknown[] }
          store.set(SCENARIOS_PREFERENCE, {
            ...cur,
            rev: cur.rev + 1,
            scenarios: [...cur.scenarios, { id: 'other', name: 'Other', basedOn: null, createdAt: '', updatedAt: '' }],
          })
        }
        return client.get(path)
      },
    }
    void fetch
    const b = await createScenario(racing, { name: 'B', from: 'base' })
    const ids = (await readScenarioIndex(client)).scenarios.map((s) => s.id)
    expect(b.id).toBe('b')
    expect(ids).toEqual(['a', 'other', 'b'])
  })

  it('2. delete re-checks dependents on retry', async () => {
    const { client, store } = await store0()
    await createScenario(client, { name: 'A', from: 'base' })
    let reads = 0
    const racing: FireflyClient = {
      ...client,
      get: async (path) => {
        if (path.includes(encodeURIComponent(SCENARIOS_PREFERENCE)) && ++reads === 2) {
          const cur = store.get(SCENARIOS_PREFERENCE) as { rev: number; scenarios: unknown[] }
          store.set(SCENARIOS_PREFERENCE, {
            ...cur,
            rev: cur.rev + 1,
            scenarios: [...cur.scenarios, { id: 'child', name: 'C', basedOn: 'a', createdAt: '', updatedAt: '' }],
          })
        }
        return client.get(path)
      },
    }
    await expect(deleteScenario(racing, 'a')).rejects.toThrow(/based on it: child/)
  })

  it('3. replaceSeries stamping does not mark unchanged items as modified', async () => {
    const s = server()
    const ser = (amount: number) =>
      [1, 2].map((k) => payment({ id: `s${k}`, date: `2026-12-0${k}`, amount: k === 1 ? 5 : amount, series: { id: 'ser', n: k, of: 2 } } as never))
    await writeItems(s.client, { version: 1, rev: 0, updatedAt: '', items: ser(5) }, 0, { now: NOW })
    const a = await createScenario(s.client, { name: 'A', from: 'base' })
    await applyScenarioItemsOperation(s.client, a.id, { op: 'replaceSeries', seriesId: 'ser', items: ser(8) }, 1, { now: '2026-12-01T00:00:00.000Z' })
    expect((await scenarioDiff(s.client, a.id)).upserts.map((u) => u.item.id)).toEqual(['s2'])
  })

  it('4. compareScenarios rejects different months', () => {
    const mk = (months: string[]) =>
      ({ months, balance: [], minBeforeIncome: { value: [] }, debts: [], accountBalances: { rows: [] } }) as unknown as ProjectionResult
    expect(() => compareScenarios({ name: 'B', result: mk(['2026-12']) }, [{ id: 'x', name: 'X', result: mk(['2027-01']) }])).toThrow(/different months/)
  })

  it('5. combined rev changes when a base or ancestor doc changes', async () => {
    const { client } = await store0()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    const b = await createScenario(client, { name: 'B', from: a.id })
    const r0 = await resolveScenarioItems(client, b.id)
    await applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'p1' }, 1)
    const r1 = await resolveScenarioItems(client, b.id)
    expect(r1.rev).toBeGreaterThan(r0.rev)
    const base = await readItems(client)
    await writeItems(client, base, base.rev, { now: '2030-01-01T00:00:00.000Z' })
    const r2 = await resolveScenarioItems(client, b.id)
    expect(r2.rev).toBeGreaterThan(r1.rev)
    expect(r2.updatedAt).toBe('2030-01-01T00:00:00.000Z')
  })

  it('6. delete empties the doc; index reads drop reserved and duplicate entries', async () => {
    const { client, store } = await store0()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    await applyScenarioItemsOperation(client, a.id, { op: 'delete', id: 'p1' }, 1)
    await deleteScenario(client, a.id)
    expect(store.get(scenarioPreference(a.id))).toMatchObject({ rev: 3, upserts: [], removedIds: [] })
    const e = (id: string) => ({ id, name: id, basedOn: null, createdAt: '', updatedAt: '' })
    store.set(SCENARIOS_PREFERENCE, { version: 1, rev: 9, updatedAt: '', scenarios: [e('x'), e('base'), e('empty'), e('x'), { id: 'Bad Id' }, e('y')] })
    expect((await readScenarioIndex(client)).scenarios.map((s) => s.id)).toEqual(['x', 'y'])
  })
})
