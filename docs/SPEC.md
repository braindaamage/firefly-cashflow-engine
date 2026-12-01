# Especificación · firefly-cashflow-engine v0.1

Motor compartido de proyección de flujo de dinero mensual sobre Firefly III. Lo usan el MCP (`firefly-iii-mcp`, tools `projection_*`) y el Cost Explorer (tarjeta de proyección). Plan aprobado por Leonardo el 2026-11-29 (https://claude.ai/artifact/Kt8a79LwrbsXgabirWE8PH).

## 0. Paquete

- Repo público `braindaamage/firefly-cashflow-engine`. TypeScript, ESM (`"type": "module"`), Node ≥ 22 y navegador: **sin APIs de Node** en el código del motor (nada de `fs`, `process`, `Buffer`); `fetch` se inyecta.
- Única dependencia de runtime: `zod` (la misma major que usa el MCP: comprobar `firefly-iii-mcp/package.json`; el Cost Explorer no usa zod aún, se añade).
- Build con `tsc` a `dist/` con `.d.ts`. **`dist/` se commitea** (los consumidores lo instalan desde el tarball de la etiqueta de GitHub, sin git ni `prepare`): `"firefly-cashflow-engine": "https://codeload.github.com/braindaamage/firefly-cashflow-engine/tar.gz/refs/tags/v0.1.0"`. Test en CI/local que falle si `dist/` no corresponde al build.
- Tests con vitest. Fechas como cadenas `YYYY-MM-DD` / meses `YYYY-MM`; **nunca** `new Date()` dentro del motor salvo en `loadProjectionData` si no se pasa `today` (siempre se pasa).
- Exporta: esquemas zod y tipos, `computeProjection`, `loadProjectionData`, `readItems`, `writeItems`, `readConfig`, `writeConfig`, `applyItemsOperation` (operaciones puras sobre el documento), `exportItems` (JSON/Markdown), constantes por defecto.

## 1. Datos guardados en Firefly (preferencias de usuario)

Firefly guarda preferencias como JSON libre (columna `TEXT`, 64 KB; `PreferenceStoreRequest` solo exige `data`). API: `GET /api/v1/preferences/{name}` (404 si no existe), `PUT /api/v1/preferences/{name}` con `{data}` y, si da 404, `POST /api/v1/preferences` con `{name, data}` (así lo hace hoy `firefly-iii-cost-explorer/src/api/preferences.ts`). Ojo: Firefly convierte `data` numérico/"true"/"false" en escalares, por eso siempre se guarda un objeto.

### 1.1 `costExplorer.projectionItems`

```ts
{ version: 1, rev: number /* entero, +1 en cada escritura */, updatedAt: string /* ISO */, items: Item[] }
```

Campos comunes de `Item`: `id` (slug `[a-z0-9][a-z0-9-_.]{0,79}`, único), `kind`, `status`, `notes?`, `createdAt?`, `updatedAt?`.

| kind | campos | status admitidos |
|---|---|---|
| `payment` | `date`, `amount` (>0), `currency` (ISO 3), `description`, `category?`, `sourceAccountId?`, `range?: {min, max}` (min ≤ amount ≤ max), `tax?: {model: string, period: string, file?: string}`, `series?: {id, n, of}`, `debtGroup?: string` (p. ej. "Aplazamientos AEAT"), `paidJournals?: string[]`, `paidAmount?: number` | `estimated`, `fixed`, `partial`, `paid` |
| `income` | `date` (primera ocurrencia), `amount` (>0), `currency`, `description`, `category?`, `destinationAccountId?`, `repeat?: {every: 'month'│'quarter'│'year', until?: string│null}`, `paidJournals?` | `estimated`, `fixed`, `paid` (solo sin `repeat`) |
| `categoryOverride` | `category`, `from: 'YYYY-MM'`, `to?: 'YYYY-MM'` (incl.; por defecto = from), `amount` (≥0, importe del mes completo), `currency`, `description?` | `estimated`, `fixed` |
| `billAdjustment` | `billId`, `from` (fecha), `until?` (fecha), `amount` (>0), `currency?` (por defecto la de la suscripción), `range?`, `provisional?: boolean`, `description?` | `estimated`, `fixed` |

Validación extra: `partial` exige `paidAmount` (0 < paidAmount < amount); `paid` en payment admite `paidJournals` vacío; `series.n ≤ series.of`; fechas válidas; `to ≥ from`.

### 1.2 `costExplorer.cashflow` (configuración)

```ts
{
  version: 1,
  horizonMonths: 12,            // 1..60
  historyMonths: 6,             // 1..24
  excludedCategories: ['Impuestos', 'Pago de Deudas', 'Autónomo', 'Transferencias'],
  subscriptionOnlyCategories: ['Casa', 'Internet y Telefonía', 'Suscripciones y Software', 'Seguros'],
  excludedAccountIds: [],       // activos que no cuentan en el saldo de partida
  debtLinks: [],                // [{ liabilityId: string, billId: string }]
  fxOverrides: {},              // { CLP: 0.00095 } = factor a moneda primaria
  rangeMode: 'mid',             // 'min' | 'mid' | 'max'
}
```
Si la preferencia no existe → valores por defecto. Lectura tolerante: campos que falten se rellenan con el defecto.

### 1.3 Escritura con revisión

`writeItems(client, doc, expectedRev)`: lee el documento actual; si `current.rev !== expectedRev` lanza `RevConflictError` (con el rev actual); si no, valida y guarda con `rev = expectedRev + 1` y `updatedAt`. Antes de guardar: serializado ≤ 60 000 bytes (si no, error claro). `applyItemsOperation(doc, op)` es pura y cubre: `upsert(item)`, `replaceSeries(seriesId, items[])` (borra todos los de esa serie y añade los nuevos; todos deben llevar ese `series.id`), `markPaid(id, journalIds[], paidAmount?)` (paidAmount < amount → `partial`; si no, `paid`), `delete(id)`, `deleteSeries(seriesId)`, `archive(beforeDate)` (quita `paid` con fecha < beforeDate; devuelve los quitados).

## 2. Carga de datos (`loadProjectionData`)

```ts
loadProjectionData({ baseUrl, token, fetch, today, config }): Promise<ProjectionData>
```
Llama a la API de Firefly (`/api/v1`, cabeceras `Authorization: Bearer`, `Accept: application/vnd.api+json`), paginando con `limit=500`:

- `GET /currencies` → la primaria (`attributes.primary === true`), código y decimales.
- `GET /accounts?type=asset` y `GET /accounts?type=liabilities` → `AccountInput`: `id, name, type ('asset'|'liabilities'), role (attributes.account_role ?? null), active, currentBalance, currency, pcCurrentBalance (pc_current_balance ?? null), liabilityType`.
- `GET /bills?start=<1.º del mes actual>&end=<último día del mes actual>` → `BillInput`: `id, name, active, currency, amountMin, amountMax, pcAmountMin, pcAmountMax, startDate (attributes.date[0:10]), repeatFreq, skip, endDate, extensionDate, paidDatesThisMonth (paid_dates[].date[0:10])`.
- `GET /transactions?type=withdrawal&start=<1.º del mes inicio historia>&end=<hoy>` y lo mismo con `type=deposit` → aplanar los splits (`attributes.transactions[]`) a `HistoryTransaction`: `journalId (transaction_journal_id), groupId, type, date[0:10], amount (positivo), currency, pcAmount (pc_amount ?? null), category (category_name ?? null), billId (bill_id ?? null), sourceId, sourceType, destinationId, destinationType, description`.
- Tipos de cambio: para cada moneda distinta de la primaria que aparezca en cuentas, suscripciones o entradas, `GET /exchange-rates/{PRIMARY}/{CODE}` (paginado), todas las páginas (`getAll`), el más reciente por `attributes.date`; `rate` = unidades de CODE por 1 PRIMARY → factor a primaria = `1/rate`. `fxOverrides` manda sobre lo de Firefly. `LoadOptions.extraItems` (escenarios) solo sirve para descubrir monedas a cargar. Sin tasa → la moneda queda sin factor (aviso `missingRate`).
- Preferencias `costExplorer.projectionItems` y `costExplorer.cashflow`.

Devuelve todo junto con `ratesUsed: {CODE: {factor, date, source: 'firefly'|'override'}}`. La historia empieza el 1.º del mes `today − historyMonths` (meses completos) y llega hasta hoy (el mes en curso sirve para «posiblemente pagado»).

## 3. Cálculo (`computeProjection`)

```ts
computeProjection(input: {
  today: string, data: ProjectionData, config: CashflowConfig, items: Item[],
  scenarioItems?: Item[], horizonMonths?: number, rangeMode?: 'min'|'mid'|'max'
}): ProjectionResult
```
Función pura y determinista. Todos los importes de salida en moneda primaria, redondeados a 2 decimales **solo al final**.

### 3.1 Meses
`months[0]` = mes de `today` (parcial, «resto del mes»), después `horizonMonths` meses completos: con horizonte 12, 13 columnas (mes en curso + 12). `remainingFraction = (díasDelMes − díaDeHoy) / díasDelMes` (hoy ya cuenta como gastado).

### 3.2 Conversión
`toPrimary(amount, currency)`: si es la primaria, tal cual; si hay factor, `amount × factor`; si no, se ignora y aviso `missingRate`. Para movimientos usar `pcAmount` si no es null. Los `pc_*` de Firefly (movimientos, saldos, importes de suscripción) no se usan cuando la moneda tiene `fxOverrides` (se convierte el importe original con el factor del override) ni cuando valen 0 con un importe original distinto de 0 (se tratan como null).

### 3.3 Gasto variable por categoría
- Meses de historia: los `historyMonths` meses completos anteriores al mes en curso, recortados por el primer mes con algún movimiento (si la historia empieza después) → `historyMonthsUsed`; si es 0, aviso `noHistory` y variable = 0.
- Entran solo `withdrawal` que no tengan `billId`, cuya categoría no esté en `excludedCategories` y cuyo `destinationType` no sea `Loan`, `Debt` ni `Mortgage`. Categoría null → «(sin categoría)».
- Por categoría: total por mes → `mean = suma / historyMonthsUsed`, `median` de los totales mensuales (incluidos los 0). `categoryStats[]` con `{category, mode: 'average'|'subscriptionOnly'|'excluded', mean, median, monthsWithData}`.
- Valor por mes: `mean` (mes en curso × remainingFraction). Categorías `subscriptionOnlyCategories`: 0.
- `categoryOverride` (de `items` + escenario): en los meses `from..to` reemplaza el valor de esa categoría por `toPrimary(amount)` (mes en curso × remainingFraction). Vale para cualquier categoría, incluidas las de solo suscripciones y las excluidas (aparece como fila aunque no tenga historia). Celda marcada `manual`.

### 3.3.1 Grupos por presupuesto de Firefly (v0.19.0)
Firefly es la única fuente: el motor lee `GET /budgets` (activos), `GET /budgets/{id}/limits` (del inicio del mes en curso al fin del horizonte), `GET /rules` y el `budget_id`/`budget_name` de cada parte. Si algo falla: sin grupos y aviso `budgetsUnavailable`.
- **Pertenencia** de una categoría (no excluida) a un budget activo, por orden: votos (los movimientos con ese budget son mayoría estricta sobre TODOS sus gastos variables de los meses cerrados de la historia, sin el mes en curso, y al menos 2; si tiene movimientos con budget sin llegar, aviso `memberAmbiguous` con `count`/`total`; si entra solo por votos, con media > 0 y sin regla, config ni nombre que lo respalde, aviso `memberByVotesOnly`); si no, reglas activas con acción `set_budget` y triggers `category_is`; luego el config `budgetGroups` (`{ "<budget>": ["<categoría>"] }`); por último la categoría con el mismo nombre que el budget, si tiene movimientos. Esa es la **principal**.
- Cada budget activo con miembros, con un override `budget` o que aparezca en un gasto variable del mes en curso es una fila `kind: 'budgetGroup'`, id `budget:<id>`, con `budget: {id, name, autoType, rollover}` y `children` (una subfila por miembro y por otra categoría que llevó ese budget, con su `actual`; no suman en valores, plan, totales ni saldo).
- **Plan** del mes: `budget_limit` de ese mes (inicio y fin dentro del mes), si no `auto_budget_amount` (solo periodo mensual; otro periodo → aviso `budgetPeriodUnsupported`), si no 0 y aviso `budgetWithoutLimit`. Convertido con `toPrimary`. En el mes en curso de un budget `rollover` con límite, `rollover = límite − auto` (informativo, ya va en el plan).
- **Real** del mes en curso (mismos filtros de gasto variable): los gastos con el budget del grupo, más los de categorías miembro sin budget (aviso `memberWithoutBudget` con `count`). Un gasto de un miembro con otro budget activo cuenta en ese otro (aviso `memberOtherBudget`). Un gasto con un budget inactivo o desconocido cuenta en el grupo de su categoría, o suelto (aviso `inactiveBudget`). Pendiente = máx(plan − real, 0); meses futuros = plan.
- Los miembros no se proyectan sueltos: un `categoryOverride` con `category` miembro se ignora (aviso `memberOverrideIgnored`). Un `categoryOverride` con `budget` (exactamente uno de `category`/`budget`) sustituye el plan en sus meses, con `schedule`, `accountId` y `accountSplits` igual que hoy. Si el budget no es un budget activo → aviso `unknownBudget`.
- Cuenta del flujo: la de la principal (`categoryAccounts` o inferencia); sin principal, la del miembro con más gasto en la historia.
- Si no se pudieron cargar los budgets (`budgetsUnavailable`): no hay grupos ni miembros (las categorías vuelven a su media y a sus overrides) y cada override `budget` se proyecta como fila propia `budget-name:<nombre>` con `budget.id = ''`, solo plan (sin real) y la cuenta de la categoría con ese nombre. Se prefiere sobrestimar a perder el plan.
- Las categorías que no pertenecen a ningún budget se comportan igual que en la 0.18.0.

### 3.4 Suscripciones
- Solo `active`. Ocurrencias desde `startDate`, cada `(skip+1)` periodos de `repeatFreq` (`daily`, `weekly`, `monthly`, `quarterly` = 3 meses, `half-year` = 6, `yearly` = 12). En periodos mensuales o mayores se mantiene el día de `startDate`, ajustado al último día si el mes es más corto (31 → 30/28), sin arrastrar el ajuste.
- Se proyectan las ocurrencias desde el 1.º del mes en curso y ≤ fin del horizonte: las del mes en curso ya vencidas y sin pago asignado cuentan en el mes en curso con aviso `overdueBill` (la fecha esperada de Firefly suele ir días antes del cargo real); las de meses anteriores nunca, y ≤ `endDate` si existe (**Firefly no corta en end_date**: `BillDateCalculator::getPayDates` no la recibe). `extensionDate` no corta.
- Mes en curso: se generan las ocurrencias alrededor del mes en curso (incluida la anterior y la siguiente al mes) y cada fecha de `paidDatesThisMonth` se asigna a la ocurrencia más cercana en días (empate → la anterior). Una ocurrencia del mes en curso con algún pago asignado se considera pagada y no se proyecta; las de fecha < today nunca se proyectan. Ej.: vence el 25, hoy 10-nov, pago del 3-nov (recibo de octubre tarde) → noviembre sigue proyectando; pago del 20-nov → noviembre ya pagado.
- Suscripción con `date` nula o inválida: se ignora y aviso `invalidBill`.
- Importe: media de `pcAmountMin` y `pcAmountMax` si no son null; si no, `toPrimary((amountMin+amountMax)/2, currency)`.
- `billAdjustment` (items + escenario) con `from ≤ fecha ≤ until`: sustituye el importe por `toPrimary(amount, currency ?? bill.currency)`; si tiene `range`, se aplica `rangeMode`; si hay varios, gana el de `from` más reciente. Celda marcada `estimated` si el ajuste es estimated o provisional.

### 3.5 Pagos previstos (`payment`)
- `paid` → no se proyecta. `estimated`/`fixed` → `amount`; `partial` → `amount − paidAmount`. Con `range`: `rangeMode` elige min, (min+max)/2 o max para la cifra principal; la celda guarda también `{min, max}` convertidos.
- Fecha ≥ today → en su mes (si cae dentro del horizonte). Fecha < today y no pagado → se suma al mes en curso y aviso `overdue`.

### 3.6 Ingresos (`income`)
- Sin `repeat`: como un pago (paid → fuera; vencido no cobrado → mes en curso con aviso `overdueIncome`).
- Con `repeat`: ocurrencias desde `date` cada 1/3/12 meses (mismo ajuste de día), hasta `until` o el fin del horizonte; solo fechas > today.
- Si no hay ningún ingreso proyectado en todo el horizonte → aviso `noIncome` y `incomeReference` = media mensual de los `deposit` de la historia cuyo `sourceType` no sea Loan/Debt/Mortgage (no se suma a nada).

### 3.7 Totales y saldo
- `outflow[m] = variable[m] + bills[m] + payments[m]`; `net[m] = income[m] − outflow[m]`.
- `startingBalance` = suma de las cuentas `asset` activas no excluidas (todas las roles, incluidas tarjetas `ccAsset` con saldo negativo) con `pcCurrentBalance` o `toPrimary(currentBalance)`. **Ningún pasivo.**
- `balance[m]` = saldo al cierre del mes = `startingBalance + Σ net[0..m]`.
- Si `rangeMode !== 'max'`: recalcular el saldo con los rangos al máximo; si algún mes queda < 0 → aviso `negativeBalanceAtMax` (mes y cifra). Si con el modo elegido queda < 0 → `negativeBalance` (primer mes).

### 3.8 Deudas
- `debtLinks`: por cada `{liabilityId, billId}`, saldo inicial = |pcCurrentBalance (o convertido)| del pasivo; cada ocurrencia proyectada de esa suscripción (con sus ajustes) lo reduce, mínimo 0. `remaining[m]` al cierre y `payoffMonth` = primer mes con remaining ≤ 0,005, o null si no llega dentro del horizonte (más `projectedEndDate` = endDate de la suscripción si existe).
- `payment.liabilityId` (v0.1.5): los pagos no pagados con ese campo reducen la deuda del pasivo indicado en su mes (vencidos → mes en curso), junto con las suscripciones de `debtLinks`; no cuentan en `debtGroup`. `projectedEndDate` = la fecha más tardía entre el fin de la suscripción y esos pagos. Se considera pagada por debajo de 0,5 en moneda primaria.
- `debtGroup` de pagos: por grupo, `remaining[m]` = suma de lo pendiente (importe proyectado) de las entradas no pagadas con fecha posterior al cierre del mes m; `payoffMonth` = mes de la última entrada pendiente; `startRemaining` = suma total pendiente hoy.

### 3.9 Necesidad por cuenta origen
Para cada mes y `sourceAccountId` de pagos proyectados: `{accountId, accountName, month, amount, earliestDate}`.

### 3.10 Avisos
`{code, month?, itemId?, message}` con códigos: `overdue`, `overdueIncome`, `possiblyPaid`, `negativeBalance`, `negativeBalanceAtMax`, `noIncome`, `noHistory`, `missingRate`, `unknownBill` (ajuste o debtLink con suscripción inexistente), `unknownAccount`, `invalidBill` (suscripción con fecha inválida), `staleRate` (tasa de Firefly usada con más de 10 días respecto a `today`).

Movimientos con `journalId` vacío no se usan en `possiblyPaid` ni en `usedJournals`.
`possiblyPaid`: para cada payment no pagado con fecha ≤ today + 5 días, si existe un `withdrawal` de la historia con la misma categoría (si la entrada la tiene) y misma cuenta origen (si la tiene), `|importe − amount| ≤ 2 %` (comparando en moneda de la entrada si coincide, si no en primaria) y `|fecha − date| ≤ 5 días`, y ese journal no está ya en `paidJournals` de otra entrada → aviso con el `journalId` candidato. No marca nada.

### 3.11 Escenarios
`scenarioItems`: las de mismo `id` reemplazan a las guardadas; el resto se añade; un item con `status: 'paid'` en el escenario sirve para «quitar» uno. `meta.scenario = true`. Nada se guarda.

### 3.12 Resultado

```ts
{
  months: string[], currency: {code, decimalPlaces},
  income:   { total: number[], rows: Row[] },        // una fila por item de ingreso
  variable: { total: number[], rows: Row[] },        // una por categoría (orden por media desc) o por grupo de presupuesto (kind 'budgetGroup', por plan)
  bills:    { total: number[], rows: Row[] },        // una por suscripción con algún importe
  payments: { total: number[], rows: Row[] },        // una por serie (o por item sin serie), etiqueta = descripción común / series.id
  outflow: number[], net: number[], balance: number[], startingBalance: number,
  debts: { id, label, kind: 'liability'|'installments', startRemaining, remaining: number[], payoffMonth: string|null, projectedEndDate?: string }[],
  accountNeeds: { accountId, accountName, month, amount, earliestDate }[],
  incomeReference: number|null,
  categoryStats: {...}[],
  warnings: {...}[],
  meta: { today, horizonMonths, historyMonths, historyMonthsUsed, historyRange: {from, to}, rangeMode, ratesUsed, scenario: boolean }
}
Row = { id, label, values: number[], cells: ({ manual?, estimated?, range?: {min,max}, itemIds?: string[], dates?: string[] } | null)[], currency?: string /* original */ }
```

## 4. Exportación
`exportItems(doc, 'json'|'markdown')`: JSON = documento tal cual; Markdown = tabla por tipo (fecha, concepto, importe, moneda, estado, serie, modelo/periodo, notas) ordenada por fecha, con cabecera de rev y fecha.

## 5. Tests mínimos (vitest)
Fechas de suscripción (mensual día 31, trimestral, skip 1, end_date corta, ya pagada este mes, inactiva); media y mediana con meses vacíos y historia corta; exclusiones (bill_id, categoría excluida, destino Loan/Debt/Mortgage); subscriptionOnly; override en mes en curso y futuros; billAdjustment con rango y varios ajustes; pagos estimated/fixed/partial/paid, vencidos, rango min/mid/max; ingreso repetido con until; noIncome + incomeReference; saldo con tarjetas y sin pasivos; debtLinks hasta 0; debtGroup; accountNeeds; possiblyPaid (dentro y fuera de tolerancia); escenario que reemplaza y que añade; missingRate; `applyItemsOperation` (todas); `writeItems` con conflicto de rev y con exceso de tamaño (fetch simulado); `loadProjectionData` con fetch simulado (paginación, splits, tipos de cambio invertidos, override). Datos de ejemplo de impuestos para tests: cuotas M100 Renta 2025 4-12 (21-12-2026 1.156,36 … 20-08-2027 1.187,14), Q3 2026 (21-12-2026 506,29; 20-01-2027 508,03); total aplazado a fin de nov con Q4 estimado 5.642 = 17.201,50 €.
