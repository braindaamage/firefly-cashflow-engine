# firefly-cashflow-engine

Shared engine for a **monthly cash-flow projection** on top of [Firefly III](https://www.firefly-iii.org/). It loads accounts, bills, history and exchange rates from the Firefly API, combines them with user-entered projection items (planned payments, income, category overrides, bill adjustments) stored as Firefly preferences, and computes a deterministic month-by-month projection (income, variable spending, bills, payments, balance, debts and warnings).

It is consumed by `firefly-iii-mcp` (`projection_*` tools) and `firefly-iii-cost-explorer` (projection card). The full specification (in Spanish) is in [`docs/SPEC.md`](docs/SPEC.md).

- TypeScript, ESM, works in Node ≥ 22 and browsers (no Node APIs; `fetch` is injected).
- Single runtime dependency: `zod` 3.
- Dates are plain strings (`YYYY-MM-DD`, months `YYYY-MM`).

## Installation

`dist/` is committed, so install from the tag tarball (no git or build step needed):

```json
"dependencies": {
  "firefly-cashflow-engine": "https://codeload.github.com/braindaamage/firefly-cashflow-engine/tar.gz/refs/tags/v0.1.0"
}
```

## Usage

```ts
import { loadProjectionData, computeProjection } from 'firefly-cashflow-engine'

const data = await loadProjectionData({ baseUrl, token, fetch, today: '2026-11-29' })
const result = computeProjection({
  today: data.today,
  data,
  config: data.config,
  items: data.itemsDoc.items,
  // scenarioItems, horizonMonths, rangeMode are optional
})
```

Editing items with optimistic concurrency:

```ts
import { createFireflyClient, readItems, applyItemsOperation, writeItems } from 'firefly-cashflow-engine'

const client = createFireflyClient({ baseUrl, token, fetch })
const doc = await readItems(client)
const { doc: next } = applyItemsOperation(doc, { op: 'markPaid', id: 'm100-2025-4', journalIds: ['1234'] })
await writeItems(client, next, doc.rev) // throws RevConflictError if someone else saved first
```

## API

| Export | Description |
|---|---|
| `computeProjection(input: ComputeInput): ProjectionResult` | Pure projection. `input = { today, data, config, items, scenarioItems?, horizonMonths?, rangeMode? }`. |
| `loadProjectionData(opts: LoadOptions): Promise<ProjectionData>` | Loads everything from Firefly. `opts = { baseUrl, token, fetch?, today?, config?, extraItems? }`. `extraItems` (e.g. scenario items) is used only to discover which currencies need an exchange rate; it is not added to the result. |
| `createFireflyClient({ baseUrl, token, fetch? }): FireflyClient` | Minimal Firefly API client (`get`, `getAll` with `limit=500`, `put`, `post`). |
| `readItems(client): Promise<ItemsDoc>` | Reads `costExplorer.projectionItems` (empty doc at rev 0 if missing). |
| `writeItems(client, doc, expectedRev, { now? }?): Promise<ItemsDoc>` | Saves with `rev + 1`; `RevConflictError`, `DocumentTooLargeError` (> 60 000 bytes), `InvalidDocumentError`. |
| `readConfig(client): Promise<CashflowConfig>` | Reads `costExplorer.cashflow` tolerantly (defaults for missing fields). |
| `writeConfig(client, config): Promise<CashflowConfig>` | Validates strictly and saves. |
| `applyItemsOperation(doc, op, { now? }?): { doc, removed }` | Pure operations: `upsert`, `replaceSeries`, `markPaid`, `delete`, `deleteSeries`, `archive`. |
| `exportItems(doc, 'json' \| 'markdown'): string` | Export of the items document. |
| `mergeScenario`, `billOccurrences`, `incomeOccurrences`, `pickRange`, `round2`, `median` | Building blocks used by the engine. |
| Zod schemas | `ItemSchema`, `ItemsDocSchema`, `PaymentItemSchema`, `IncomeItemSchema`, `CategoryOverrideItemSchema`, `BillAdjustmentItemSchema`, `CashflowConfigSchema`, `CashflowConfigReadSchema`, … and their types. |
| Constants | `DEFAULT_CONFIG`, `defaultConfig()`, `emptyItemsDoc()`, `ITEMS_PREFERENCE`, `CONFIG_PREFERENCE`, `MAX_ITEMS_BYTES`, `PAGE_LIMIT`, … |
| Date helpers | `addMonthsClamped`, `addDays`, `dayDiff`, `monthDiff`, `lastDayOfMonth`, `isValidDate`, … |

## Development

```sh
npm install
npm test           # vitest
npm run lint       # tsc --noEmit
npm run build      # tsc → dist/
npm run check-dist # rebuilds and fails if dist/ differs from the committed one
```

## License

MIT © braindaamage
