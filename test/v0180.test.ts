import { describe, expect, it } from 'vitest'
import {
  annotationsPreference,
  applyAnnotationsOperation,
  computeProjection,
  createFireflyClient,
  createScenario,
  deleteScenario,
  ItemNotFoundError,
  InvalidOperationError,
  readAnnotations,
  resolveAnnotationsChain,
  RevConflictError,
  writeAnnotations,
} from '../src/index.js'
import type { AnnotationScope, AnnotationsDoc, Item, Reminder } from '../src/index.js'
import { config, data, fakeFetch, payment } from './helpers.js'
import type { FakeCall } from './helpers.js'

const NOW = '2026-11-30T10:00:00.000Z'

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
    return undefined
  })
  return { client: createFireflyClient({ baseUrl: 'https://f.example', token: 't', fetch }), store }
}

const rem = (p: Partial<Reminder> & { id: string }): Reminder => ({ text: `Aviso ${p.id}`, leadDays: 7, ...p }) as Reminder
const scope = (reminders: Reminder[], note = '', scopeId = 'base', scopeName = 'Base'): AnnotationScope => ({ scopeId, scopeName, note, reminders })
const empty: AnnotationsDoc = { version: 1, rev: 0, updatedAt: '', note: '', reminders: [] }

const project = (today: string, annotations: AnnotationScope[], items: Item[] = []) =>
  computeProjection({ today, data: data({ today }), config: config({ horizonMonths: 1 }), items, annotations })

describe('0.18.0 inheritance by the chain of parents', () => {
  it('Base sees Base; A sees Base and A; A1 sees Base, A and A1 (general first, with scopeName)', async () => {
    const { client } = server()
    const a = await createScenario(client, { name: 'Escenario A', from: 'base' }, { now: NOW })
    const a1 = await createScenario(client, { name: 'Escenario A1', from: a.id, id: 'a1' }, { now: NOW })
    await writeAnnotations(client, 'base', { note: 'nota base', reminders: [rem({ id: 'rb', date: '2026-12-01' })] }, 0)
    await writeAnnotations(client, a.id, { note: 'nota A', reminders: [] }, 0)
    await writeAnnotations(client, a1.id, { note: 'nota A1', reminders: [rem({ id: 'r1', date: '2026-12-01' })] }, 0)

    const names = (s: AnnotationScope[]) => s.map((x) => [x.scopeId, x.scopeName])
    expect(names(await resolveAnnotationsChain(client, 'base'))).toEqual([['base', 'Base']])
    expect(names(await resolveAnnotationsChain(client, a.id))).toEqual([['base', 'Base'], [a.id, 'Escenario A']])
    const chain = await resolveAnnotationsChain(client, a1.id)
    expect(names(chain)).toEqual([['base', 'Base'], [a.id, 'Escenario A'], ['a1', 'Escenario A1']])
    expect(chain.map((s) => s.note)).toEqual(['nota base', 'nota A', 'nota A1'])

    const r = project('2026-11-30', chain)
    expect(r.notes).toEqual([
      { scopeId: 'base', scopeName: 'Base', text: 'nota base' },
      { scopeId: a.id, scopeName: 'Escenario A', text: 'nota A' },
      { scopeId: 'a1', scopeName: 'Escenario A1', text: 'nota A1' },
    ])
    // Same due date: scope order (Base first).
    expect(r.reminders.map((x) => [x.scopeId, x.reminderId])).toEqual([['base', 'rb'], ['a1', 'r1']])
  })

  it('an empty-origin scenario does not see Base; unknown scenarios fail', async () => {
    const { client } = server()
    const e = await createScenario(client, { name: 'Vacío', from: 'empty' })
    expect((await resolveAnnotationsChain(client, e.id)).map((s) => s.scopeId)).toEqual([e.id])
    await expect(resolveAnnotationsChain(client, 'nope')).rejects.toThrow(/does not exist/)
    await expect(writeAnnotations(client, 'nope', { note: 'x', reminders: [] }, 0)).rejects.toThrow(InvalidOperationError)
  })

  it('without annotations the result has empty notes and reminders', () => {
    const r = computeProjection({ today: '2026-11-30', data: data(), config: config({ horizonMonths: 1 }), items: [] })
    expect(r.notes).toEqual([])
    expect(r.reminders).toEqual([])
  })
})

describe('0.18.0 date reminders', () => {
  const s = [scope([rem({ id: 'd', date: '2026-12-10', leadDays: 5 })])]
  it('shown from date − leadDays to the date, closed after it', () => {
    expect(project('2026-12-04', s).reminders).toEqual([])
    expect(project('2026-12-05', s).reminders).toEqual([
      { scopeId: 'base', scopeName: 'Base', reminderId: 'd', text: 'Aviso d', dueDate: '2026-12-10', daysLeft: 5, overdue: false },
    ])
    expect(project('2026-12-10', s).reminders[0]).toMatchObject({ daysLeft: 0, overdue: false })
    expect(project('2026-12-11', s).reminders).toEqual([])
  })

  it('dismissed is not shown', () => {
    expect(project('2026-12-08', [scope([rem({ id: 'd', date: '2026-12-10', dismissed: true })])]).reminders).toEqual([])
  })

  it('YYYY-MM: due the last day, shown from the first day − leadDays', () => {
    const m = [scope([rem({ id: 'm', date: '2027-02', leadDays: 3 })])]
    expect(project('2027-01-28', m).reminders).toEqual([])
    expect(project('2027-01-29', m).reminders[0]).toMatchObject({ dueDate: '2027-02-28', daysLeft: 30 })
    expect(project('2027-02-28', m).reminders[0]).toMatchObject({ daysLeft: 0 })
    expect(project('2027-03-01', m).reminders).toEqual([])
  })
})

describe('0.18.0 item and series reminders', () => {
  const r = [scope([rem({ id: 'i', itemId: 'p1', leadDays: 3 })])]

  it('follows the item date, overdue until paid, closed when paid', () => {
    const at = (date: string, status: 'fixed' | 'paid' = 'fixed') =>
      [payment({ id: 'p1', date, amount: 50, status, description: 'Seguro' })]
    expect(project('2026-12-06', r, at('2026-12-10')).reminders).toEqual([])
    expect(project('2026-12-07', r, at('2026-12-10')).reminders).toEqual([
      {
        scopeId: 'base',
        scopeName: 'Base',
        reminderId: 'i',
        text: 'Aviso i',
        dueDate: '2026-12-10',
        daysLeft: 3,
        overdue: false,
        itemId: 'p1',
        itemDescription: 'Seguro',
        amount: 50,
      },
    ])
    // Moved item: the reminder moves with it.
    expect(project('2026-12-07', r, at('2026-12-20')).reminders).toEqual([])
    expect(project('2026-12-17', r, at('2026-12-20')).reminders[0]).toMatchObject({ dueDate: '2026-12-20' })
    // Overdue until paid.
    expect(project('2026-12-15', r, at('2026-12-10')).reminders[0]).toMatchObject({ daysLeft: -5, overdue: true })
    expect(project('2026-12-15', r, at('2026-12-10', 'paid')).reminders).toEqual([])
  })

  it('amount in the primary currency with a rate; omitted without one', () => {
    const usd = [payment({ id: 'p1', date: '2026-12-01', amount: 100, currency: 'USD' })]
    const base = { today: '2026-11-30', config: config({ horizonMonths: 1 }), items: usd, annotations: r }
    const withRate = computeProjection({ ...base, data: data({ today: '2026-11-30', ratesUsed: { USD: { factor: 0.9, date: '2026-11-29', source: 'firefly' } } }) })
    expect(withRate.reminders[0]!.amount).toBe(90)
    const noRate = computeProjection({ ...base, data: data({ today: '2026-11-30', missingRates: ['USD'] }) })
    expect(noRate.reminders[0]).not.toHaveProperty('amount')
  })

  it('missing or non-payment item: not shown, warning reminderItemMissing', () => {
    const res = project('2026-11-30', r, [])
    expect(res.reminders).toEqual([])
    expect(res.warnings.filter((w) => w.code === 'reminderItemMissing')).toEqual([
      expect.objectContaining({ code: 'reminderItemMissing', itemId: 'p1' }),
    ])
  })

  it('series of 3: one paid, one dismissed → 1 active', () => {
    const items = [1, 2, 3].map((n) =>
      payment({ id: `s${n}`, date: `2026-12-0${n}`, amount: 10, series: { id: 'irpf', n, of: 3 }, ...(n === 1 ? { status: 'paid' } : {}) }),
    )
    const s = [scope([rem({ id: 'ser', seriesId: 'irpf', dismissedItemIds: ['s2'] })])]
    const res = project('2026-11-30', s, items)
    expect(res.reminders.map((x) => [x.reminderId, x.itemId, x.dueDate])).toEqual([['ser', 's3', '2026-12-03']])
  })

  it('orders by dueDate, then scope order', () => {
    const items = [payment({ id: 'p1', date: '2026-12-02', amount: 1 })]
    const res = project('2026-11-30', [
      scope([rem({ id: 'late', date: '2026-12-05' }), rem({ id: 'same', date: '2026-12-02' })]),
      scope([rem({ id: 'i', itemId: 'p1' }), rem({ id: 'first', date: '2026-12-01' })], '', 'a', 'A'),
    ], items)
    expect(res.reminders.map((x) => x.reminderId)).toEqual(['first', 'same', 'i', 'late'])
  })
})

describe('0.18.0 operations and storage', () => {
  it('setNote, upsertReminder, dismissReminder, deleteReminder', () => {
    let d = applyAnnotationsOperation(empty, { op: 'setNote', text: 'hola' }, { now: NOW }).doc
    expect(d).toMatchObject({ note: 'hola', updatedAt: NOW, rev: 0 })
    expect(() => applyAnnotationsOperation(d, { op: 'setNote', text: 'x'.repeat(4001) })).toThrow(InvalidOperationError)

    d = applyAnnotationsOperation(d, { op: 'upsertReminder', reminder: { id: 'a', text: 'A', date: '2026-12' } }).doc
    expect(d.reminders[0]).toEqual({ id: 'a', text: 'A', date: '2026-12', leadDays: 7 })
    d = applyAnnotationsOperation(d, { op: 'upsertReminder', reminder: { id: 's', text: 'S', seriesId: 'irpf' } }).doc
    d = applyAnnotationsOperation(d, { op: 'upsertReminder', reminder: { id: 'a', text: 'A2', date: '2026-12-01', leadDays: 2 } }).doc
    expect(d.reminders.map((r) => [r.id, r.text])).toEqual([['a', 'A2'], ['s', 'S']])
    expect(() => applyAnnotationsOperation(d, { op: 'upsertReminder', reminder: { id: 'x', text: 'X', date: '2026-12', itemId: 'p' } })).toThrow(
      /Exactly one/,
    )
    expect(() => applyAnnotationsOperation(d, { op: 'upsertReminder', reminder: { id: 'x', text: 'X' } })).toThrow(InvalidOperationError)

    d = applyAnnotationsOperation(d, { op: 'dismissReminder', id: 's', itemId: 's2' }).doc
    d = applyAnnotationsOperation(d, { op: 'dismissReminder', id: 's', itemId: 's2' }).doc
    expect(d.reminders[1]!.dismissedItemIds).toEqual(['s2'])
    expect(() => applyAnnotationsOperation(d, { op: 'dismissReminder', id: 'a', itemId: 'p' })).toThrow(InvalidOperationError)
    d = applyAnnotationsOperation(d, { op: 'dismissReminder', id: 'a' }).doc
    expect(d.reminders[0]!.dismissed).toBe(true)

    expect(() => applyAnnotationsOperation(d, { op: 'deleteReminder', id: 'nope' })).toThrow(ItemNotFoundError)
    expect(() => applyAnnotationsOperation(d, { op: 'dismissReminder', id: 'nope' })).toThrow(ItemNotFoundError)
    const before = d
    d = applyAnnotationsOperation(d, { op: 'deleteReminder', id: 'a' }).doc
    expect(d.reminders.map((r) => r.id)).toEqual(['s'])
    expect(before.reminders).toHaveLength(2) // pure
  })

  it('missing → rev 0 empty; writes bump rev; stale rev → RevConflictError', async () => {
    const { client } = server()
    expect(await readAnnotations(client, 'base')).toEqual(empty)
    const w1 = await writeAnnotations(client, 'base', { note: 'n', reminders: [] }, 0, { now: NOW })
    expect(w1).toMatchObject({ rev: 1, note: 'n', updatedAt: NOW })
    await expect(writeAnnotations(client, 'base', { note: 'm', reminders: [] }, 0)).rejects.toThrow(RevConflictError)
    const cur = await readAnnotations(client, 'base')
    const next = applyAnnotationsOperation(cur, { op: 'upsertReminder', reminder: { id: 'r', text: 'R', itemId: 'p1' } }).doc
    expect((await writeAnnotations(client, 'base', next, cur.rev)).rev).toBe(2)
  })

  it('lenient read: drops invalid and repeated reminders one by one; null note → ""', async () => {
    const { client } = server({
      [annotationsPreference('base')]: {
        version: 1,
        rev: 4,
        updatedAt: null,
        note: null,
        reminders: [
          { id: 'ok', text: 'bien', date: '2026-12-01' },
          { id: 'two', text: 'dos', date: '2026-12-01', itemId: 'p1' },
          { id: 'BAD', text: 'mal id', date: '2026-12-01' },
          { id: 'nolead', text: 'x', seriesId: 's', leadDays: 200 },
          { id: 'ok', text: 'repetido', date: '2026-12-02' },
          'basura',
        ],
      },
    })
    const d = await readAnnotations(client, 'base')
    expect(d).toMatchObject({ rev: 4, note: '', updatedAt: '' })
    expect(d.reminders).toEqual([{ id: 'ok', text: 'bien', date: '2026-12-01', leadDays: 7 }])
  })

  it('deleting a scenario empties its annotations', async () => {
    const { client } = server()
    const a = await createScenario(client, { name: 'A', from: 'base' })
    await writeAnnotations(client, a.id, { note: 'nota', reminders: [rem({ id: 'r', date: '2026-12-01' })] }, 0)
    await deleteScenario(client, a.id)
    expect(await readAnnotations(client, a.id)).toMatchObject({ rev: 2, note: '', reminders: [] })
    // Recreated with the same id: starts with no annotations.
    await createScenario(client, { name: 'A', from: 'base' })
    expect((await resolveAnnotationsChain(client, a.id)).map((s) => [s.scopeId, s.note])).toEqual([['base', ''], [a.id, '']])
  })
})
