const SECTIONS = [
    { kind: 'payment', title: 'Pagos previstos' },
    { kind: 'income', title: 'Ingresos' },
    { kind: 'categoryOverride', title: 'Ajustes de categoría' },
    { kind: 'billAdjustment', title: 'Ajustes de suscripción' },
    { kind: 'cardInstallments', title: 'Cuotas de tarjeta' },
];
const HEADER = '| Fecha | Concepto | Importe | Moneda | Estado | Serie | Modelo/periodo | Notas |';
const SEPARATOR = '|---|---|---:|---|---|---|---|---|';
function esc(s) {
    return (s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}
function money(n) {
    return n.toFixed(2);
}
function sortDate(item) {
    if (item.kind === 'cardInstallments')
        return item.firstMonth;
    return item.kind === 'payment' || item.kind === 'income' ? item.date : item.from;
}
/** ` · tramos: 2027-01–2027-12 60.00; desde 2028-01 70.00` (empty without schedule). */
function scheduleText(schedule) {
    if (!schedule || schedule.length === 0)
        return '';
    const parts = [...schedule]
        .sort((a, b) => a.from.localeCompare(b.from))
        .map((e) => {
        const span = e.to === undefined ? `desde ${e.from}` : `${e.from}–${e.to}`;
        return `${span} ${money(e.amount)}${e.range ? ` (${money(e.range.min)}–${money(e.range.max)})` : ''}`;
    });
    return ` · tramos: ${parts.join('; ')}`;
}
function row(item) {
    let date = '';
    let concept = '';
    let amount = '';
    let currency = '';
    let status = item.status;
    let series = '';
    let tax = '';
    switch (item.kind) {
        case 'payment':
            date = item.date;
            concept = item.description;
            amount = money(item.amount) + (item.range ? ` (${money(item.range.min)}–${money(item.range.max)})` : '');
            currency = item.currency;
            if (item.status === 'partial' && item.paidAmount !== undefined)
                status += ` (pagado ${money(item.paidAmount)})`;
            series = item.series ? `${item.series.id} ${item.series.n}/${item.series.of}` : '';
            tax = item.tax ? `${item.tax.model} ${item.tax.period}` : '';
            if (item.debtGroup)
                concept += ` [${item.debtGroup}]`;
            break;
        case 'income':
            date = item.date;
            concept = item.description;
            amount = money(item.amount) + scheduleText(item.schedule);
            currency = item.currency;
            if (item.repeat) {
                series = `cada ${item.repeat.every}` + (item.repeat.day === 'lastBusinessDay' ? ', último día hábil' : '') + (item.repeat.until ? ` hasta ${item.repeat.until}` : '');
            }
            break;
        case 'categoryOverride':
            date = item.to && item.to !== item.from ? `${item.from} – ${item.to}` : item.from;
            concept = (item.budget !== undefined ? `Presupuesto ${item.budget}` : (item.category ?? '')) + (item.description ? ` — ${item.description}` : '');
            amount = money(item.amount) + scheduleText(item.schedule);
            currency = item.currency;
            break;
        case 'billAdjustment':
            date = item.until ? `${item.from} – ${item.until}` : `desde ${item.from}`;
            concept = (item.description ?? `Suscripción ${item.billId}`) + ` (bill ${item.billId})`;
            amount = money(item.amount) + (item.range ? ` (${money(item.range.min)}–${money(item.range.max)})` : '') + scheduleText(item.schedule);
            currency = item.currency ?? '';
            if (item.provisional)
                status += ' (provisional)';
            if (item.extendsBill)
                status += ' (extiende la suscripción)';
            break;
        case 'cardInstallments':
            date = `${item.firstMonth} ×${item.count}`;
            concept = `${item.description} (tarjeta ${item.cardAccountId})`;
            amount = money(item.amount) + (item.fee !== undefined ? ` · comisión ${money(item.fee)}` : item.feeAlreadyCharged ? ' · comisión ya cargada' : '');
            break;
    }
    return `| ${[date, concept, amount, currency, status, series, tax, item.notes].map(esc).join(' | ')} |`;
}
/** Exports the items document as JSON (the document as is) or Markdown (one table per kind, by date). */
export function exportItems(doc, format) {
    if (format === 'json')
        return JSON.stringify(doc, null, 2);
    if (format !== 'markdown')
        throw new Error(`Unknown export format "${String(format)}"`);
    const lines = ['# Entradas de la proyección', '', `rev ${doc.rev} · actualizado ${doc.updatedAt || '—'}`];
    for (const { kind, title } of SECTIONS) {
        const items = doc.items
            .filter((i) => i.kind === kind)
            .sort((a, b) => sortDate(a).localeCompare(sortDate(b)) || a.id.localeCompare(b.id));
        if (items.length === 0)
            continue;
        lines.push('', `## ${title}`, '', HEADER, SEPARATOR, ...items.map(row));
    }
    if (doc.items.length === 0)
        lines.push('', '_Sin entradas._');
    return lines.join('\n') + '\n';
}
