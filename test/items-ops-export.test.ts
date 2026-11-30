import { describe, expect, it } from 'vitest'
import { applyItemsOperation, exportItems, InvalidOperationError, ItemNotFoundError } from '../src/index.js'
import type { ItemsDoc, PaymentItem } from '../src/index.js'
import { income, payment } from './helpers.js'

const NOW = '2026-11-29T10:00:00.000Z'
const s = (n: number, date: string, amount = 100): PaymentItem =>
  payment({ id: `s-${n}`, date, amount, description: 'Cuota', series: { id: 'serie', n, of: 3 } })

function doc(): ItemsDoc {
  return {
    version: 1,
    rev: 4,
    updatedAt: '2026-11-01T00:00:00.000Z',
    items: [
      payment({ id: 'a', date: '2026-12-01', amount: 10, createdAt: '2026-01-01T00:00:00.000Z' }),
      s(1, '2026-12-20'),
      s(2, '2027-01-20'),
      payment({ id: 'old-paid', date: '2026-09-01', amount: 5, status: 'paid' }),
      income({ id: 'in', date: '2026-10-01', amount: 7, status: 'paid' }),
      income({ id: 'rep', date: '2026-10-01', amount: 7, repeat: { every: 'month' } }),
    ],
  }
}

describe('applyItemsOperation', () => {
  it('upsert replaces in place (keeping createdAt) or appends', () => {
    const d = doc()
    const { doc: r1 } = applyItemsOperation(d, { op: 'upsert', item: payment({ id: 'a', date: '2026-12-02', amount: 11 }) }, { now: NOW })
    expect(r1.items[0]).toMatchObject({ id: 'a', amount: 11, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: NOW })
    expect(r1.rev).toBe(4)
    const { doc: r2 } = applyItemsOperation(d, { op: 'upsert', item: payment({ id: 'z', date: '2026-12-02', amount: 1 }) }, { now: NOW })
    expect(r2.items.at(-1)).toMatchObject({ id: 'z', createdAt: NOW, updatedAt: NOW })
    expect(d.items).toHaveLength(6) // input untouched
  })

  it('upsert validates the item', () => {
    expect(() => applyItemsOperation(doc(), { op: 'upsert', item: payment({ id: 'Bad', date: '2026-12-02', amount: 1 }) })).toThrow(
      InvalidOperationError,
    )
  })

  it('replaceSeries removes the old series and inserts the new one at its position', () => {
    const { doc: r, removed } = applyItemsOperation(doc(), {
      op: 'replaceSeries',
      seriesId: 'serie',
      items: [s(1, '2026-12-21', 90), s(2, '2027-01-21', 90), s(3, '2027-02-21', 90)],
    })
    expect(removed.map((i) => i.id)).toEqual(['s-1', 's-2'])
    expect(r.items.map((i) => i.id)).toEqual(['a', 's-1', 's-2', 's-3', 'old-paid', 'in', 'rep'])
    expect((r.items[1] as PaymentItem).amount).toBe(90)
  })

  it('replaceSeries rejects items without that series id or colliding ids', () => {
    expect(() =>
      applyItemsOperation(doc(), { op: 'replaceSeries', seriesId: 'serie', items: [payment({ id: 'x', date: '2026-12-01', amount: 1 })] }),
    ).toThrow(/series.id/)
    expect(() =>
      applyItemsOperation(doc(), {
        op: 'replaceSeries',
        seriesId: 'serie',
        items: [payment({ id: 'a', date: '2026-12-01', amount: 1, series: { id: 'serie', n: 1, of: 1 } })],
      }),
    ).toThrow(/already used/)
  })

  it('replaceSeries on a new series appends', () => {
    const { doc: r } = applyItemsOperation(doc(), {
      op: 'replaceSeries',
      seriesId: 'nueva',
      items: [payment({ id: 'n1', date: '2027-03-01', amount: 1, series: { id: 'nueva', n: 1, of: 1 } })],
    })
    expect(r.items.at(-1)!.id).toBe('n1')
  })

  it('markPaid: partial when paidAmount < amount, paid otherwise; journals accumulate', () => {
    const { doc: r1 } = applyItemsOperation(doc(), { op: 'markPaid', id: 's-1', journalIds: ['j1'], paidAmount: 40 })
    expect(r1.items[1]).toMatchObject({ status: 'partial', paidAmount: 40, paidJournals: ['j1'] })
    const { doc: r2 } = applyItemsOperation(r1, { op: 'markPaid', id: 's-1', journalIds: ['j2', 'j1'] })
    expect(r2.items[1]).toMatchObject({ status: 'paid', paidJournals: ['j1', 'j2'] })
    expect((r2.items[1] as PaymentItem).paidAmount).toBeUndefined()
    const { doc: r3 } = applyItemsOperation(doc(), { op: 'markPaid', id: 's-1', journalIds: [], paidAmount: 100 })
    expect(r3.items[1]).toMatchObject({ status: 'paid', paidAmount: 100, paidJournals: [] })
  })

  it('markPaid on income and invalid targets', () => {
    const d: ItemsDoc = { ...doc(), items: [...doc().items, income({ id: 'once', date: '2026-12-01', amount: 7 })] }
    const { doc: r } = applyItemsOperation(d, { op: 'markPaid', id: 'once', journalIds: ['j9'] })
    expect(r.items.at(-1)).toMatchObject({ status: 'paid', paidJournals: ['j9'] })
    // 0.17.0: a repeating income collects journals and keeps its status.
    const rep = applyItemsOperation(d, { op: 'markPaid', id: 'rep', journalIds: [] }).doc.items.find((i) => i.id === 'rep')
    expect(rep).toMatchObject({ status: 'fixed', paidJournals: [] })
    expect(() => applyItemsOperation(d, { op: 'markPaid', id: 'once', journalIds: [], paidAmount: 1 })).toThrow(/partially/)
    expect(() => applyItemsOperation(d, { op: 'markPaid', id: 'nope', journalIds: [] })).toThrow(ItemNotFoundError)
    expect(() => applyItemsOperation(d, { op: 'markPaid', id: 'a', journalIds: [], paidAmount: 0 })).toThrow(/> 0/)
  })

  it('delete and deleteSeries', () => {
    const { doc: r1, removed: rm1 } = applyItemsOperation(doc(), { op: 'delete', id: 'a' })
    expect(rm1.map((i) => i.id)).toEqual(['a'])
    expect(r1.items.map((i) => i.id)).not.toContain('a')
    expect(() => applyItemsOperation(doc(), { op: 'delete', id: 'nope' })).toThrow(ItemNotFoundError)
    const { doc: r2, removed: rm2 } = applyItemsOperation(doc(), { op: 'deleteSeries', seriesId: 'serie' })
    expect(rm2.map((i) => i.id)).toEqual(['s-1', 's-2'])
    expect(r2.items).toHaveLength(4)
    expect(applyItemsOperation(doc(), { op: 'deleteSeries', seriesId: 'none' }).removed).toEqual([])
  })

  it('archive removes paid items dated before the given date and returns them', () => {
    const { doc: r, removed } = applyItemsOperation(doc(), { op: 'archive', beforeDate: '2026-10-01' })
    expect(removed.map((i) => i.id)).toEqual(['old-paid'])
    const { removed: r2 } = applyItemsOperation(doc(), { op: 'archive', beforeDate: '2026-10-02' })
    expect(r2.map((i) => i.id)).toEqual(['old-paid', 'in'])
    expect(r.items).toHaveLength(5)
  })
})

describe('exportItems', () => {
  it('json is the document as is', () => {
    const d = doc()
    expect(JSON.parse(exportItems(d, 'json'))).toEqual(d)
  })

  it('markdown has a header and one table per kind ordered by date', () => {
    const d: ItemsDoc = {
      ...doc(),
      items: [
        ...doc().items,
        payment({ id: 'tax', date: '2026-11-30', amount: 506.29, range: { min: 500, max: 510 }, tax: { model: '303', period: '3T' }, notes: 'a | b\nc' }),
        { id: 'ov', kind: 'categoryOverride', status: 'fixed', category: 'Ocio', from: '2026-12', to: '2027-01', amount: 50, currency: 'EUR' },
        { id: 'adj', kind: 'billAdjustment', status: 'estimated', billId: '3', from: '2027-01-01', amount: 9, provisional: true },
      ],
    }
    const md = exportItems(d, 'markdown')
    expect(md).toContain('rev 4 · actualizado 2026-11-01T00:00:00.000Z')
    expect(md).toContain('## Pagos previstos')
    expect(md).toContain('## Ingresos')
    expect(md).toContain('## Ajustes de categoría')
    expect(md).toContain('## Ajustes de suscripción')
    expect(md).toContain('| Fecha | Concepto | Importe | Moneda | Estado | Serie | Modelo/periodo | Notas |')
    const paymentLines = md.split('\n').filter((l) => /^\| 20\d\d-\d\d-\d\d \| (Pago|Cuota)/.test(l))
    expect(paymentLines.map((l) => l.slice(2, 12))).toEqual(['2026-09-01', '2026-11-30', '2026-12-01', '2026-12-20', '2027-01-20'])
    expect(md).toContain('506.29 (500.00–510.00)')
    expect(md).toContain('303 3T')
    expect(md).toContain('a \\| b c')
    expect(md).toContain('serie 1/3')
    expect(md).toContain('2026-12 – 2027-01')
    expect(md).toContain('estimated (provisional)')
  })

  it('markdown of an empty document', () => {
    expect(exportItems({ version: 1, rev: 0, updatedAt: '', items: [] }, 'markdown')).toContain('_Sin entradas._')
  })
})
