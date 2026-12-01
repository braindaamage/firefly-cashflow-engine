import { addDays, addMonthsClamped, addMonthsToMonth, dayDiff, firstDayOfMonth, isValidDate, lastBusinessDay, lastDayOfMonth, monthDiff, monthOf, parseDate, } from './dates.js';
import { computeAccountBalances } from './accounts.js';
import { activeAnnotations } from './reminders.js';
import { DEBT_ACCOUNT_TYPES, DEFAULT_CONFIG, PAYOFF_EPSILON, POSSIBLY_PAID_DAYS, POSSIBLY_PAID_TOLERANCE, UNCATEGORIZED, } from './schemas.js';
// ─── Helpers ──────────────────────────────────────────────────────────────────
/** Rounds to 2 decimals (half away from zero), normalising −0 to 0. */
export function round2(x) {
    const r = (Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-7)) / 100;
    return r === 0 ? 0 : r;
}
function sum(xs) {
    return xs.reduce((a, b) => a + b, 0);
}
export function median(xs) {
    if (xs.length === 0)
        return 0;
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
/** Picks the main figure of an amount with an optional range according to `mode`. */
export function pickRange(amount, range, mode) {
    if (!range)
        return amount;
    if (mode === 'min')
        return range.min;
    if (mode === 'max')
        return range.max;
    return (range.min + range.max) / 2;
}
/**
 * Merges scenario items into the stored ones: same `id` replaces (keeping the
 * position), the rest is appended.
 */
export function mergeScenario(items, scenarioItems = []) {
    const byId = new Map(scenarioItems.map((i) => [i.id, i]));
    const merged = items.map((i) => byId.get(i.id) ?? i);
    const stored = new Set(items.map((i) => i.id));
    for (const s of scenarioItems)
        if (!stored.has(s.id))
            merged.push(s);
    return merged;
}
const MONTH_STEPS = { monthly: 1, quarterly: 3, 'half-year': 6, yearly: 12 };
const DAY_STEPS = { daily: 1, weekly: 7 };
/**
 * All occurrences of a bill between `from` and `to` (both inclusive), also
 * bounded by `endDate`. Monthly-or-longer periods keep the day of `startDate`,
 * clamped to the end of shorter months without carrying the clamp over.
 * Unknown frequencies yield no occurrences.
 */
export function billOccurrences(bill, from, to) {
    const every = Math.max(0, Math.floor(bill.skip || 0)) + 1;
    const limit = bill.endDate && bill.endDate < to ? bill.endDate : to;
    const out = [];
    const months = MONTH_STEPS[bill.repeatFreq];
    const days = DAY_STEPS[bill.repeatFreq];
    if (months !== undefined) {
        const step = months * every;
        let k = Math.max(0, Math.floor(monthDiff(monthOf(bill.startDate), monthOf(from)) / step) - 1);
        for (;;) {
            const d = addMonthsClamped(bill.startDate, k * step);
            if (d > limit)
                break;
            if (d >= from)
                out.push(d);
            k++;
        }
    }
    else if (days !== undefined) {
        const step = days * every;
        let k = Math.max(0, Math.floor(dayDiff(bill.startDate, from) / step) - 1);
        for (;;) {
            const d = addDays(bill.startDate, k * step);
            if (d > limit)
                break;
            if (d >= from)
                out.push(d);
            k++;
        }
    }
    return out;
}
/** Days after which a Firefly exchange rate raises `staleRate`. */
const STALE_RATE_DAYS = 10;
/**
 * Occurrences of a bill from the one before the current month (if any) to the
 * one after it, plus everything up to `horizonEnd`. Bounded by the bill's own
 * start and end dates.
 */
function billOccurrencesAround(bill, curMonth, horizonEnd) {
    const every = Math.max(0, Math.floor(bill.skip || 0)) + 1;
    const span = 12 * every + 1;
    const from = firstDayOfMonth(addMonthsToMonth(curMonth, -span));
    const afterMonth = lastDayOfMonth(addMonthsToMonth(curMonth, span));
    const to = afterMonth > horizonEnd ? afterMonth : horizonEnd;
    return billOccurrences(bill, from, to);
}
/**
 * Occurrences of a repeating income from `date` every 1/3/12 months up to `to` (inclusive).
 * With `repeat.day: 'lastBusinessDay'` each period's month (still counted from the month of
 * `date`) is mapped to its last business day (Mon–Fri, not in `options.holidays`); `until`
 * and the `from`/`to` window then apply to the mapped date.
 */
export function incomeOccurrences(item, from, to, options = {}) {
    if (!item.repeat)
        return item.date >= from && item.date <= to ? [item.date] : [];
    const step = item.repeat.every === 'month' ? 1 : item.repeat.every === 'quarter' ? 3 : 12;
    const limit = item.repeat.until && item.repeat.until < to ? item.repeat.until : to;
    const lastBusiness = item.repeat.day === 'lastBusinessDay';
    const out = [];
    let k = Math.max(0, Math.floor(monthDiff(monthOf(item.date), monthOf(from)) / step) - 1);
    for (;;) {
        const raw = addMonthsClamped(item.date, k * step);
        const d = lastBusiness ? lastBusinessDay(monthOf(raw), options.holidays ?? []) : raw;
        if (d > limit)
            break;
        if (d >= from)
            out.push(d);
        k++;
    }
    return out;
}
/** The schedule entry covering `month` (YYYY-MM), if any; an entry without `to` is open-ended. */
export function scheduleEntryFor(schedule, month) {
    if (!schedule)
        return undefined;
    return schedule.find((e) => month >= e.from && (e.to === undefined || month <= e.to));
}
function newRow(id, label, n, sortKey = '') {
    return { id, label, cells: new Array(n).fill(null), currencies: new Set(), sortKey, plan: 0, actual: 0 };
}
function addToRow(row, idx, value, opts = {}) {
    let c = row.cells[idx];
    if (!c) {
        c = { value: 0, min: 0, max: 0, hasRange: false, manual: false, estimated: false, itemIds: [], dates: [], scheduleFrom: [] };
        row.cells[idx] = c;
    }
    c.value += value;
    if (opts.range) {
        c.hasRange = true;
        c.min += opts.range.min;
        c.max += opts.range.max;
    }
    else {
        c.min += value;
        c.max += value;
    }
    if (opts.manual)
        c.manual = true;
    if (opts.estimated)
        c.estimated = true;
    if (opts.itemId && !c.itemIds.includes(opts.itemId))
        c.itemIds.push(opts.itemId);
    if (opts.date)
        c.dates.push(opts.date);
    if (opts.scheduleFrom && !c.scheduleFrom.includes(opts.scheduleFrom))
        c.scheduleFrom.push(opts.scheduleFrom);
}
/** Group by category, sum per category (round2), and put any rounding residual on the largest one. */
function buildBreakdown(entries, total) {
    const byCat = new Map();
    for (const { tx, v, accountId, accountName } of entries) {
        const category = tx.category ?? UNCATEGORIZED;
        let c = byCat.get(category);
        if (!c) {
            c = { category, actual: 0, transactions: [], raw: 0 };
            byCat.set(category, c);
        }
        c.raw += v;
        c.transactions.push({
            journalId: tx.journalId,
            groupId: tx.groupId,
            date: tx.date,
            description: tx.description,
            accountId,
            accountName,
            amount: tx.amount,
            currency: tx.currency,
            amountPrimary: round2(v),
        });
    }
    const list = [...byCat.values()];
    for (const c of list) {
        c.actual = round2(c.raw);
        c.transactions.sort((a, b) => a.date.localeCompare(b.date));
    }
    list.sort((a, b) => b.actual - a.actual || a.category.localeCompare(b.category));
    if (list.length)
        list[0].actual = round2(list[0].actual + (total - round2(list.reduce((s, c) => s + c.actual, 0))));
    return list.map(({ category, actual, transactions }) => ({ category, actual, transactions }));
}
function finalizeRow(row) {
    const out = {
        id: row.id,
        label: row.label,
        values: row.cells.map((c) => round2(c?.value ?? 0)),
        cells: row.cells.map((c) => {
            if (!c)
                return null;
            const cell = {};
            if (c.manual)
                cell.manual = true;
            if (c.estimated)
                cell.estimated = true;
            if (c.hasRange)
                cell.range = { min: round2(c.min), max: round2(c.max) };
            if (c.itemIds.length)
                cell.itemIds = [...c.itemIds];
            if (c.dates.length)
                cell.dates = [...c.dates].sort();
            if (c.scheduleFrom.length)
                cell.scheduleFrom = [...c.scheduleFrom];
            return Object.keys(cell).length ? cell : null;
        }),
    };
    if (row.currencies.size === 1)
        out.currency = [...row.currencies][0];
    out.plan = round2(row.plan);
    out.actual = round2(row.actual);
    if (row.breakdown)
        out.breakdown = buildBreakdown(row.breakdown, out.actual);
    if (row.group) {
        out.kind = 'budgetGroup';
        out.budget = { ...row.group.budget };
        out.children = row.group.children.map(finalizeRow);
    }
    return out;
}
/**
 * Budget of each category, for the active budgets:
 * 1. votes: the budget carried by a strict majority of ALL its variable withdrawals of the closed history months
 *    (`isHistoryVariable`, so never the current month), with at least 2 of them;
 * 2. otherwise the active rules with `set_budget` and `category_is`; 3. then `config.budgetGroups`;
 * 4. finally the budget with the same name (if the category has transactions).
 * Excluded categories never belong to a budget.
 */
function budgetMembership(data, config, active, isHistoryVariable) {
    const out = new Map();
    const ambiguous = [];
    const byVotesOnly = new Set();
    if (active.length === 0)
        return { members: out, ambiguous, byVotesOnly };
    const byId = new Map(active.map((b) => [b.id, b]));
    const byName = new Map();
    for (const b of active)
        if (!byName.has(b.name))
            byName.set(b.name, b);
    const excluded = new Set(config.excludedCategories);
    // 1. Votes over every variable withdrawal of the closed history months.
    const counts = new Map();
    for (const tx of data.transactions) {
        if (!isHistoryVariable(tx))
            continue;
        const cat = tx.category ?? UNCATEGORIZED;
        if (excluded.has(cat))
            continue;
        const e = counts.get(cat) ?? { total: 0, byBudget: new Map() };
        e.total++;
        if (tx.budgetId && byId.has(tx.budgetId))
            e.byBudget.set(tx.budgetId, (e.byBudget.get(tx.budgetId) ?? 0) + 1);
        counts.set(cat, e);
    }
    const byVotes = new Set();
    for (const [cat, { total, byBudget }] of counts) {
        if (byBudget.size === 0)
            continue;
        let top = null;
        for (const [id, c] of byBudget)
            if (!top || c > top[1] || (c === top[1] && id < top[0]))
                top = [id, c];
        if (top[1] * 2 > total && top[1] >= 2) {
            out.set(cat, top[0]);
            byVotes.add(cat);
        }
        else {
            ambiguous.push({ category: cat, budgetId: top[0], count: top[1], total });
        }
    }
    // 2. Rules, 3. configuration, 4. same name: only for categories still without a budget.
    const backing = new Map();
    const fallback = (cat, b) => {
        if (!b)
            return;
        const set = backing.get(cat) ?? new Set();
        set.add(b.id);
        backing.set(cat, set);
        if (!out.has(cat))
            out.set(cat, b.id);
    };
    for (const r of data.budgetRules ?? []) {
        if (!r.active)
            continue;
        for (const cat of r.categories)
            fallback(cat, byName.get(r.budgetName));
    }
    for (const [name, cats] of Object.entries(config.budgetGroups ?? {}))
        for (const cat of cats)
            fallback(cat, byName.get(name));
    // The category named like the budget (its principal), only when it is a real category with transactions.
    const seen = new Set(data.transactions.map((tx) => tx.category ?? UNCATEGORIZED));
    for (const b of active)
        if (seen.has(b.name))
            fallback(b.name, b);
    for (const cat of byVotes)
        if (!backing.get(cat)?.has(out.get(cat)))
            byVotesOnly.add(cat);
    for (const cat of excluded)
        out.delete(cat);
    return { members: out, ambiguous, byVotesOnly };
}
function rowTotals(rows, n) {
    const t = new Array(n).fill(0);
    for (const r of rows)
        r.cells.forEach((c, i) => (t[i] += c?.value ?? 0));
    return t;
}
function section(rows, n) {
    const raw = rowTotals(rows, n);
    const rawPlan = sum(rows.map((r) => r.plan));
    const rawActual = sum(rows.map((r) => r.actual));
    return {
        section: { total: raw.map(round2), rows: rows.map(finalizeRow), planTotal: round2(rawPlan), actualTotal: round2(rawActual) },
        raw,
        rawPlan,
        rawActual,
    };
}
function runCore(today, data, config, items, horizonMonths, mode) {
    parseDate(today);
    const curMonth = monthOf(today);
    const n = horizonMonths + 1;
    const months = Array.from({ length: n }, (_, i) => addMonthsToMonth(curMonth, i));
    const horizonEnd = lastDayOfMonth(months[n - 1]);
    const curStart = firstDayOfMonth(curMonth);
    const curEnd = lastDayOfMonth(curMonth);
    const warnings = [];
    const primary = data.currency.code;
    // Rates: loaded ones, overridden by the configuration.
    const rates = { ...data.ratesUsed };
    for (const [code, factor] of Object.entries(config.fxOverrides ?? {})) {
        rates[code] = { factor, date: null, source: 'override' };
    }
    const missing = new Set(data.missingRates.filter((c) => !rates[c] && c !== primary));
    const usedRates = new Set();
    const factorOf = (currency) => {
        if (currency === primary)
            return 1;
        const f = rates[currency]?.factor ?? null;
        if (f !== null)
            usedRates.add(currency);
        return f;
    };
    const overridden = new Set(Object.keys(config.fxOverrides ?? {}).filter((c) => c !== primary));
    /**
     * Amount in the primary currency that Firefly precomputed (`pc_*`), or null
     * when it must not be trusted: currency with an `fxOverrides` entry, or a
     * 0 next to a non-zero original amount.
     */
    const pcValue = (pc, original, currency) => {
        if (pc === null || pc === undefined || overridden.has(currency))
            return null;
        if (pc === 0 && original !== 0)
            return null;
        return pc;
    };
    const toPrimary = (amount, currency) => {
        const f = factorOf(currency);
        if (f === null) {
            missing.add(currency);
            return null;
        }
        return amount * f;
    };
    const monthIndex = (date) => {
        const d = monthDiff(curMonth, monthOf(date));
        return d >= 0 && d < n ? d : -1;
    };
    const accountsById = new Map(data.accounts.map((a) => [a.id, a]));
    const billsById = new Map(data.bills.map((b) => [b.id, b]));
    const unknownAccounts = new Set();
    const checkAccount = (id, itemId) => {
        if (!id || accountsById.has(id) || unknownAccounts.has(id))
            return;
        unknownAccounts.add(id);
        warnings.push({
            code: 'unknownAccount',
            ...(itemId ? { itemId } : {}),
            message: `Account ${id} does not exist in Firefly`,
        });
    };
    const payments = items.filter((i) => i.kind === 'payment');
    const incomes = items.filter((i) => i.kind === 'income');
    const overrides = items.filter((i) => i.kind === 'categoryOverride');
    const adjustments = items.filter((i) => i.kind === 'billAdjustment');
    // Every value added to a cell, for the balance by account (accounts.ts).
    const flows = [];
    // ── History window ──
    const prevMonth = addMonthsToMonth(curMonth, -1);
    const nominalFirst = addMonthsToMonth(curMonth, -config.historyMonths);
    let earliest = null;
    for (const tx of data.transactions)
        if (earliest === null || tx.date < earliest)
            earliest = tx.date;
    const firstUsed = earliest && monthOf(earliest) > nominalFirst ? monthOf(earliest) : nominalFirst;
    const historyMonthsUsed = earliest ? Math.max(0, monthDiff(firstUsed, curMonth)) : 0;
    const historyMonthList = Array.from({ length: historyMonthsUsed }, (_, i) => addMonthsToMonth(firstUsed, i));
    const historyIdx = new Map(historyMonthList.map((m, i) => [m, i]));
    const historyRange = historyMonthsUsed > 0
        ? { from: firstDayOfMonth(firstUsed), to: lastDayOfMonth(prevMonth) }
        : { from: firstDayOfMonth(nominalFirst), to: lastDayOfMonth(prevMonth) };
    if (historyMonthsUsed === 0) {
        warnings.push({ code: 'noHistory', message: 'No complete month of history: variable spending is 0' });
    }
    // ── Current month (plan vs actual) ──
    // Transactions of the current month up to today, and the ones already counted in some row's `actual`.
    const curTx = data.transactions.filter((tx) => monthOf(tx.date) === curMonth);
    // Journals an agent linked to an item: they count in that item's actual, never in variable.
    const itemJournals = new Set();
    for (const i of items)
        if ('paidJournals' in i && i.paidJournals)
            for (const j of i.paidJournals)
                if (j)
                    itemJournals.add(j);
    const counted = new Set();
    const txPrimary = (tx) => pcValue(tx.pcAmount, tx.amount, tx.currency) ?? toPrimary(tx.amount, tx.currency);
    const txByJournal = new Map();
    for (const tx of data.transactions) {
        if (!tx.journalId)
            continue;
        const list = txByJournal.get(tx.journalId) ?? [];
        list.push(tx);
        txByJournal.set(tx.journalId, list);
    }
    /**
     * Actual of an item linked by `paidJournals`: this month's transactions of `type`
     * whose journal is linked. `loaded` tells whether any linked journal was loaded at all.
     */
    const linkedActual = (journals, type) => {
        let amount = 0;
        let loaded = false;
        for (const j of new Set(journals ?? [])) {
            if (!j)
                continue;
            for (const tx of txByJournal.get(j) ?? []) {
                loaded = true;
                // A transaction belongs to one owner only: bills and earlier items keep it.
                if (tx.type !== type || monthOf(tx.date) !== curMonth || counted.has(tx))
                    continue;
                const v = txPrimary(tx);
                if (v === null)
                    continue;
                amount += v;
                counted.add(tx);
            }
        }
        return { amount, loaded };
    };
    // ── Variable spending ──
    const excluded = new Set(config.excludedCategories);
    const subscriptionOnly = new Set(config.subscriptionOnlyCategories);
    const catTotals = new Map();
    const isHistoryVariable = (tx) => tx.type === 'withdrawal' &&
        !tx.billId &&
        !(tx.destinationType && DEBT_ACCOUNT_TYPES.includes(tx.destinationType)) &&
        historyIdx.has(monthOf(tx.date));
    for (const tx of data.transactions) {
        if (!isHistoryVariable(tx))
            continue;
        const hi = historyIdx.get(monthOf(tx.date));
        const amount = pcValue(tx.pcAmount, tx.amount, tx.currency) ?? toPrimary(tx.amount, tx.currency);
        if (amount === null)
            continue;
        const cat = tx.category ?? UNCATEGORIZED;
        let entry = catTotals.get(cat);
        if (!entry) {
            entry = { totals: new Array(historyMonthsUsed).fill(0), withData: new Set() };
            catTotals.set(cat, entry);
        }
        entry.totals[hi] += amount;
        entry.withData.add(hi);
    }
    const modeOf = (cat) => excluded.has(cat) ? 'excluded' : subscriptionOnly.has(cat) ? 'subscriptionOnly' : 'average';
    const rawStats = [...catTotals.entries()].map(([category, e]) => ({
        category,
        mode: modeOf(category),
        mean: historyMonthsUsed > 0 ? sum(e.totals) / historyMonthsUsed : 0,
        median: median(e.totals),
        monthsWithData: e.withData.size,
    }));
    rawStats.sort((a, b) => b.mean - a.mean || a.category.localeCompare(b.category));
    const meanOf = new Map(rawStats.map((s) => [s.category, s.mean]));
    // ── Budget groups ──
    if (data.budgetsUnavailable) {
        warnings.push({ code: 'budgetsUnavailable', message: 'Firefly budgets, budget limits or rules could not be loaded: variable spending is projected by category only' });
    }
    const activeBudgets = data.budgetsUnavailable ? [] : (data.budgets ?? []).filter((b) => b.active);
    const budgetByName = new Map();
    for (const b of activeBudgets)
        if (!budgetByName.has(b.name))
            budgetByName.set(b.name, b);
    const budgetById = new Map(activeBudgets.map((b) => [b.id, b]));
    // Budget ids of the transactions can be checked only when the budgets were loaded.
    const budgetsKnown = !data.budgetsUnavailable && data.budgets !== undefined;
    const { members: membership, ambiguous, byVotesOnly } = budgetMembership(data, config, activeBudgets, isHistoryVariable);
    for (const a of ambiguous) {
        const name = budgetById.get(a.budgetId).name;
        warnings.push({
            code: 'memberAmbiguous',
            category: a.category,
            budget: name,
            count: a.count,
            total: a.total,
            message: `${a.category}: ${a.count} of its ${a.total} variable transactions in the history carry budget ${name}, not a majority of at least 2: membership left to the rules and the configuration`,
        });
    }
    for (const cat of byVotesOnly) {
        if (!((meanOf.get(cat) ?? 0) > 0))
            continue;
        const name = budgetById.get(membership.get(cat)).name;
        warnings.push({
            code: 'memberByVotesOnly',
            category: cat,
            budget: name,
            message: `${cat} belongs to budget ${name} only because most of its transactions carry it (no rule set_budget nor budgetGroups entry backs it): its average is no longer projected on its own`,
        });
    }
    const groupById = new Map();
    const groupFor = (b) => {
        let g = groupById.get(b.id);
        if (!g) {
            g = { budget: b, members: [], actual: 0, childActual: new Map() };
            groupById.set(b.id, g);
        }
        return g;
    };
    const memberGroup = new Map();
    for (const b of activeBudgets) {
        for (const [cat, id] of membership)
            if (id === b.id) {
                const g = groupFor(b);
                g.members.push(cat);
                memberGroup.set(cat, g);
            }
    }
    /** Same filter as variable spending of the current month (the actual). */
    const isCurrentVariable = (tx) => tx.type === 'withdrawal' &&
        !tx.billId &&
        !(tx.destinationType && DEBT_ACCOUNT_TYPES.includes(tx.destinationType)) &&
        !excluded.has(tx.category ?? UNCATEGORIZED) &&
        !(tx.journalId && itemJournals.has(tx.journalId));
    // Any active budget carried by variable spending of the current month is a group, even without members (its budget rules).
    for (const tx of curTx) {
        const b = tx.budgetId ? budgetById.get(tx.budgetId) : undefined;
        if (b && isCurrentVariable(tx))
            groupFor(b);
    }
    // Overrides of a whole budget group (`budget`), winner per month like the category ones.
    const budgetOverrideAt = new Map();
    const categoryOverrides = [];
    for (const o of overrides) {
        if (o.budget !== undefined) {
            let b = budgetByName.get(o.budget);
            if (!b && data.budgetsUnavailable) {
                // Budgets not loaded: the override still projects its plan, in a row of its own (no members, no actual).
                b = { id: `name:${o.budget}`, name: o.budget, active: true, autoType: null, autoAmount: null, autoPeriod: null, currency: primary, limits: [] };
                budgetByName.set(o.budget, b);
                groupFor(b).synthetic = true;
            }
            if (!b) {
                warnings.push({ code: 'unknownBudget', itemId: o.id, budget: o.budget, message: `categoryOverride ${o.id} refers to budget "${o.budget}", which is not an active Firefly budget: ignored` });
                continue;
            }
            groupFor(b);
            const slots = budgetOverrideAt.get(b.id) ?? new Array(n).fill(undefined);
            budgetOverrideAt.set(b.id, slots);
            const to = o.to ?? o.from;
            for (let i = 0; i < n; i++) {
                const m = months[i];
                if (m < o.from || m > to)
                    continue;
                const cur = slots[i];
                if (!cur || o.from >= cur.from)
                    slots[i] = o;
            }
            continue;
        }
        if (o.category === undefined)
            continue;
        const g = memberGroup.get(o.category);
        if (g) {
            warnings.push({
                code: 'memberOverrideIgnored',
                itemId: o.id,
                category: o.category,
                budget: g.budget.name,
                message: `categoryOverride ${o.id} on ${o.category} is ignored: the category belongs to budget ${g.budget.name} (override the budget with \`budget\` instead)`,
            });
            continue;
        }
        categoryOverrides.push(o);
    }
    // Override winner per category and month: latest `from`, ties → later in the list.
    const overrideAt = new Map();
    for (const o of categoryOverrides) {
        const slots = overrideAt.get(o.category) ?? new Array(n).fill(undefined);
        overrideAt.set(o.category, slots);
        const to = o.to ?? o.from;
        for (let i = 0; i < n; i++) {
            const m = months[i];
            if (m < o.from || m > to)
                continue;
            const cur = slots[i];
            if (!cur || o.from >= cur.from)
                slots[i] = o;
        }
    }
    // Actual of the current month: same filter as history; excluded categories go to "other outflows".
    // A transaction with the budget of a group counts in that group; one of a member category without budget, in the member's group.
    const variableActual = new Map();
    const withoutBudget = new Map();
    const inactive = new Map();
    const otherBudget = new Map();
    for (const tx of curTx) {
        if (tx.type !== 'withdrawal' || tx.billId)
            continue;
        if (tx.destinationType && DEBT_ACCOUNT_TYPES.includes(tx.destinationType))
            continue;
        const cat = tx.category ?? UNCATEGORIZED;
        if (excluded.has(cat))
            continue;
        if (tx.journalId && itemJournals.has(tx.journalId))
            continue;
        const amount = txPrimary(tx);
        if (amount === null)
            continue;
        counted.add(tx);
        const byBudget = tx.budgetId ? groupById.get(tx.budgetId) : undefined;
        const member = memberGroup.get(cat);
        const g = byBudget ?? member;
        // A budget that is not an active one (inactive or deleted): the transaction goes to its category's group, or loose.
        const inactiveBudget = budgetsKnown && !!tx.budgetId && !budgetById.has(tx.budgetId);
        if (inactiveBudget) {
            const k = `${cat}\u0000${tx.budgetId}`;
            const w = inactive.get(k) ?? { category: cat, budget: tx.budgetName ?? tx.budgetId, count: 0 };
            w.count++;
            inactive.set(k, w);
        }
        if (!g) {
            variableActual.set(cat, (variableActual.get(cat) ?? 0) + amount);
            continue;
        }
        g.actual += amount;
        g.childActual.set(cat, (g.childActual.get(cat) ?? 0) + amount);
        if (inactiveBudget) {
            // Reported as inactiveBudget, not as a transaction without budget.
        }
        else if (!byBudget) {
            const w = withoutBudget.get(cat) ?? { group: g, count: 0 };
            w.count++;
            withoutBudget.set(cat, w);
        }
        else if (member && member !== byBudget) {
            const k = `${cat}\u0000${byBudget.budget.id}`;
            const w = otherBudget.get(k) ?? { category: cat, group: byBudget, count: 0 };
            w.count++;
            otherBudget.set(k, w);
        }
    }
    for (const [cat, { group, count }] of withoutBudget) {
        warnings.push({
            code: 'memberWithoutBudget',
            month: curMonth,
            category: cat,
            budget: group.budget.name,
            count,
            message: `${count} transaction(s) of ${cat} this month have no budget: counted in budget ${group.budget.name}`,
        });
    }
    for (const { category, budget, count } of inactive.values()) {
        const g = memberGroup.get(category);
        warnings.push({
            code: 'inactiveBudget',
            month: curMonth,
            category,
            budget,
            count,
            message: `${count} transaction(s) of ${category} this month carry budget ${budget}, which is not an active Firefly budget: counted ${g ? `in budget ${g.budget.name}` : 'in the category'}`,
        });
    }
    for (const { category, group, count } of otherBudget.values()) {
        warnings.push({
            code: 'memberOtherBudget',
            month: curMonth,
            category,
            budget: group.budget.name,
            count,
            message: `${count} transaction(s) of ${category} (budget ${memberGroup.get(category).budget.name}) this month carry budget ${group.budget.name}: counted there`,
        });
    }
    const variableCats = new Set();
    for (const s of rawStats)
        if (s.mode === 'average' && s.mean !== 0 && !memberGroup.has(s.category))
            variableCats.add(s.category);
    for (const [cat, slots] of overrideAt)
        if (slots.some(Boolean))
            variableCats.add(cat);
    for (const [cat, amount] of variableActual)
        if (amount !== 0 && !memberGroup.has(cat))
            variableCats.add(cat);
    const variableRows = [];
    // Items whose fixed account splits exceeded the category: first month and number of months.
    const splitExcess = new Map();
    /** Fixed account parts of an override active in month `i`, scaled like the month's projected value and capped at it. */
    const splitsFor = (o, i, v, full) => {
        if (!o.accountSplits || v <= 0 || full <= 0)
            return [];
        const month = months[i];
        const scale = v / full;
        const parts = [];
        for (const sp of o.accountSplits) {
            if ((sp.from ?? o.from) > month || (sp.to ?? o.to ?? o.from) < month)
                continue;
            const a = toPrimary(sp.amount, sp.currency);
            if (a === null)
                continue;
            parts.push({ accountId: sp.accountId, amount: a * scale });
        }
        const sum = parts.reduce((s, x) => s + x.amount, 0);
        if (sum > v + 1e-9) {
            const k = splitExcess.get(o.id);
            if (k)
                k.count++;
            else
                splitExcess.set(o.id, { month, count: 1 });
            return parts.map((x) => ({ accountId: x.accountId, amount: (x.amount * v) / sum }));
        }
        return parts;
    };
    for (const cat of variableCats) {
        const row = newRow(cat, cat, n);
        const slots = overrideAt.get(cat);
        for (let i = 0; i < n; i++) {
            const o = slots?.[i];
            let full = 0;
            let entry;
            if (o) {
                entry = scheduleEntryFor(o.schedule, months[i]);
                full = toPrimary(entry?.amount ?? o.amount, o.currency) ?? 0;
                row.currencies.add(o.currency);
            }
            else if (modeOf(cat) === 'average') {
                full = meanOf.get(cat) ?? 0;
            }
            let v = full;
            if (i === 0) {
                // Current month: plan is the whole month, pending what is left of it after the actual.
                row.plan = full;
                row.actual = variableActual.get(cat) ?? 0;
                v = Math.max(full - row.actual, 0);
            }
            if (o) {
                addToRow(row, i, v, {
                    manual: true,
                    itemId: o.id,
                    estimated: o.status === 'estimated',
                    ...(entry ? { scheduleFrom: entry.from } : {}),
                });
            }
            else if (v !== 0) {
                addToRow(row, i, v);
            }
            if (v !== 0) {
                const splits = o ? splitsFor(o, i, v, full) : [];
                flows.push({
                    kind: 'variable',
                    idx: i,
                    amount: v,
                    category: cat,
                    ...(o?.accountId ? { itemAccountId: o.accountId } : {}),
                    ...(splits.length > 0 ? { splits } : {}),
                });
            }
        }
        variableRows.push(row);
    }
    // Budget group rows: plan from Firefly (limit of the month, else monthly auto-budget) or a `budget` override.
    const sortValue = new Map();
    for (const g of groupById.values()) {
        const b = g.budget;
        const row = newRow(g.synthetic ? `budget-name:${b.name}` : `budget:${b.id}`, b.name, n);
        const autoMonthly = b.autoType !== null && b.autoAmount !== null && b.autoPeriod === 'monthly';
        if (b.autoType !== null && b.autoPeriod !== null && b.autoPeriod !== 'monthly') {
            warnings.push({ code: 'budgetPeriodUnsupported', budget: b.name, message: `Budget ${b.name} has a ${b.autoPeriod} auto-budget: only monthly is supported, treated as without auto-budget` });
        }
        const limitOf = (m) => {
            let total = null;
            for (const l of b.limits) {
                if (monthOf(l.start) !== m || monthOf(l.end) !== m)
                    continue;
                total = (total ?? 0) + (toPrimary(l.amount, l.currency) ?? 0);
                row.currencies.add(l.currency);
            }
            return total;
        };
        const autoValue = autoMonthly ? toPrimary(b.autoAmount, b.currency) : null;
        let rollover = null;
        let withoutLimitFrom = null;
        // Account of the flow: the principal category (same name as the budget), else the member that spent most in the history.
        const principal = g.members.includes(b.name) ? b.name : null;
        let accountCategory = principal;
        if (accountCategory === null) {
            let best = -Infinity;
            for (const c of [...g.members].sort((x, y) => x.localeCompare(y))) {
                const spent = sum(catTotals.get(c)?.totals ?? []);
                if (spent > best) {
                    best = spent;
                    accountCategory = c;
                }
            }
        }
        // A group without members (only spending that carried its budget): the category that spent most this month.
        if (accountCategory === null) {
            let best = -Infinity;
            for (const [c, v] of [...g.childActual].sort((x, y) => x[0].localeCompare(y[0]))) {
                if (v > best) {
                    best = v;
                    accountCategory = c;
                }
            }
        }
        const flowCategory = accountCategory ?? b.name;
        const slots = budgetOverrideAt.get(b.id);
        for (let i = 0; i < n; i++) {
            const o = slots?.[i];
            let full = 0;
            let entry;
            const limit = limitOf(months[i]);
            if (i === 0 && b.autoType === 'rollover' && limit !== null && autoValue !== null)
                rollover = limit - autoValue;
            if (o) {
                entry = scheduleEntryFor(o.schedule, months[i]);
                full = toPrimary(entry?.amount ?? o.amount, o.currency) ?? 0;
                row.currencies.add(o.currency);
            }
            else if (limit !== null) {
                full = limit;
            }
            else if (autoValue !== null) {
                full = autoValue;
                row.currencies.add(b.currency);
            }
            else if (withoutLimitFrom === null) {
                withoutLimitFrom = months[i];
            }
            let v = full;
            if (i === 0) {
                row.plan = full;
                row.actual = g.actual;
                v = Math.max(full - row.actual, 0);
            }
            if (o) {
                addToRow(row, i, v, {
                    manual: true,
                    itemId: o.id,
                    estimated: o.status === 'estimated',
                    ...(entry ? { scheduleFrom: entry.from } : {}),
                });
            }
            else if (v !== 0) {
                addToRow(row, i, v);
            }
            if (v !== 0) {
                const splits = o ? splitsFor(o, i, v, full) : [];
                flows.push({
                    kind: 'variable',
                    idx: i,
                    amount: v,
                    category: flowCategory,
                    ...(o?.accountId ? { itemAccountId: o.accountId } : {}),
                    ...(splits.length > 0 ? { splits } : {}),
                });
            }
        }
        if (withoutLimitFrom !== null && !g.synthetic) {
            warnings.push({
                code: 'budgetWithoutLimit',
                month: withoutLimitFrom,
                budget: b.name,
                message: `Budget ${b.name} has no budget limit nor monthly auto-budget in ${withoutLimitFrom}: plan 0`,
            });
        }
        const childCats = [...new Set([...g.members, ...g.childActual.keys()])];
        const children = childCats.map((c) => {
            const child = newRow(c, c, n);
            child.actual = g.childActual.get(c) ?? 0;
            return child;
        });
        children.sort((x, y) => y.actual - x.actual || x.label.localeCompare(y.label));
        row.group = { budget: { id: g.synthetic ? '' : b.id, name: b.name, autoType: b.autoType, rollover: rollover === null ? null : round2(rollover) }, children };
        sortValue.set(row.id, row.plan);
        variableRows.push(row);
    }
    for (const [itemId, { month, count }] of splitExcess) {
        warnings.push({
            code: 'splitsExceedCategory',
            itemId,
            month,
            message: `accountSplits of ${itemId} exceed the projected amount of its category from ${month}${count > 1 ? ` (${count} months)` : ''}: splits scaled down and nothing left for the category's own account`,
        });
    }
    const sortOf = (r) => (r.group ? (sortValue.get(r.id) ?? 0) : (meanOf.get(r.id) ?? 0));
    variableRows.sort((a, b) => sortOf(b) - sortOf(a) || a.label.localeCompare(b.label));
    // ── Bills ──
    for (const adj of adjustments) {
        if (!billsById.has(adj.billId)) {
            warnings.push({
                code: 'unknownBill',
                itemId: adj.id,
                message: `Bill adjustment ${adj.id} refers to bill ${adj.billId}, which does not exist`,
            });
        }
    }
    const billMonthly = new Map();
    const billRows = [];
    // Bills that got a row (active and valid): their transactions count in the bills' actual.
    const processedBills = new Set();
    const billActual = new Map();
    for (const tx of curTx) {
        if (tx.type !== 'withdrawal' || !tx.billId)
            continue;
        const list = billActual.get(tx.billId) ?? [];
        list.push(tx);
        billActual.set(tx.billId, list);
    }
    for (const bill of data.bills) {
        if (!bill.active)
            continue;
        if (!isValidDate(bill.startDate)) {
            warnings.push({
                code: 'invalidBill',
                itemId: bill.id,
                message: `Bill ${bill.name} (${bill.id}) has no valid start date: ignored`,
            });
            continue;
        }
        processedBills.add(bill.id);
        const around = billOccurrencesAround(bill, curMonth, horizonEnd);
        // extendsBill adjustments: same cadence and day, ignoring the bill's endDate, only after it.
        const extended = [];
        if (bill.endDate) {
            for (const a of adjustments) {
                if (a.billId !== bill.id || !a.extendsBill || a.until === undefined)
                    continue;
                const from = a.from > curStart ? a.from : curStart;
                const to = a.until < horizonEnd ? a.until : horizonEnd;
                if (from > to)
                    continue;
                for (const d of billOccurrences({ ...bill, endDate: a.until }, from, to)) {
                    if (d > bill.endDate && !extended.includes(d))
                        extended.push(d);
                }
            }
        }
        const paidOcc = new Set();
        for (const paid of bill.paidDatesThisMonth) {
            let best = null;
            let bestDist = Infinity;
            // Extended occurrences (after the bill's endDate) can be paid too.
            for (const d of [...around, ...extended]) {
                const dist = Math.abs(dayDiff(d, paid));
                if (dist < bestDist) {
                    best = d;
                    bestDist = dist;
                }
            }
            if (best !== null)
                paidOcc.add(best);
        }
        // Occurrences of the current month already due but not paid stay in the current month
        // (Firefly's expected date is often a few days before the real charge) and raise overdueBill.
        const projected = around.filter((d) => d >= curStart && d <= horizonEnd && !(monthOf(d) === curMonth && paidOcc.has(d)));
        for (const d of extended)
            if (!projected.includes(d) && !(monthOf(d) === curMonth && paidOcc.has(d)))
                projected.push(d);
        projected.sort();
        // Plan of the current month: every occurrence dated in it, paid or not.
        const planned = around.filter((d) => monthOf(d) === curMonth);
        for (const d of extended)
            if (monthOf(d) === curMonth && !planned.includes(d))
                planned.push(d);
        for (const d of projected) {
            if (d < today) {
                warnings.push({
                    code: 'overdueBill',
                    month: curMonth,
                    itemId: bill.id,
                    message: `Bill ${bill.name} was expected on ${d} and has no linked payment yet: counted in the current month`,
                });
            }
        }
        let baseCache;
        const baseAmount = () => {
            if (!baseCache) {
                const pcMin = pcValue(bill.pcAmountMin, bill.amountMin, bill.currency);
                const pcMax = pcValue(bill.pcAmountMax, bill.amountMax, bill.currency);
                baseCache = {
                    v: pcMin !== null && pcMax !== null
                        ? (pcMin + pcMax) / 2
                        : toPrimary((bill.amountMin + bill.amountMax) / 2, bill.currency),
                };
            }
            return baseCache.v;
        };
        const adjs = adjustments.filter((a) => a.billId === bill.id);
        /** Price of one occurrence (adjustment winner, its schedule, or the bill's base amount). */
        const price = (date) => {
            let winner;
            for (const a of adjs) {
                if (a.from <= date && (a.until === undefined || date <= a.until) && (!winner || a.from >= winner.from))
                    winner = a;
            }
            if (winner) {
                const cur = winner.currency ?? bill.currency;
                // A covering schedule entry replaces both amount and range (the item's range is not inherited).
                const entry = scheduleEntryFor(winner.schedule, monthOf(date));
                const wAmount = entry?.amount ?? winner.amount;
                const wRange = entry ? entry.range : winner.range;
                const v = toPrimary(pickRange(wAmount, wRange, mode), cur);
                if (v === null)
                    return null;
                const f = factorOf(cur) ?? 0;
                return {
                    v,
                    ...(winner.accountId ? { accountId: winner.accountId } : {}),
                    opts: {
                        date,
                        itemId: winner.id,
                        estimated: winner.status === 'estimated' || winner.provisional === true,
                        ...(wRange ? { range: { min: wRange.min * f, max: wRange.max * f } } : {}),
                        ...(entry ? { scheduleFrom: entry.from } : {}),
                    },
                };
            }
            const base = baseAmount();
            return base === null ? null : { v: base, opts: { date } };
        };
        const row = newRow(bill.id, bill.name, n);
        row.currencies.add(bill.currency);
        const monthly = new Array(n).fill(0);
        for (const date of projected) {
            const idx = monthIndex(date);
            if (idx < 0)
                continue;
            const p = price(date);
            if (p === null)
                continue;
            addToRow(row, idx, p.v, p.opts);
            monthly[idx] += p.v;
            flows.push({
                kind: 'bill',
                idx,
                date: date < today ? today : date,
                amount: p.v,
                billId: bill.id,
                billName: bill.name,
                ...(p.accountId ? { itemAccountId: p.accountId } : {}),
            });
        }
        for (const date of planned)
            row.plan += price(date)?.v ?? 0;
        for (const tx of billActual.get(bill.id) ?? []) {
            const v = txPrimary(tx);
            if (v === null)
                continue;
            row.actual += v;
            counted.add(tx);
        }
        billMonthly.set(bill.id, monthly);
        if (row.cells.some(Boolean) || row.plan !== 0 || row.actual !== 0)
            billRows.push(row);
    }
    // ── Payments ──
    const projectedAmount = (p) => {
        const paid = p.status === 'partial' ? (p.paidAmount ?? 0) : 0;
        const main = Math.max(0, pickRange(p.amount, p.range, mode) - paid);
        const min = Math.max(0, (p.range?.min ?? p.amount) - paid);
        const max = Math.max(0, (p.range?.max ?? p.amount) - paid);
        return { main, min, max };
    };
    const paymentRows = new Map();
    const seriesDescriptions = new Map();
    const needs = new Map();
    // Rows that exist only because of plan/actual: sort key and descriptions taken from their items.
    const planSortKey = new Map();
    const planDescriptions = new Map();
    const paymentRowFor = (p) => {
        const key = p.series ? `series:${p.series.id}` : p.id;
        let row = paymentRows.get(key);
        if (!row) {
            row = newRow(key, p.series ? p.series.id : p.description, n);
            paymentRows.set(key, row);
        }
        return row;
    };
    for (const p of payments) {
        checkAccount(p.sourceAccountId, p.id);
        // Plan: items dated this month (any status) plus overdue unpaid ones rolled into it.
        const inPlan = monthOf(p.date) === curMonth || (p.date < curStart && p.status !== 'paid');
        // An overdue partial payment only plans what is still owed (its earlier payments are not this month's).
        const paidBefore = p.date < curStart && p.status === 'partial' ? (p.paidAmount ?? 0) : 0;
        const planV = inPlan ? toPrimary(Math.max(0, pickRange(p.amount, p.range, mode) - paidBefore), p.currency) : null;
        // Actual: only linked withdrawals of this month (no fallback, so nothing is counted twice).
        const actualV = linkedActual(p.paidJournals, 'withdrawal').amount;
        if (planV !== null || actualV !== 0) {
            const row = paymentRowFor(p);
            row.plan += planV ?? 0;
            row.actual += actualV;
            row.currencies.add(p.currency);
            const sk = planSortKey.get(row.id);
            if (!sk || p.date < sk)
                planSortKey.set(row.id, p.date);
            if (p.series) {
                const set = planDescriptions.get(row.id) ?? new Set();
                set.add(p.description);
                planDescriptions.set(row.id, set);
            }
        }
        if (p.status === 'paid')
            continue;
        let idx;
        if (p.date >= today) {
            idx = monthIndex(p.date);
        }
        else {
            idx = 0;
            warnings.push({
                code: 'overdue',
                month: curMonth,
                itemId: p.id,
                message: `Payment "${p.description}" was due on ${p.date} and is not paid: added to ${curMonth}`,
            });
        }
        if (idx < 0)
            continue;
        const amt = projectedAmount(p);
        const f = factorOf(p.currency);
        const v = toPrimary(amt.main, p.currency);
        if (v === null || f === null)
            continue;
        const row = paymentRowFor(p);
        const key = row.id;
        row.sortKey = row.sortKey && row.sortKey < p.date ? row.sortKey : p.date;
        row.currencies.add(p.currency);
        if (p.series) {
            const set = seriesDescriptions.get(key) ?? new Set();
            set.add(p.description);
            seriesDescriptions.set(key, set);
        }
        addToRow(row, idx, v, {
            itemId: p.id,
            date: p.date,
            estimated: p.status === 'estimated',
            ...(p.range ? { range: { min: amt.min * f, max: amt.max * f } } : {}),
        });
        flows.push({ kind: 'payment', idx, date: p.date < today ? today : p.date, amount: v, accountId: p.sourceAccountId });
        if (p.sourceAccountId) {
            const month = months[idx];
            const nk = `${month}|${p.sourceAccountId}`;
            const need = needs.get(nk);
            if (need) {
                need.amount += v;
                if (p.date < need.earliestDate)
                    need.earliestDate = p.date;
            }
            else {
                needs.set(nk, { accountId: p.sourceAccountId, month, amount: v, earliestDate: p.date });
            }
        }
    }
    // Series label from the pending items; rows with nothing pending use the items of their plan/actual.
    for (const [key, descs] of planDescriptions)
        if (!seriesDescriptions.has(key))
            seriesDescriptions.set(key, descs);
    for (const [key, descs] of seriesDescriptions) {
        const row = paymentRows.get(key);
        if (descs.size === 1)
            row.label = [...descs][0];
        else {
            const common = seriesLabel([...descs]);
            if (common)
                row.label = common;
        }
    }
    for (const row of paymentRows.values())
        if (!row.sortKey)
            row.sortKey = planSortKey.get(row.id) ?? '';
    const paymentRowList = [...paymentRows.values()].sort((a, b) => a.sortKey.localeCompare(b.sortKey) || a.label.localeCompare(b.label));
    // ── Card installments ──
    // Principal is already in the card balance (only its payment date moves); the one-off fee is new money.
    const cardInstallments = [];
    // Installments of the current month whose pay date already passed: paid, not projected (primary currency).
    const paidInstallments = [];
    const feeRows = new Map();
    for (const it of items) {
        if (it.kind !== 'cardInstallments')
            continue;
        checkAccount(it.cardAccountId, it.id);
        const card = accountsById.get(it.cardAccountId);
        if (!card)
            continue;
        const f = factorOf(card.currency);
        if (f === null) {
            missing.add(card.currency);
            continue;
        }
        // Pending = its payment date (pay day of the month, clamped) is today or later; without card config, the month is not past.
        const payDay = config.accounts?.cards.find((c) => c.accountId === it.cardAccountId)?.payDay;
        const isPending = (m) => {
            if (payDay === undefined)
                return m >= curMonth;
            const last = Number(lastDayOfMonth(m).slice(8, 10));
            return `${m}-${String(Math.min(payDay, last)).padStart(2, '0')}` >= today;
        };
        for (let k = 0; k < it.count; k++) {
            const m = addMonthsToMonth(it.firstMonth, k);
            if (isPending(m))
                cardInstallments.push({ cardAccountId: it.cardAccountId, month: m, amount: it.amount * f });
            else if (m === curMonth)
                paidInstallments.push({ cardAccountId: it.cardAccountId, amount: it.amount * f });
        }
        if (!isPending(it.firstMonth))
            continue;
        let fee;
        if (it.fee !== undefined)
            fee = it.fee;
        else if (it.feeAlreadyCharged)
            fee = 0;
        else {
            const op = it.operation ?? 'purchase';
            const entry = config.accounts?.cards.find((c) => c.accountId === it.cardAccountId)?.installmentFees?.[op]?.find((e) => e.count === it.count);
            if (entry)
                fee = Math.max(entry.minFee ?? 0, (entry.pct / 100) * it.amount * it.count);
            else {
                fee = 0;
                warnings.push({
                    code: 'missingInstallmentFee',
                    month: it.firstMonth,
                    itemId: it.id,
                    message: `Installments "${it.description}": no explicit fee and no installmentFees entry for ${op} in ${it.count} installments on card ${card.name}: no fee is charged`,
                });
            }
        }
        const idx = monthIndex(`${it.firstMonth}-01`);
        if (!(fee > 0) || idx < 0)
            continue;
        const v = fee * f;
        let row = feeRows.get(it.cardAccountId);
        if (!row) {
            row = newRow(`cardFees:${it.cardAccountId}`, `Comisiones aplazamiento ${card.name}`, n, `${it.firstMonth}-01`);
            feeRows.set(it.cardAccountId, row);
        }
        row.currencies.add(card.currency);
        if (idx === 0)
            row.plan += v;
        addToRow(row, idx, v, { itemId: it.id, date: `${it.firstMonth}-01`, estimated: it.status === 'estimated' });
        flows.push({ kind: 'cardFee', idx, amount: v, cardAccountId: it.cardAccountId });
    }
    paymentRowList.push(...[...feeRows.values()].sort((a, b) => a.sortKey.localeCompare(b.sortKey) || a.label.localeCompare(b.label)));
    const accountNeeds = [...needs.values()]
        .sort((a, b) => a.month.localeCompare(b.month) || a.accountId.localeCompare(b.accountId))
        .map((x) => ({
        accountId: x.accountId,
        accountName: accountsById.get(x.accountId)?.name ?? x.accountId,
        month: x.month,
        amount: round2(x.amount),
        earliestDate: x.earliestDate,
    }));
    // ── Income ──
    const incomeRows = [];
    let incomeOccurrencesCount = 0;
    for (const inc of incomes) {
        checkAccount(inc.destinationAccountId, inc.id);
        const row = newRow(inc.id, inc.description, n);
        row.currencies.add(inc.currency);
        // Plan: occurrences dated this month (any status) plus an overdue unreceived one rolled into it.
        if (inc.repeat) {
            for (const d of incomeOccurrences(inc, curStart, curEnd, { holidays: config.holidays })) {
                const entry = scheduleEntryFor(inc.schedule, monthOf(d));
                row.plan += toPrimary(entry?.amount ?? inc.amount, inc.currency) ?? 0;
            }
        }
        else if (monthOf(inc.date) === curMonth || (inc.date < curStart && inc.status !== 'paid')) {
            row.plan += toPrimary(inc.amount, inc.currency) ?? 0;
        }
        // Actual: only linked deposits of this month (no fallback, so nothing is counted twice).
        row.actual = linkedActual(inc.paidJournals, 'deposit').amount;
        if (inc.status === 'paid') {
            if (row.plan !== 0 || row.actual !== 0)
                incomeRows.push(row);
            continue;
        }
        const dates = [];
        if (!inc.repeat) {
            if (inc.date >= today) {
                dates.push({ date: inc.date, idx: monthIndex(inc.date) });
            }
            else {
                dates.push({ date: inc.date, idx: 0 });
                warnings.push({
                    code: 'overdueIncome',
                    month: curMonth,
                    itemId: inc.id,
                    message: `Income "${inc.description}" was expected on ${inc.date} and is not received: added to ${curMonth}`,
                });
            }
        }
        else {
            const occOptions = { holidays: config.holidays };
            const grace = config.incomeGraceDays ?? DEFAULT_CONFIG.incomeGraceDays;
            // Matching window: ±grace days, at least ±1 even with grace 0 (a deposit booked one day off still matches).
            const win = Math.max(grace, 1);
            // Linked deposits up to today, from the whole history (not only this month).
            const deposits = [];
            for (const j of new Set(inc.paidJournals ?? [])) {
                if (!j)
                    continue;
                for (const tx of txByJournal.get(j) ?? [])
                    if (tx.type === 'deposit' && tx.date <= today)
                        deposits.push(tx.date);
            }
            deposits.sort();
            // Received occurrences: in date order, each takes the nearest unused deposit within ±win
            // (one deposit covers one occurrence; an early deposit also covers a near future occurrence).
            const received = new Set();
            const used = deposits.map(() => false);
            for (const d of incomeOccurrences(inc, addDays(today, -win), addDays(today, win), occOptions)) {
                let best = -1;
                let bestDist = Infinity;
                for (let i = 0; i < deposits.length; i++) {
                    const dist = Math.abs(dayDiff(deposits[i], d));
                    if (!used[i] && dist <= win && dist < bestDist) {
                        best = i;
                        bestDist = dist;
                    }
                }
                if (best >= 0) {
                    used[best] = true;
                    received.add(d);
                }
            }
            // Grace: an overdue occurrence not received yet still counts as pending today for `grace` days.
            if (grace > 0) {
                for (const d of incomeOccurrences(inc, addDays(today, -grace), addDays(today, -1), occOptions)) {
                    if (received.has(d) || d < inc.date)
                        continue;
                    dates.push({ date: d, idx: 0 });
                    // An occurrence of this month is already in the plan; one of an earlier month is rolled into it.
                    if (monthOf(d) < curMonth) {
                        const entry = scheduleEntryFor(inc.schedule, monthOf(d));
                        row.plan += toPrimary(entry?.amount ?? inc.amount, inc.currency) ?? 0;
                    }
                    warnings.push({
                        code: 'expectedIncomeNotReceived',
                        month: curMonth,
                        itemId: inc.id,
                        date: d,
                        message: `Income "${inc.description}" was expected on ${d} and is not received yet: still counted as pending until ${addDays(d, grace)}`,
                    });
                }
            }
            // An occurrence dated today is still pending (same as one-off income and payments: date >= today), unless received.
            for (const d of incomeOccurrences(inc, today, horizonEnd, occOptions)) {
                if (!received.has(d))
                    dates.push({ date: d, idx: monthIndex(d) });
            }
        }
        for (const { date, idx } of dates) {
            if (idx < 0)
                continue;
            const entry = inc.repeat ? scheduleEntryFor(inc.schedule, monthOf(date)) : undefined;
            const v = toPrimary(entry?.amount ?? inc.amount, inc.currency);
            if (v === null)
                continue;
            incomeOccurrencesCount++;
            addToRow(row, idx, v, {
                itemId: inc.id,
                date,
                estimated: inc.status === 'estimated',
                ...(entry ? { scheduleFrom: entry.from } : {}),
            });
            flows.push({ kind: 'income', idx, date: date < today ? today : date, amount: v, accountId: inc.destinationAccountId });
        }
        if (row.cells.some(Boolean) || row.plan !== 0 || row.actual !== 0)
            incomeRows.push(row);
    }
    let incomeReference = null;
    if (incomeOccurrencesCount === 0) {
        if (historyMonthsUsed > 0) {
            let total = 0;
            for (const tx of data.transactions) {
                if (tx.type !== 'deposit' || !historyIdx.has(monthOf(tx.date)))
                    continue;
                if (tx.sourceType && DEBT_ACCOUNT_TYPES.includes(tx.sourceType))
                    continue;
                total += pcValue(tx.pcAmount, tx.amount, tx.currency) ?? toPrimary(tx.amount, tx.currency) ?? 0;
            }
            incomeReference = total / historyMonthsUsed;
        }
        warnings.push({
            code: 'noIncome',
            message: incomeReference === null
                ? 'No income projected in the horizon'
                : `No income projected in the horizon (historical average: ${round2(incomeReference)} ${primary}/month)`,
        });
    }
    // ── Current month: what no row counted ──
    const otherOutflows = newRow('other-outflows', 'Other outflows', n);
    const otherIncome = newRow('other-income', 'Other income', n);
    otherOutflows.breakdown = [];
    otherIncome.breakdown = [];
    const accountName = (id) => (id !== null && data.accounts.find((a) => a.id === id)?.name) || null;
    for (const tx of curTx) {
        if (tx.type === 'withdrawal') {
            // Bills that got a row, variable spending and linked journals are already counted.
            if (counted.has(tx))
                continue;
            const v = txPrimary(tx);
            if (v === null)
                continue;
            otherOutflows.actual += v;
            otherOutflows.breakdown.push({ tx, v, accountId: tx.sourceId, accountName: accountName(tx.sourceId) });
            otherOutflows.currencies.add(tx.currency);
        }
        else if (tx.type === 'deposit') {
            // Same rule as incomeReference: deposits from debt accounts are not income.
            if (tx.sourceType && DEBT_ACCOUNT_TYPES.includes(tx.sourceType))
                continue;
            if (counted.has(tx))
                continue;
            const v = txPrimary(tx);
            if (v === null)
                continue;
            otherIncome.actual += v;
            otherIncome.breakdown.push({ tx, v, accountId: tx.destinationId, accountName: accountName(tx.destinationId) });
            otherIncome.currencies.add(tx.currency);
        }
    }
    if (round2(otherOutflows.actual) !== 0)
        paymentRowList.push(otherOutflows);
    if (round2(otherIncome.actual) !== 0)
        incomeRows.push(otherIncome);
    // ── Totals and balance ──
    const income = section(incomeRows, n);
    const variable = section(variableRows, n);
    const bills = section(billRows, n);
    const paymentsSec = section(paymentRowList, n);
    const outflow = months.map((_, i) => variable.raw[i] + bills.raw[i] + paymentsSec.raw[i]);
    const net = months.map((_, i) => income.raw[i] - outflow[i]);
    const planOutflow = variable.rawPlan + bills.rawPlan + paymentsSec.rawPlan;
    const actualOutflow = variable.rawActual + bills.rawActual + paymentsSec.rawActual;
    const currentMonth = {
        month: curMonth,
        plan: { income: round2(income.rawPlan), outflow: round2(planOutflow), net: round2(income.rawPlan - planOutflow) },
        actual: { income: round2(income.rawActual), outflow: round2(actualOutflow), net: round2(income.rawActual - actualOutflow) },
    };
    const excludedAccounts = new Set(config.excludedAccountIds);
    const accountPrimary = (a) => pcValue(a.pcCurrentBalance, a.currentBalance, a.currency) ?? toPrimary(a.currentBalance, a.currency) ?? 0;
    let startingBalance = 0;
    for (const a of data.accounts) {
        if (a.type !== 'asset' || !a.active || excludedAccounts.has(a.id))
            continue;
        startingBalance += accountPrimary(a);
    }
    const balance = [];
    let running = startingBalance;
    for (const x of net)
        balance.push((running += x));
    // ── Balance by account ──
    const byAccount = computeAccountBalances({
        today,
        months,
        primary,
        accounts: data.accounts,
        transactions: data.transactions,
        currentMonthTransfers: data.currentMonthTransfers ?? [],
        config,
        flows,
        installments: cardInstallments,
        paidInstallments,
        net,
        balance,
        accountPrimary,
        txPrimary,
        factorOf,
        isHistoryVariable,
    });
    warnings.push(...byAccount.warnings);
    // ── Debts ──
    const debts = [];
    // Payments that pay down a liability (liabilityId), per month.
    const liabilityPayments = new Map();
    for (const p of payments) {
        if (!p.liabilityId || p.status === 'paid')
            continue;
        const v = toPrimary(projectedAmount(p).main, p.currency);
        if (v === null)
            continue;
        const idx = p.date >= today ? monthIndex(p.date) : 0;
        const entry = liabilityPayments.get(p.liabilityId) ?? { monthly: new Array(n).fill(0), lastDate: p.date };
        if (idx >= 0 && idx < n)
            entry.monthly[idx] += v;
        if (p.date > entry.lastDate)
            entry.lastDate = p.date;
        liabilityPayments.set(p.liabilityId, entry);
    }
    const liabilityIds = [...new Set([...config.debtLinks.map((l) => l.liabilityId), ...liabilityPayments.keys()])];
    for (const liabilityId of liabilityIds) {
        const liability = accountsById.get(liabilityId);
        if (!liability) {
            checkAccount(liabilityId);
            continue;
        }
        const links = config.debtLinks.filter((l) => l.liabilityId === liabilityId);
        const monthly = new Array(n).fill(0);
        let projectedEndDate;
        for (const link of links) {
            const bill = billsById.get(link.billId);
            if (!bill) {
                warnings.push({
                    code: 'unknownBill',
                    message: `Debt link for liability ${liability.name} refers to bill ${link.billId}, which does not exist`,
                });
                continue;
            }
            const bm = billMonthly.get(bill.id) ?? [];
            for (let i = 0; i < n; i++)
                monthly[i] += bm[i] ?? 0;
            if (bill.endDate && (!projectedEndDate || bill.endDate > projectedEndDate))
                projectedEndDate = bill.endDate;
            // extendsBill only extends a bill that has an endDate (otherwise it adds nothing).
            for (const a of bill.endDate ? adjustments : []) {
                if (a.billId !== bill.id || !a.extendsBill || a.until === undefined)
                    continue;
                if (!projectedEndDate || a.until > projectedEndDate)
                    projectedEndDate = a.until;
            }
        }
        const extra = liabilityPayments.get(liabilityId);
        if (extra) {
            for (let i = 0; i < n; i++)
                monthly[i] += extra.monthly[i];
            if (!projectedEndDate || extra.lastDate > projectedEndDate)
                projectedEndDate = extra.lastDate;
        }
        // A liability only listed in debtLinks whose bills are all unknown has nothing to show.
        if (!extra && links.every((l) => !billsById.has(l.billId)))
            continue;
        const start = pcValue(liability.pcCurrentBalance, liability.currentBalance, liability.currency) ??
            toPrimary(liability.currentBalance, liability.currency);
        if (start === null)
            continue;
        let rem = Math.abs(start);
        const remaining = [];
        let payoffMonth = null;
        for (let i = 0; i < n; i++) {
            rem = Math.max(0, rem - monthly[i]);
            remaining.push(round2(rem));
            if (payoffMonth === null && rem <= PAYOFF_EPSILON)
                payoffMonth = months[i];
        }
        debts.push({
            id: `liability:${liability.id}`,
            label: liability.name,
            kind: 'liability',
            startRemaining: round2(Math.abs(start)),
            remaining,
            payoffMonth,
            ...(projectedEndDate ? { projectedEndDate } : {}),
        });
    }
    const groups = new Map();
    for (const p of payments) {
        if (!p.debtGroup || p.liabilityId || p.status === 'paid')
            continue;
        const v = toPrimary(projectedAmount(p).main, p.currency);
        if (v === null)
            continue;
        const list = groups.get(p.debtGroup) ?? [];
        list.push({ date: p.date, amount: v });
        groups.set(p.debtGroup, list);
    }
    for (const name of [...groups.keys()].sort((a, b) => a.localeCompare(b))) {
        const list = groups.get(name);
        const lastDate = list.reduce((m, e) => (e.date > m ? e.date : m), list[0].date);
        const lastMonth = monthOf(lastDate);
        debts.push({
            id: `group:${name}`,
            label: name,
            kind: 'installments',
            startRemaining: round2(sum(list.map((e) => e.amount))),
            remaining: months.map((m) => {
                const close = lastDayOfMonth(m);
                return round2(sum(list.filter((e) => e.date > close).map((e) => e.amount)));
            }),
            payoffMonth: lastMonth < curMonth ? curMonth : lastMonth,
        });
    }
    // Pending card installments: one debt per card; an installment counts as paid in its payment month.
    const planCards = [...new Set([...cardInstallments, ...paidInstallments].map((x) => x.cardAccountId))].sort();
    for (const cardId of planCards) {
        const list = cardInstallments.filter((x) => x.cardAccountId === cardId);
        // Same meaning as `group:` rows: month of the last installment (never before the current month), even beyond the horizon.
        const lastMonth = list.reduce((m, x) => (x.month > m ? x.month : m), curMonth);
        const paidThisMonth = round2(sum(paidInstallments.filter((x) => x.cardAccountId === cardId).map((x) => x.amount)));
        const payoffMonth = lastMonth < curMonth ? curMonth : lastMonth;
        const remaining = months.map((m) => round2(sum(list.filter((x) => x.month > m).map((x) => x.amount))));
        debts.push({
            id: `cardInstallments:${cardId}`,
            label: `${accountsById.get(cardId).name} (cuotas)`,
            kind: 'installments',
            startRemaining: round2(sum(list.map((x) => x.amount))),
            remaining,
            payoffMonth,
            ...(paidThisMonth > 0 ? { paidThisMonth } : {}),
        });
    }
    // ── possiblyPaid ──
    const usedJournals = new Set();
    for (const i of items)
        if ('paidJournals' in i && i.paidJournals)
            for (const j of i.paidJournals)
                if (j)
                    usedJournals.add(j);
    const windowEnd = addDays(today, POSSIBLY_PAID_DAYS);
    for (const p of payments) {
        if (p.status === 'paid' || p.date > windowEnd)
            continue;
        const target = p.status === 'partial' ? p.amount - (p.paidAmount ?? 0) : p.amount;
        const targetPrimary = factorOf(p.currency) === null ? null : target * factorOf(p.currency);
        let best = null;
        for (const tx of data.transactions) {
            if (tx.type !== 'withdrawal' || !tx.journalId || usedJournals.has(tx.journalId))
                continue;
            if (p.category && tx.category !== p.category)
                continue;
            if (p.sourceAccountId && tx.sourceId !== p.sourceAccountId)
                continue;
            const days = Math.abs(dayDiff(p.date, tx.date));
            if (days > POSSIBLY_PAID_DAYS)
                continue;
            let diff;
            if (tx.currency === p.currency) {
                diff = Math.abs(tx.amount - target) / target;
            }
            else {
                const f = factorOf(tx.currency);
                const txPrimary = pcValue(tx.pcAmount, tx.amount, tx.currency) ?? (f === null ? null : tx.amount * f);
                if (txPrimary === null || targetPrimary === null || targetPrimary === 0)
                    continue;
                diff = Math.abs(txPrimary - targetPrimary) / targetPrimary;
            }
            if (diff > POSSIBLY_PAID_TOLERANCE + 1e-9)
                continue;
            if (!best || days < best.days || (days === best.days && diff < best.diff)) {
                best = { journalId: tx.journalId, date: tx.date, days, diff };
            }
        }
        if (best) {
            const idx = p.date >= today ? monthIndex(p.date) : 0;
            warnings.push({
                code: 'possiblyPaid',
                ...(idx >= 0 ? { month: months[idx] } : {}),
                itemId: p.id,
                journalId: best.journalId,
                message: `Payment "${p.description}" (${p.date}) may already be paid by transaction ${best.journalId} on ${best.date}`,
            });
        }
    }
    // ── staleRate ──
    for (const code of [...usedRates].sort()) {
        const r = rates[code];
        if (r?.source === 'firefly' && r.date && dayDiff(r.date, today) > STALE_RATE_DAYS) {
            warnings.push({
                code: 'staleRate',
                currency: code,
                message: `Exchange rate for ${code} → ${primary} is from ${r.date}, more than ${STALE_RATE_DAYS} days old`,
            });
        }
    }
    // ── missingRate ──
    for (const code of [...missing].sort()) {
        warnings.push({
            code: 'missingRate',
            currency: code,
            message: `No exchange rate for ${code} → ${primary}: amounts in ${code} are ignored`,
        });
    }
    return {
        months,
        income,
        variable,
        bills,
        payments: paymentsSec,
        currentMonth,
        outflow,
        net,
        balance,
        startingBalance,
        debts,
        accountNeeds,
        incomeReference,
        categoryStats: rawStats.map((s) => ({ ...s, mean: round2(s.mean), median: round2(s.median) })),
        accountBalances: byAccount.accountBalances,
        minBeforeIncome: byAccount.minBeforeIncome,
        cashBeforeIncome: byAccount.cashBeforeIncome,
        warnings,
        historyMonthsUsed,
        historyRange,
        rates,
    };
}
/** First month whose (rounded) closing balance is negative. */
function firstNegative(months, balance) {
    for (let i = 0; i < balance.length; i++) {
        const b = round2(balance[i]);
        if (b < 0)
            return { month: months[i], amount: b };
    }
    return null;
}
/**
 * Computes the monthly cash-flow projection. Pure and deterministic: all
 * amounts are in the primary currency, rounded to 2 decimals only at the end.
 */
/** First month from which every value is >= 0 (null when the last one is negative). */
function positiveFrom(months, values) {
    let from = months.length;
    while (from > 0 && (values[from - 1] ?? 0) >= 0)
        from--;
    return from === months.length ? null : (months[from] ?? null);
}
/** Key dates derived from the other fields of a projection result. */
export function computeMilestones(result) {
    const { months, net, debts } = result;
    const lastMonth = months[months.length - 1] ?? '';
    const debtMilestones = debts.map((d) => ({
        id: d.id,
        label: d.label,
        payoffMonth: d.payoffMonth,
        beyondHorizon: d.payoffMonth === null || d.payoffMonth > lastMonth,
        ...(d.projectedEndDate !== undefined ? { projectedEndDate: d.projectedEndDate } : {}),
    }));
    const cash = result.cashBeforeIncome.value;
    let worst = 0;
    cash.forEach((v, i) => {
        if (v < cash[worst])
            worst = i;
    });
    let savings = null;
    if (!debtMilestones.some((d) => d.beyondHorizon)) {
        const latest = debtMilestones.reduce((m, d) => (m === null || d.payoffMonth > m ? d.payoffMonth : m), null);
        const start = latest === null ? 1 : months.findIndex((m) => m > latest);
        if (start >= 0 && start < months.length) {
            const vals = net.slice(start);
            savings = { monthlyAverage: round2(vals.reduce((a, b) => a + b, 0) / vals.length), months: vals.length, fromMonth: months[start] };
        }
    }
    return {
        debts: debtMilestones,
        cashPositiveFrom: positiveFrom(months, cash),
        totalPositiveFrom: positiveFrom(months, result.minBeforeIncome.value),
        worstCash: { value: cash[worst] ?? 0, month: months[worst] ?? '' },
        savings,
    };
}
export function computeProjection(input) {
    const { today, data, config } = input;
    parseDate(today);
    const horizonMonths = input.horizonMonths ?? config.horizonMonths;
    if (!Number.isInteger(horizonMonths) || horizonMonths < 0) {
        throw new Error(`Invalid horizonMonths: ${horizonMonths}`);
    }
    const mode = input.rangeMode ?? config.rangeMode;
    const scenario = input.scenarioItems !== undefined && input.scenarioItems.length > 0;
    const items = mergeScenario(input.items, input.scenarioItems);
    const core = runCore(today, data, config, items, horizonMonths, mode);
    const warnings = [...core.warnings];
    const neg = firstNegative(core.months, core.balance);
    if (neg) {
        warnings.push({
            code: 'negativeBalance',
            month: neg.month,
            amount: neg.amount,
            message: `Balance goes negative at the end of ${neg.month} (${neg.amount} ${data.currency.code})`,
        });
    }
    if (mode !== 'max') {
        const atMax = runCore(today, data, config, items, horizonMonths, 'max');
        const negMax = firstNegative(atMax.months, atMax.balance);
        if (negMax) {
            warnings.push({
                code: 'negativeBalanceAtMax',
                month: negMax.month,
                amount: negMax.amount,
                message: `With every range at its maximum, balance goes negative at the end of ${negMax.month} (${negMax.amount} ${data.currency.code})`,
            });
        }
    }
    const fx = Object.fromEntries(Object.entries(data.ratesUsed).map(([c, r]) => [c, r.factor]));
    Object.assign(fx, config.fxOverrides ?? {});
    const ann = activeAnnotations(input.annotations ?? [], items, today, (c) => (c === data.currency.code ? 1 : (fx[c] ?? null)));
    warnings.push(...ann.warnings);
    const result = {
        months: core.months,
        currency: { ...data.currency },
        income: core.income.section,
        variable: core.variable.section,
        bills: core.bills.section,
        payments: core.payments.section,
        outflow: core.outflow.map(round2),
        net: core.net.map(round2),
        balance: core.balance.map(round2),
        startingBalance: round2(core.startingBalance),
        debts: core.debts,
        accountNeeds: core.accountNeeds,
        incomeReference: core.incomeReference === null ? null : round2(core.incomeReference),
        categoryStats: core.categoryStats,
        currentMonth: core.currentMonth,
        accountBalances: core.accountBalances,
        minBeforeIncome: core.minBeforeIncome,
        cashBeforeIncome: core.cashBeforeIncome,
        warnings,
        meta: {
            today,
            horizonMonths,
            historyMonths: config.historyMonths,
            historyMonthsUsed: core.historyMonthsUsed,
            historyRange: core.historyRange,
            rangeMode: mode,
            ratesUsed: core.rates,
            scenario,
        },
    };
    return { ...result, milestones: computeMilestones(result), notes: ann.notes, reminders: ann.reminders };
}
/**
 * Readable label for a series whose items have different descriptions
 * ("M100 Renta 2025 - cuota 4/12", "… cuota 5/12" → "M100 Renta 2025").
 * Returns null when the common part is too short to be useful.
 */
export function seriesLabel(descriptions) {
    if (descriptions.length === 0)
        return null;
    let prefix = descriptions[0];
    for (const d of descriptions.slice(1)) {
        let i = 0;
        while (i < prefix.length && i < d.length && prefix[i] === d[i])
            i++;
        prefix = prefix.slice(0, i);
    }
    // If the prefix stops in the middle of a word or number, drop that partial token.
    const alnum = /[\p{L}\p{N}]/u;
    const cutMidToken = descriptions.some((d) => d.length > prefix.length && alnum.test(d[prefix.length]));
    if (cutMidToken && prefix.length > 0 && alnum.test(prefix[prefix.length - 1])) {
        prefix = prefix.replace(/[\p{L}\p{N}]+$/u, '');
    }
    const trailing = /[\s\-–—:·,/()#]+$/;
    let label = prefix.replace(trailing, '');
    label = label.replace(/\b(cuotas?|plazos?|pagos?(\s+parcial)?|installments?|instalments?)$/i, '').replace(trailing, '');
    return label.length >= 3 ? label : null;
}
