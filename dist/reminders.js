import { round2 } from './compute.js';
import { addDays, dayDiff, firstDayOfMonth, isValidMonth, lastDayOfMonth } from './dates.js';
/**
 * Notes and reminders visible on `today` for a chain of annotation scopes (most general first).
 * Pure; `factorOf` converts a currency to the primary one (null when there is no rate).
 */
export function activeAnnotations(scopes, items, today, factorOf) {
    const notes = scopes
        .filter((s) => s.note.trim() !== '')
        .map((s) => ({ scopeId: s.scopeId, scopeName: s.scopeName, text: s.note }));
    const payments = items.filter((i) => i.kind === 'payment');
    const byId = new Map(items.map((i) => [i.id, i]));
    const warnings = [];
    const out = [];
    scopes.forEach((scope, si) => {
        const base = { scopeId: scope.scopeId, scopeName: scope.scopeName };
        const forItem = (reminderId, text, leadDays, p) => {
            if (p.status === 'paid' || today < addDays(p.date, -leadDays))
                return;
            const daysLeft = dayDiff(today, p.date);
            const f = factorOf(p.currency);
            out.push({
                scope: si,
                r: {
                    ...base,
                    reminderId,
                    text,
                    dueDate: p.date,
                    daysLeft,
                    overdue: daysLeft < 0,
                    itemId: p.id,
                    itemDescription: p.description,
                    ...(f === null ? {} : { amount: round2(p.amount * f) }),
                },
            });
        };
        for (const rem of scope.reminders) {
            if (rem.dismissed)
                continue;
            if (rem.date !== undefined) {
                const month = isValidMonth(rem.date);
                const due = month ? lastDayOfMonth(rem.date) : rem.date;
                const from = addDays(month ? firstDayOfMonth(rem.date) : rem.date, -rem.leadDays);
                if (today < from || today > due)
                    continue;
                out.push({
                    scope: si,
                    r: { ...base, reminderId: rem.id, text: rem.text, dueDate: due, daysLeft: dayDiff(today, due), overdue: false },
                });
            }
            else if (rem.itemId !== undefined) {
                const item = byId.get(rem.itemId);
                if (!item || item.kind !== 'payment') {
                    warnings.push({
                        code: 'reminderItemMissing',
                        itemId: rem.itemId,
                        message: `Reminder "${rem.id}" (${scope.scopeName}) points to "${rem.itemId}", which is not a payment of this projection`,
                    });
                    continue;
                }
                forItem(rem.id, rem.text, rem.leadDays, item);
            }
            else if (rem.seriesId !== undefined) {
                const dismissed = new Set(rem.dismissedItemIds ?? []);
                for (const p of payments) {
                    if (p.series?.id === rem.seriesId && !dismissed.has(p.id))
                        forItem(rem.id, rem.text, rem.leadDays, p);
                }
            }
        }
    });
    out.sort((a, b) => (a.r.dueDate < b.r.dueDate ? -1 : a.r.dueDate > b.r.dueDate ? 1 : a.scope - b.scope));
    return { notes, reminders: out.map((o) => o.r), warnings };
}
