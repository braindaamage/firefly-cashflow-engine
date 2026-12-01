import { addMonthsToMonth, firstDayOfMonth, formatDate, lastDayOfMonth, monthOf, parseDate, toDateOnly } from './dates.js';
import { CONFIG_PREFERENCE, CashflowConfigSchema, ITEMS_PREFERENCE, ItemsDocSchema, MAX_ITEMS_BYTES, PAGE_LIMIT, emptyItemsDoc, parseConfig, } from './schemas.js';
import { resolveScenarioItems } from './scenarios.js';
export class FireflyApiError extends Error {
    status;
    path;
    constructor(message, status, path) {
        super(message);
        this.status = status;
        this.path = path;
        this.name = 'FireflyApiError';
    }
}
export function createFireflyClient(options) {
    const base = options.baseUrl.replace(/\/+$/, '');
    const doFetch = options.fetch ?? globalThis.fetch;
    if (!doFetch)
        throw new Error('No fetch implementation available: pass one in options.fetch');
    async function request(method, path, body) {
        const headers = {
            Authorization: `Bearer ${options.token}`,
            Accept: 'application/vnd.api+json',
        };
        if (body !== undefined)
            headers['Content-Type'] = 'application/json';
        const res = await doFetch(`${base}/api/v1${path}`, {
            method,
            headers,
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        if (!res.ok) {
            let detail = '';
            try {
                detail = (await res.text()).slice(0, 300);
            }
            catch {
                // ignore
            }
            throw new FireflyApiError(`Firefly API ${method} ${path} failed: ${res.status} ${res.statusText}${detail ? ` — ${detail}` : ''}`, res.status, path);
        }
        if (res.status === 204)
            return undefined;
        return (await res.json());
    }
    return {
        get: (path) => request('GET', path),
        put: (path, body) => request('PUT', path, body),
        post: (path, body) => request('POST', path, body),
        async getAll(path) {
            const sep = path.includes('?') ? '&' : '?';
            const out = [];
            for (let page = 1;; page++) {
                const res = await request('GET', `${path}${sep}limit=${PAGE_LIMIT}&page=${page}`);
                out.push(...(res.data ?? []));
                const totalPages = res.meta?.pagination?.total_pages ?? 1;
                if (page >= totalPages || (res.data ?? []).length === 0)
                    break;
            }
            return out;
        },
    };
}
export async function getPreference(client, name) {
    try {
        const res = await client.get(`/preferences/${encodeURIComponent(name)}`);
        return res?.data?.attributes?.data ?? null;
    }
    catch (err) {
        if (err instanceof FireflyApiError && err.status === 404)
            return null;
        throw err;
    }
}
export async function putPreference(client, name, data) {
    try {
        await client.put(`/preferences/${encodeURIComponent(name)}`, { data });
    }
    catch (err) {
        if (err instanceof FireflyApiError && err.status === 404) {
            await client.post('/preferences', { name, data });
            return;
        }
        throw err;
    }
}
export class InvalidDocumentError extends Error {
    constructor(message) {
        super(message);
        this.name = 'InvalidDocumentError';
    }
}
export class RevConflictError extends Error {
    expectedRev;
    currentRev;
    constructor(expectedRev, currentRev) {
        super(`Revision conflict: expected rev ${expectedRev} but the stored document is at rev ${currentRev}`);
        this.expectedRev = expectedRev;
        this.currentRev = currentRev;
        this.name = 'RevConflictError';
    }
}
export class DocumentTooLargeError extends Error {
    bytes;
    limit;
    constructor(bytes, limit = MAX_ITEMS_BYTES) {
        super(`Projection items document is ${bytes} bytes; the limit is ${limit} bytes. Archive or delete old items.`);
        this.bytes = bytes;
        this.limit = limit;
        this.name = 'DocumentTooLargeError';
    }
}
function parseItemsDoc(raw) {
    const res = ItemsDocSchema.safeParse(raw);
    if (!res.success) {
        const detail = res.error.issues
            .slice(0, 10)
            .map((i) => `${i.path.join('.') || '(doc)'}: ${i.message}`)
            .join('; ');
        throw new InvalidDocumentError(`Invalid ${ITEMS_PREFERENCE} document: ${detail}`);
    }
    return res.data;
}
/** Reads the items document; returns an empty document (rev 0) when the preference does not exist. */
export async function readItems(client) {
    const raw = await getPreference(client, ITEMS_PREFERENCE);
    if (raw === null)
        return emptyItemsDoc();
    return parseItemsDoc(raw);
}
/** UTF-8 size of the serialized document. */
export function serializedSize(doc) {
    const s = JSON.stringify(doc);
    let bytes = 0;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x80)
            bytes += 1;
        else if (c < 0x800)
            bytes += 2;
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
            bytes += 4;
            i++;
        }
        else
            bytes += 3;
    }
    return bytes;
}
/**
 * Saves the items document with optimistic concurrency: throws
 * `RevConflictError` if the stored rev is not `expectedRev`, validates, checks
 * the size limit and saves with `rev = expectedRev + 1`.
 */
export async function writeItems(client, doc, expectedRev, options = {}) {
    const current = await readItems(client);
    if (current.rev !== expectedRev)
        throw new RevConflictError(expectedRev, current.rev);
    const next = parseItemsDoc({
        ...doc,
        version: 1,
        rev: expectedRev + 1,
        updatedAt: options.now ?? new Date().toISOString(),
    });
    const bytes = serializedSize(next);
    if (bytes > MAX_ITEMS_BYTES)
        throw new DocumentTooLargeError(bytes);
    await putPreference(client, ITEMS_PREFERENCE, next);
    return next;
}
/** Reads the configuration tolerantly (defaults for missing fields or a missing preference). */
export async function readConfig(client) {
    return parseConfig(await getPreference(client, CONFIG_PREFERENCE));
}
/** Validates (strictly) and saves the configuration. */
export async function writeConfig(client, config) {
    const res = CashflowConfigSchema.safeParse({ ...config, version: 1 });
    if (!res.success) {
        const detail = res.error.issues.map((i) => `${i.path.join('.') || '(config)'}: ${i.message}`).join('; ');
        throw new InvalidDocumentError(`Invalid ${CONFIG_PREFERENCE}: ${detail}`);
    }
    await putPreference(client, CONFIG_PREFERENCE, res.data);
    return res.data;
}
function num(v) {
    if (v === null || v === undefined || v === '')
        return null;
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) ? n : null;
}
/** Firefly `pc_*` value: a 0 next to a non-zero original amount means "not converted", so it is null. */
function pcNum(pc, original) {
    const v = num(pc);
    if (v === null)
        return null;
    return v === 0 && original !== 0 ? null : v;
}
function str(v) {
    return v === null || v === undefined || v === '' ? null : String(v);
}
export function mapAccount(raw, type, primary) {
    const a = raw.attributes;
    return {
        id: String(raw.id),
        name: a.name,
        type,
        role: a.account_role ?? null,
        active: a.active ?? true,
        currentBalance: num(a.current_balance) ?? 0,
        currency: a.currency_code ?? primary,
        pcCurrentBalance: pcNum(a.pc_current_balance, num(a.current_balance) ?? 0),
        liabilityType: a.liability_type ?? null,
    };
}
export function mapBill(raw, primary) {
    const a = raw.attributes;
    return {
        id: String(raw.id),
        name: a.name,
        active: a.active ?? true,
        currency: a.currency_code ?? primary,
        amountMin: num(a.amount_min) ?? 0,
        amountMax: num(a.amount_max) ?? 0,
        pcAmountMin: pcNum(a.pc_amount_min, num(a.amount_min) ?? 0),
        pcAmountMax: pcNum(a.pc_amount_max, num(a.amount_max) ?? 0),
        startDate: toDateOnly(a.date ?? ''),
        repeatFreq: a.repeat_freq ?? 'monthly',
        skip: num(a.skip) ?? 0,
        endDate: a.end_date ? toDateOnly(a.end_date) : null,
        extensionDate: a.extension_date ? toDateOnly(a.extension_date) : null,
        paidDatesThisMonth: (a.paid_dates ?? []).filter((p) => p.date).map((p) => toDateOnly(p.date)),
    };
}
/** Flattens the splits of transaction groups into history transactions. */
export function flattenTransactions(groups, primary) {
    const out = [];
    for (const g of groups) {
        for (const s of g.attributes.transactions ?? []) {
            if (s.type !== 'withdrawal' && s.type !== 'deposit')
                continue;
            out.push({
                journalId: str(s.transaction_journal_id) ?? '',
                groupId: String(g.id),
                type: s.type,
                date: toDateOnly(s.date),
                amount: Math.abs(num(s.amount) ?? 0),
                currency: s.currency_code ?? primary,
                pcAmount: pcNum(s.pc_amount, num(s.amount) ?? 0) === null ? null : Math.abs(pcNum(s.pc_amount, num(s.amount) ?? 0)),
                category: s.category_name ?? null,
                billId: str(s.bill_id),
                sourceId: str(s.source_id),
                sourceType: s.source_type ?? null,
                destinationId: str(s.destination_id),
                destinationType: s.destination_type ?? null,
                description: s.description ?? '',
                // Only when the split has a budget, so transactions without one keep the shape of 0.18.0.
                ...(str(s.budget_id) !== null ? { budgetId: str(s.budget_id), budgetName: s.budget_name ?? null } : {}),
            });
        }
    }
    return out;
}
const AUTO_TYPES = ['reset', 'rollover', 'adjusted'];
export function mapBudget(raw, limits, primary) {
    const a = raw.attributes;
    const type = a.auto_budget_type ?? null;
    return {
        id: String(raw.id),
        name: a.name,
        active: a.active ?? true,
        autoType: type !== null && AUTO_TYPES.includes(type) ? type : null,
        autoAmount: num(a.auto_budget_amount),
        autoPeriod: a.auto_budget_period ?? null,
        currency: a.currency_code ?? primary,
        limits: limits.map((l) => ({
            start: toDateOnly(l.attributes.start),
            end: toDateOnly(l.attributes.end),
            amount: num(l.attributes.amount) ?? 0,
            currency: l.attributes.currency_code ?? a.currency_code ?? primary,
        })),
    };
}
/** Rules with an active `set_budget` action and active, non-prohibited `category_is` triggers (others are dropped). */
export function mapBudgetRules(raws) {
    const out = [];
    for (const r of raws) {
        const a = r.attributes;
        const action = (a.actions ?? []).find((x) => x.type === 'set_budget' && x.active !== false && x.value);
        if (!action)
            continue;
        const categories = (a.triggers ?? [])
            .filter((t) => t.type === 'category_is' && t.active !== false && t.prohibited !== true && t.value)
            .map((t) => t.value);
        if (categories.length === 0)
            continue;
        out.push({ id: String(r.id), active: a.active ?? true, budgetName: action.value, categories });
    }
    return out;
}
/**
 * Active budgets with their limits from the start of the current month to `end`, and the budget rules.
 * Any failure gives `{ unavailable: true }` (the projection goes on without budget groups).
 */
async function loadBudgets(client, primary, start, end) {
    try {
        const [budgets, rules] = await Promise.all([client.getAll('/budgets'), client.getAll('/rules')]);
        const active = budgets.filter((b) => b.attributes.active !== false);
        const limits = await Promise.all(active.map((b) => client.getAll(`/budgets/${encodeURIComponent(String(b.id))}/limits?start=${start}&end=${end}`)));
        return { budgets: active.map((b, i) => mapBudget(b, limits[i], primary)), rules: mapBudgetRules(rules), unavailable: false };
    }
    catch {
        return { budgets: [], rules: [], unavailable: true };
    }
}
/** Flattens the splits of transaction groups into transfers (other split types are ignored). */
export function flattenTransfers(groups, primary) {
    const out = [];
    for (const g of groups) {
        for (const s of g.attributes.transactions ?? []) {
            if (s.type !== 'transfer')
                continue;
            const amount = Math.abs(num(s.amount) ?? 0);
            const pc = pcNum(s.pc_amount, num(s.amount) ?? 0);
            out.push({
                journalId: str(s.transaction_journal_id) ?? '',
                groupId: String(g.id),
                date: toDateOnly(s.date),
                amount,
                currency: s.currency_code ?? primary,
                pcAmount: pc === null ? null : Math.abs(pc),
                sourceId: str(s.source_id),
                destinationId: str(s.destination_id),
                description: s.description ?? '',
            });
        }
    }
    return out;
}
function localToday() {
    const d = new Date();
    return formatDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}
async function fetchLatestRate(client, primary, code) {
    let rows;
    try {
        rows = await client.getAll(`/exchange-rates/${encodeURIComponent(primary)}/${encodeURIComponent(code)}`);
    }
    catch (err) {
        if (err instanceof FireflyApiError && err.status === 404)
            return null;
        throw err;
    }
    const valid = rows.filter((r) => {
        const rate = num(r.attributes.rate);
        return rate !== null && rate > 0;
    });
    if (valid.length === 0)
        return null;
    const latest = valid.reduce((a, b) => (b.attributes.date > a.attributes.date ? b : a));
    return { factor: 1 / num(latest.attributes.rate), date: toDateOnly(latest.attributes.date) };
}
async function loadItemsDoc(client, scenario) {
    if (scenario === undefined || scenario === 'base')
        return readItems(client);
    const r = await resolveScenarioItems(client, scenario);
    return { version: 1, rev: r.rev, updatedAt: r.updatedAt, items: r.items };
}
/** Loads everything `computeProjection` needs from the Firefly III API. */
export async function loadProjectionData(options) {
    const client = createFireflyClient(options);
    const today = options.today ?? localToday();
    parseDate(today);
    const curMonth = monthOf(today);
    const [config, itemsDoc, currencies, assets, liabilities, bills] = await Promise.all([
        options.config ? Promise.resolve(options.config) : readConfig(client),
        loadItemsDoc(client, options.scenario),
        client.getAll('/currencies'),
        client.getAll('/accounts?type=asset'),
        client.getAll('/accounts?type=liabilities'),
        client.getAll(`/bills?start=${firstDayOfMonth(curMonth)}&end=${lastDayOfMonth(curMonth)}`),
    ]);
    const primaryRaw = currencies.find((c) => c.attributes.primary === true);
    if (!primaryRaw)
        throw new Error('Firefly has no primary currency (attributes.primary)');
    const currency = {
        code: primaryRaw.attributes.code,
        decimalPlaces: primaryRaw.attributes.decimal_places ?? 2,
    };
    const primary = currency.code;
    const historyFrom = firstDayOfMonth(addMonthsToMonth(curMonth, -config.historyMonths));
    const horizonEnd = lastDayOfMonth(addMonthsToMonth(curMonth, config.horizonMonths));
    const [withdrawals, deposits, transferGroups, budgetData] = await Promise.all([
        client.getAll(`/transactions?type=withdrawal&start=${historyFrom}&end=${today}`),
        client.getAll(`/transactions?type=deposit&start=${historyFrom}&end=${today}`),
        client.getAll(`/transactions?type=transfer&start=${firstDayOfMonth(curMonth)}&end=${today}`),
        loadBudgets(client, primary, firstDayOfMonth(curMonth), horizonEnd),
    ]);
    const accounts = [
        ...assets.map((a) => mapAccount(a, 'asset', primary)),
        ...liabilities.map((a) => mapAccount(a, 'liabilities', primary)),
    ];
    const billInputs = bills.map((b) => mapBill(b, primary));
    const transactions = [...flattenTransactions(withdrawals, primary), ...flattenTransactions(deposits, primary)];
    const currentMonthTransfers = flattenTransfers(transferGroups, primary);
    // Currencies that need a factor.
    const needed = new Set();
    for (const a of accounts)
        needed.add(a.currency);
    for (const b of billInputs)
        needed.add(b.currency);
    for (const i of [...itemsDoc.items, ...(options.extraItems ?? [])])
        if ('currency' in i && i.currency)
            needed.add(i.currency);
    for (const t of transactions)
        if (t.pcAmount === null)
            needed.add(t.currency);
    for (const t of currentMonthTransfers)
        if (t.pcAmount === null)
            needed.add(t.currency);
    for (const b of budgetData.budgets) {
        if (b.autoAmount !== null)
            needed.add(b.currency);
        for (const l of b.limits)
            needed.add(l.currency);
    }
    needed.delete(primary);
    const ratesUsed = {};
    for (const [code, factor] of Object.entries(config.fxOverrides)) {
        if (code !== primary)
            ratesUsed[code] = { factor, date: null, source: 'override' };
    }
    const toFetch = [...needed].filter((c) => !ratesUsed[c]).sort();
    const fetched = await Promise.all(toFetch.map((code) => fetchLatestRate(client, primary, code)));
    const missingRates = [];
    toFetch.forEach((code, i) => {
        const r = fetched[i];
        if (r)
            ratesUsed[code] = { factor: r.factor, date: r.date, source: 'firefly' };
        else
            missingRates.push(code);
    });
    return {
        today,
        currency,
        accounts,
        bills: billInputs,
        transactions,
        currentMonthTransfers,
        ratesUsed,
        missingRates,
        itemsDoc,
        config,
        historyRange: { from: historyFrom, to: today },
        budgets: budgetData.budgets,
        budgetRules: budgetData.rules,
        ...(budgetData.unavailable ? { budgetsUnavailable: true } : {}),
    };
}
