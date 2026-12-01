# Changelog

## 0.19.0

Funcionalidad nueva (gasto variable agrupado por presupuesto de Firefly), así que sube la minor.

- `loadProjectionData` lee `/budgets` (solo activos), `/budgets/{id}/limits?start=<inicio del mes en curso>&end=<fin del horizonte>` y `/rules`, y los expone en `ProjectionData.budgets` (`BudgetInput`: `id`, `name`, `active`, `autoType`, `autoAmount`, `autoPeriod`, `currency`, `limits`) y `budgetRules` (`BudgetRuleInput`: reglas con `set_budget` y `category_is`). Si alguna llamada falla, `budgetsUnavailable: true` y la proyección sigue sin grupos (aviso `budgetsUnavailable`). Cada movimiento con budget lleva `budgetId` y `budgetName` (los que no tienen budget no cambian de forma). Nuevos `mapBudget` y `mapBudgetRules` exportados.
- Cada budget activo con categorías miembro es un grupo de gasto variable: fila `kind: 'budgetGroup'` (id `budget:<id>`, etiqueta = nombre del budget) con `budget: {id, name, autoType, rollover}` y `children` (una subfila por categoría con su `actual`; no suman en valores, plan, totales ni saldo).
  - Pertenencia: votos (los movimientos con ese budget son mayoría estricta sobre todos los gastos variables de la categoría en los meses cerrados de la historia, y al menos 2); si no, reglas activas `set_budget` + `category_is`; luego el config nuevo `budgetGroups?: { [budget]: string[] }`; por último la categoría con el mismo nombre (si tiene movimientos), que es la principal.
  - Plan: límite del mes; si no, `auto_budget_amount` (solo mensual); si no, 0. `rollover` (solo budgets rollover con límite en el mes en curso) = límite − importe automático, informativo.
  - Cualquier budget activo que aparezca en un gasto variable del mes en curso forma grupo, aunque no tenga miembros. Un gasto con un budget inactivo o desconocido cuenta en el grupo de su categoría (o suelto).
  - Real del mes en curso: gastos con el budget del grupo más los de miembros sin budget. Pendiente = máx(plan − real, 0); meses futuros = plan. Cuenta del flujo: la de la principal, o la del miembro con más gasto.
- Las categorías miembro no se proyectan sueltas. `categoryOverride` admite `budget` en vez de `category` (exactamente uno) para sustituir el plan del grupo, con `schedule`, `from`/`to`, `accountId` y `accountSplits`, en Base y en escenarios.
- Si no se pueden cargar los budgets, cada override `budget` se proyecta como fila propia `budget-name:<nombre>` (`budget.id = ''`, solo plan) y las categorías miembro vuelven a su media.
- Avisos nuevos (campos nuevos opcionales `category`, `budget`, `count`, `total`): `budgetWithoutLimit`, `budgetPeriodUnsupported`, `memberWithoutBudget`, `memberOtherBudget`, `memberOverrideIgnored`, `budgetsUnavailable`, `unknownBudget`, `memberAmbiguous`, `memberByVotesOnly`, `inactiveBudget`.
- Compatibilidad: la 0.18.0 rechaza el documento de items entero si contiene un `categoryOverride` con `budget`; hay que desplegar la 0.19.0 en el MCP y en el Cost Explorer antes de crear el primero.
- Sin budgets, la salida es exactamente la de la 0.18.0 (fixtures en `test/fixtures/v0180`).

## 0.18.0

Funcionalidad nueva (notas y recordatorios por escenario), así que sube la minor.

- Nueva preference por ámbito `costExplorer.annotations.<'base' | id de escenario>` (aparte de los items, no toca su rev): `{version: 1, rev, updatedAt, note, reminders}`. Si no existe: rev 0, nota vacía y sin recordatorios. La nota admite hasta 4000 caracteres (vacía se lee como `''`, aunque Firefly la guarde como null).
- `ReminderSchema` (tipo `Reminder`): `id`, `text` (1–500), `leadDays` (entero 0–90, por defecto 7) y exactamente uno de `date` (`YYYY-MM-DD` o `YYYY-MM`), `itemId` o `seriesId`; además `dismissed?` y `dismissedItemIds?` (ocurrencias de una serie descartadas).
- `applyAnnotationsOperation(doc, op, {now})`, pura: `setNote`, `upsertReminder`, `dismissReminder` (con `itemId` descarta esa ocurrencia; solo en recordatorios de serie) y `deleteReminder`. Errores `InvalidOperationError` / `ItemNotFoundError`.
- `readAnnotations` (lectura tolerante: los recordatorios inválidos o repetidos se descartan uno a uno), `writeAnnotations` (rev optimista con `RevConflictError`; el ámbito debe ser `'base'` o un escenario existente) y `resolveAnnotationsChain(client, scenarioId)`: los ámbitos de la cadena de padres, de lo general a lo propio (Base primero si la raíz es Base, el escenario pedido al final), cada uno con `scopeId` y `scopeName` (`'Base'` o el nombre del escenario). Base ve solo lo de Base.
- `deleteScenario` también vacía las annotations del escenario (las preferences no se pueden borrar).
- `computeProjection` acepta `annotations?: AnnotationScope[]` y el resultado lleva siempre `notes` (las no vacías, en orden de ámbito) y `reminders` (`ActiveReminder[]`, por `dueDate` y luego por orden de ámbito). También se exporta la función pura `activeAnnotations`.
  - `date` `YYYY-MM-DD`: visible desde la fecha − `leadDays` hasta la fecha; luego se cierra.
  - `date` `YYYY-MM`: vence el último día del mes, visible desde el día 1 − `leadDays`.
  - `itemId`: vence en la fecha del pago (si el pago se mueve, el aviso también), visible desde la fecha − `leadDays` hasta que se pague; pasada la fecha sale con `overdue: true`. Si el item no existe o no es un pago, no se muestra y sale el aviso nuevo `reminderItemMissing`.
  - `seriesId`: uno por cada pago de la serie no pagado y no descartado, con la misma regla.
  - `amount`: importe del pago en moneda principal (se omite si no hay tipo de cambio).

## 0.17.0

Funcionalidad nueva (ocurrencias recibidas y gracia de los ingresos que se repiten), así que sube la minor.

- `markPaid` sobre un ingreso que se repite ya no da error: añade los `journalIds` a `paidJournals` (sin duplicados) y deja el `status` como está. Con `paidAmount` < `amount` da el mismo error que un ingreso puntual.
- Ocurrencia recibida: los depósitos de los journals vinculados (todo el historial cargado hasta hoy, no solo el mes en curso) marcan como recibidas las ocurrencias cercanas. Una ocurrencia cuenta como recibida si hay un depósito a ±`incomeGraceDays` días (mínimo ±1 aunque la gracia sea 0, para tolerar un día de diferencia). Cada depósito cubre una sola ocurrencia: en orden de fecha, cada ocurrencia toma el depósito libre más cercano. Una ocurrencia de hoy o futura ya recibida (p. ej. sueldo adelantado) no se proyecta, así que el sueldo que llegó hoy y está vinculado ya no cuenta dos veces. `row.actual` no cambia.
- Nueva opción `incomeGraceDays` en la configuración (entero 0–31, por defecto 5): una ocurrencia vencida y no recibida de un ingreso que se repite sigue pendiente durante esos días naturales. Se cuenta hoy (índice 0); si es de un mes anterior se suma al plan del mes en curso. 0 = sin gracia. Al leer, un valor inválido vuelve a 5.
- Nuevo aviso `expectedIncomeNotReceived` (con `month`, `itemId` y `date` de la ocurrencia) para cada ocurrencia que sigue pendiente por la gracia.

## 0.16.1

- Arreglo: la ocurrencia de un ingreso que se repite y cae HOY sigue pendiente (antes se proyectaba desde mañana y se perdía, p. ej. el sueldo el último día hábil cuando ese día es hoy). Así queda igual que los ingresos puntuales y los pagos (`fecha >= hoy`). Si el ingreso ya llegó a Firefly hoy y no está vinculado, puede contarse a la vez en Real y en Pendiente hasta que se vincule.

## 0.16.0

Funcionalidad nueva (pagos reales de tarjeta), así que sube la minor.

- `loadProjectionData` también pide `/transactions?type=transfer` desde el día 1 del mes en curso hasta hoy y lo expone en `ProjectionData.currentMonthTransfers` (`journalId`, `groupId`, `date`, `amount`, `currency`, `pcAmount`, `sourceId`, `destinationId`, `description`). Es opcional en el tipo (por defecto `[]`). Nuevo `flattenTransfers` exportado. Las transferencias no se usan para nada más y el libro de cuentas y los saldos no cambian (ya están en los saldos actuales).
- `CardDetail.payment[0]` (mes en curso) es ahora lo transferido de verdad a la tarjeta este mes más los pagos proyectados que aún quedan. Nuevos `paymentActual` y `paymentActualPrimary` (solo el índice 0 puede ser distinto de 0) para distinguir lo real de lo proyectado. El importe en moneda principal sale de `pcAmount` o, si falta, del tipo de cambio.
- Las cuotas (`cardInstallments`) del mes en curso cuya fecha de pago ya pasó (hoy > día de pago) se tratan como pagadas: no generan un pago futuro ni cuentan en los extractos proyectados, pero sí en `card.installments[0]` (sin superar `payment[0]`), y `installmentsRemaining` ya las excluye.
- La fila de deuda `cardInstallments:<id>` mantiene `startRemaining` = principal aún pendiente hoy y añade `paidThisMonth?` con el principal de las cuotas ya pagadas este mes. La fila aparece también si solo quedan cuotas pagadas este mes.

## 0.15.0

Funcionalidad nueva (desglose de las filas sintéticas), así que sube la minor.

- Nuevo `Row.breakdown?` en las filas `other-outflows` y `other-income` (en el resto no existe): las transacciones exactas que suman en el `actual` de la fila, agrupadas por categoría (`(sin categoría)` si no tienen). Cada categoría trae `category`, `actual` (suma de `amountPrimary`, redondeada) y `transactions` con `journalId`, `groupId`, `date`, `description`, `accountId`, `accountName`, `amount`, `currency` y `amountPrimary`.
- Orden: categorías por `actual` descendente, transacciones por fecha ascendente. La cuenta es la de origen en las salidas y la de destino en los ingresos; el nombre sale de `data.accounts` (`null` si no se conoce).
- La suma de los `actual` del desglose es igual al `actual` de la fila al céntimo: el residuo de redondeo se pone en la categoría mayor. Los totales y el balance no cambian.

## 0.14.2

- Arreglo: las transferencias de reparto y «al fondo» se listan por día y no agrupadas por mes. Antes, un movimiento pequeño de hoy y el del día del sueldo salían como una sola fila con la fecha de hoy, lo que parecía un traspaso antes de que llegara el sueldo. Las coberturas siguen agrupadas por mes.

## 0.14.1

- Arreglo: la estimación del pago de una tarjeta (para el reparto y las reservas) usa la deuda proyectada al corte: la deuda de hoy más los cargos asignados a la tarjeta hasta el corte. Antes solo usaba la deuda del día, así que un cargo entre el día del sueldo y el corte (p. ej. un seguro el día 2 con corte el 5) faltaba en el reparto y aparecía una cobertura el día del pago.
- Arreglo: las cuentas con `fundedVia` hacia la cuenta de ingreso se reparten antes de que el residuo pase al fondo. Antes iban en el último grupo y encontraban la cuenta de ingreso ya vacía. Solo las cuentas fondeadas desde el fondo esperan al residuo.

## 0.14.0

Funcionalidad nueva (cuentas financiadas desde el fondo), así que sube la minor.

- Nuevo `accounts.fundedVia?: Record<string, string>` (cuenta destino → cuenta origen; en la práctica el fondo): el hecho «esta cuenta se financia siempre desde esa cuenta». El destino debe ser un activo del libro que no sea tarjeta y el origen debe ser la cuenta de fondo (o la de ingresos) válida y distinta del destino; si no, aviso `invalidAccountsConfig` y esa entrada se ignora. La lectura tolerante descarta las entradas malas una a una; las configuraciones antiguas se leen igual.
- Orden del reparto en un día de reparto: (1) las cuentas que no están en `fundedVia` reciben su necesidad de la cuenta de ingresos (por encima de su reserva) y, si falta, del fondo, como hasta ahora; (2) el sobrante de la cuenta de ingresos va al fondo (`fund`); (3) las cuentas de `fundedVia` reciben su necesidad solo de su origen (por encima de la reserva de este), motivo `allocation`, sin recurrir a la cuenta de ingresos. La cobertura (`cover`) de esas cuentas también sale solo de su origen. Si el origen no alcanza, falta dinero y sale el aviso `insufficientFunds` de siempre. Dentro de cada grupo las necesidades se siguen atendiendo por fecha.
- Solo cambia la ruta del dinero: con fondos suficientes los saldos de fin de mes son los mismos que sin `fundedVia`, y la invariante (suma de filas = `balance`, `check` a 0) se mantiene.

## 0.13.0

Funcionalidad nueva (hitos de la proyección), así que sube la minor.

- Nuevo `ProjectionResult.milestones` (tipo exportado `Milestones`), calculado con la función pura exportada `computeMilestones(result)` a partir de campos existentes: `debts` (mismo orden que `result.debts`, con `payoffMonth`, `beyondHorizon` —sin mes de pago o posterior al último mes— y `projectedEndDate` si existe), `cashPositiveFrom` y `totalPositiveFrom` (primer mes desde el cual el efectivo / el saldo total antes del ingreso es >= 0 en todos los meses siguientes; `null` si el último mes es negativo), `worstCash` (mínimo de `cashBeforeIncome`) y `savings` (media de `net` de los meses posteriores al último pago de deuda, redondeada a céntimos; sin deudas, desde `months[1]` para saltar el mes parcial; `null` si alguna deuda queda fuera del horizonte o no hay meses).
- `compareScenarios`: cada fila gana `milestones` (el mismo objeto del resultado).
- Sin cambios en el resto de cifras ni avisos.

## 0.12.0

Funcionalidad nueva (efectivo antes del ingreso), así que sube la minor.

- El saldo total cuenta la deuda de tarjeta como gastada al instante, así que pagar con tarjeta o con débito da el mismo `minBeforeIncome`. Nuevo `ProjectionResult.cashBeforeIncome: { value, date }` (tipo exportado `CashBeforeIncome`), alineado con `months`: el mínimo del EFECTIVO (suma de las filas que no son tarjeta, tipos `asset` y `unassigned`) en exactamente la misma ventana que `minBeforeIncome` (saldo de apertura del mes y saldos de fin de día anteriores al ingreso principal; todo el mes si no hay ingreso). Tiene su propio mínimo, no el de la fecha del mínimo del total. Redondeo a céntimos; `date` es `null` cuando el mínimo es el saldo de apertura.
- Nuevo aviso `shortCashBeforeIncome` cuando `value < 0`, agregado por racha de meses consecutivos negativos igual que `shortBeforeIncome` (`month` y `date` del primer mes y del peor mínimo, `amount` el peor). Mensaje: «Not enough cash in the accounts before the income of FECHA: short X EUR (minimum on FECHA); card debt not counted».
- `compareScenarios`: cada fila gana `cashBeforeIncome: number[]`, `worstCash: { value, month }` y `negativeCashMonths: number`.
- Sin cambios en el resto de cifras ni avisos.

## 0.11.0

Funcionalidad nueva (escenarios guardados), así que sube la minor.

- Un escenario es un DIFF con nombre sobre su origen: `'base'` (el documento de ítems existente), otro escenario o vacío (`null`). La configuración es compartida. Almacenamiento en preferencias de Firefly: índice `costExplorer.scenarios` (`{ version, rev, updatedAt, scenarios: { id, name, basedOn, createdAt, updatedAt }[] }`, vacío con rev 0 si no existe) y un documento `costExplorer.scenario.<id>` por escenario (`{ version, rev, updatedAt, upserts, removedIds }`, ítems validados con `ItemSchema`, tope `MAX_ITEMS_BYTES`). Constantes `SCENARIOS_PREFERENCE`, `SCENARIO_PREFERENCE_PREFIX` y `scenarioPreference(id)`.
- Nuevas funciones: `readScenarioIndex`, `createScenario` (`from`: `'base'` | id | `'empty'`; id derivado del nombre como slug único si no se da), `renameScenario`, `deleteScenario` (se niega si otro escenario tiene `basedOn` igual a ese id), `resolveScenarioItems` (aplica la cadena de orígenes, detecta ciclos; devuelve ítems, rev, `updatedAt` y cadena de origen), `applyScenarioItemsOperation` (aplica `applyItemsOperation` a los ítems resueltos y guarda solo el diff contra el origen; rev optimista sobre el documento del escenario; rechaza `markPaid`: se marca como pagado en Base y los escenarios lo ven) y `scenarioDiff` (`added` / `modified` / `removedIds`).
- `loadProjectionData` admite `scenario?: string` (`'base'` por defecto): `itemsDoc` pasa a ser los ítems resueltos, con el rev del escenario. Sin cambios en el resto.
- Nuevo `compareScenarios(base, others, config?)` (puro): por escenario, saldo de cierre, mínimo antes de ingreso, peor mínimo con su mes, meses en negativo, mes de pago de cada deuda, saldo final del fondo (`accounts.fundAccountId ?? surplusAccountId` de `config`; `null` si no hay) y diferencia final contra Base.
- Reglas de resolución: si un `upsert` comparte id con un ítem del origen y este está `paid` o `partial`, se toman del origen `status`, `paidJournals` y `paidAmount` (el `markPaid` de Base se ve en los escenarios) y esos campos, junto con `createdAt` / `updatedAt`, no cuentan para calcular el diff. El documento del escenario guarda `modifiedIds` (upserts que reemplazaban un ítem del origen); un upsert modificado cuyo ítem ya no existe en el origen se descarta, no resucita (sin `modifiedIds`: modificado si el origen tiene el id, si no añadido). `scenarioDiff` informa solo de lo que se aplica.
- El índice se escribe con rev optimista (relee y compara como `writeItems`) y `create` / `rename` / `delete` reintentan hasta 3 veces repitiendo sus comprobaciones. Al leer, el índice descarta entradas inválidas, con id reservado (`base`, `empty`) o repetidas. `deleteScenario` deja el documento del escenario vacío (rev+1).
- `resolveScenarioItems` devuelve `rev` combinado (suma de los rev de Base, si es la raíz, y de cada escenario de la cadena; cambia si cambia cualquiera), `docRev` (el del propio documento, el que se pasa como `expectedRev`) y `updatedAt` más reciente de la cadena. `loadProjectionData({ scenario })` usa el `rev` combinado.
- `compareScenarios`: `debtPayoff` por id de deuda con `{ label, payoffMonth }`, `diffVsBaseAtEnd` redondeado a céntimos, y error claro si los meses no coinciden con los de Base.

## 0.10.0

Funcionalidad nueva (detalle de tarjeta por mes), así que sube la minor.

- `AccountBalanceRow` gana `card?` (solo en las filas de tipo `card`), alineado con `months`, en la moneda de la tarjeta y en la principal (redondeo a céntimos): `payment` / `paymentPrimary`, `installments` / `installmentsPrimary`, `installmentsRemaining` / `installmentsRemainingPrimary` y `hasInstallments`. Nuevo tipo exportado `CardDetail`.
- `payment`: suma de los pagos de la tarjeta (importe realmente transferido, tras el tope de la deuda y los `paymentOverrides`) cuya fecha de pago cae en cada mes.
- `installments`: la parte de esos pagos que corresponde al principal de cuotas facturado ese mes más las comisiones de aplazamiento facturadas, sin superar nunca el pago (si el pago quedó limitado por la deuda, se limita igual). 0 sin planes o con la regla `fixed`.
- `installmentsRemaining`: principal diferido pendiente al final de cada mes; coincide con `remaining` de la fila de deudas `cardInstallments:<cuenta>` (0 sin planes).
- `hasInstallments`: la tarjeta tiene algún plan pendiente dentro del horizonte.
- Sin cambios en el resto de cifras, avisos ni invariantes.

## 0.9.0

Funcionalidad nueva (desglose del mínimo por cuenta), así que sube la minor.

- `AccountBalanceRow` gana `minBeforeIncomePrimary` y `minBeforeIncome` (moneda de la cuenta), alineados con `months`: el saldo de cada cuenta en el momento en que el TOTAL alcanzó `minBeforeIncome.value` de ese mes. Es la foto del saldo inicial del mes cuando ese es el mínimo, y la del cierre del día `minBeforeIncome.date` en caso contrario. Incluye las mismas filas que `accountBalances.rows` (tarjetas y `unassigned` si se muestra).
- Invariante: por mes, la suma de `minBeforeIncomePrimary` de las filas es igual a `minBeforeIncome.value[i]` al céntimo. Se absorbe el residuo de redondeo (≤ 1 céntimo por fila) igual que en `endOfMonthPrimary` (en `unassigned` si se muestra, si no en la fila de mayor valor absoluto); una diferencia mayor queda visible.
- Nuevo `accountBalances.checkMinBeforeIncome: number[]` (suma − valor por mes, debe ser 0).
- Sin cambios en `minBeforeIncome`, en los avisos ni en el resto de cifras.

## 0.8.0

Funcionalidad nueva (cuotas de tarjeta), así que sube la minor.

- Nuevo ítem `cardInstallments`: cuotas pendientes de una compra (o avance) aplazada en una tarjeta. Campos: `cardAccountId`, `description`, `firstMonth` (mes del PAGO de la primera cuota pendiente), `count` (cuotas pendientes), `amount` (principal por cuota, moneda de la tarjeta), `fee?`, `feeAlreadyCharged?`, `operation?` (`purchase` por defecto, o `cash`). Entra en la unión `Item`, en `applyItemsOperation` (upsert/delete) y en la exportación Markdown («Cuotas de tarjeta»).
- El principal no es gasto nuevo (la compra ya está entera en el saldo de la tarjeta): solo cambia CUÁNDO se paga. Con la regla `statement`, el extracto de cada corte es `max(0, deuda − principal diferido pendiente desde el mes del pago) + principal que se factura ese mes + comisiones de ese mes`; el principal diferido incluye el del propio mes del pago porque ya está en la deuda y se suma aparte. `paymentOverrides` sigue sustituyendo el importe; con la regla `fixed` las cuotas se ignoran. Totales y `balance` no cambian por el principal.
- `CardConfig.installmentFees?`: `{ purchase?, cash? }` con entradas `{ count, pct, minFee? }` (las entradas inválidas se descartan una a una). Comisión de un ítem: `fee` explícita; si no, `feeAlreadyCharged` → 0; si no, la tabla de su operación con `count` exacto → `max(minFee ?? 0, pct/100 × amount × count)`; sin entrada, 0 y aviso `missingInstallmentFee` (uno por ítem).
- La comisión es dinero nuevo, único, y solo si `firstMonth` ≥ mes actual: fila «Comisiones aplazamiento <tarjeta>» en pagos, en el mes de `firstMonth`. En el libro diario se carga en la tarjeta el día de pago de ese mes, justo antes del pago, y el extracto de ese pago la incluye (así la suma por cuenta sigue igual a `balance` mes a mes). Las cuotas con mes de pago anterior al actual se ignoran.
- Cuota pendiente: la que tiene su fecha de pago (día de pago de la tarjeta en el mes, ajustado al fin de mes) hoy o después; lo mismo para la comisión. Sin configuración de la tarjeta (sin día de pago) se usa el mes: pendiente si no es anterior al actual.
- Cada pago de tarjeta se limita a la deuda del día de pago (ya con la comisión cargada), así un plan obsoleto no deja la tarjeta a favor. Nuevo aviso `installmentsExceedDebt` (uno por tarjeta, regla `statement`) cuando el principal pendiente en un corte supera la deuda.
- `installmentFees` en el esquema estricto rechaza tablas inválidas (p. ej. la clave `purchse`); solo al leer la configuración guardada se descartan las entradas inválidas.
- Limitaciones: (a) la estimación del corte ya pasado supone que los planes se compraron antes de ese último corte; para una compra aplazada después de él, usa un `paymentOverride` para el siguiente pago. (b) Con `paymentOverride` o regla `fixed`, la comisión queda en la deuda de la tarjeta y se paga en un extracto posterior. (c) Los planes terminados se pueden borrar: ya no afectan a nada.
- Deudas: una fila `cardInstallments:<cuenta>` («<tarjeta> (cuotas)», tipo `installments`) con el principal pendiente hoy, lo pendiente al final de cada mes (una cuota cuenta como pagada en su mes de pago) y `payoffMonth` (mes de la última cuota, nunca anterior al actual y aunque caiga fuera del horizonte, igual que las filas `group:`).

## 0.7.1

- Arreglo de texto: en `insufficientFunds`, la cifra «worst» es el faltante total de todas las cuentas. Ahora lo dice («worst total shortfall of all accounts»), para no confundirla con el faltante de la cuenta nombrada, que va en su moneda.

## 0.7.0

Funcionalidad nueva (partes fijas de una categoría pagadas desde otras cuentas), así que sube la minor.

- `CategoryOverrideItem.accountSplits?`: lista de `{ accountId, amount (positivo), currency, from?, to? }` (entradas estrictas). Son partes fijas de la categoría que se pagan desde otras cuentas (solo afecta al saldo por cuenta); el resto va a la cuenta normal de la categoría (`accountId` del ítem, `categoryAccounts`, inferida o por defecto). Las tarjetas son destinos válidos. Caso típico: «Costos Bancarios» a 35 EUR, con ~4100 CLP desde BCI Visa y ~29 USD desde Wise USD, y el resto desde ABANCA TC.
- Validación: `from` ≤ `to`; `from`/`to` de cada parte dentro de la ventana del override (misma regla que las entradas de `schedule`; sin ellos vale toda la ventana); no puede haber dos partes de la misma cuenta con meses solapados.
- Solo cambia el desglose por cuenta: las filas de categoría, totales, valores, plan/real y `balance` son exactamente los mismos que sin partes. Cada parte se convierte a la moneda principal (sin tasa: aviso `missingRate` y esa parte se omite) y se escala con la misma fracción que tiene el valor proyectado del mes sobre el importe completo (mes actual: pendiente/plan, así las partes nunca superan lo proyectado). Se reparten por día como la categoría. Una cuenta no usable da `invalidAccountsConfig` y esa parte vuelve al resto.
- Si las partes superan lo proyectado de la categoría: nuevo aviso `splitsExceedCategory` (uno por ítem, con el primer mes y cuántos meses), las partes se reducen en proporción y el resto es 0.
- `assignments`: una entrada por parte con `source: 'split'` (nuevo valor de la unión), además de la entrada normal de la categoría para el resto.
- La suma de las filas sigue siendo `balance` (`check` a 0). `FlowEvent` de tipo `variable` admite `splits` opcional (interno).

## 0.6.0

Cambio incompatible: se eliminan opciones de configuración (en 0.x eso sube la minor).

Esto es una herramienta de **proyección**, no un simulador de tesorería. La configuración solo guarda hechos del mundo real (dónde entra el sueldo, dónde se guarda el dinero, qué paga cada cuenta, cuándo se cortan y pagan las tarjetas) y el dinero entre cuentas propias sigue **una única política automática fija**, sin reglas que configurar.

- Política única en el libro diario (mismas fases para los flujos: ingresos, pagos de tarjeta, salidas y cortes):
  - Cuentas de gasto: los activos del libro activos y que no son tarjeta, distintos de la cuenta de ingresos y de la de fondo, con alguna salida asignada o algún pago de tarjeta que salga de ellas en el horizonte.
  - Días de reparto: hoy y cada día de ingreso principal de la cuenta de ingresos (su mayor ingreso de cada mes). La ventana de un día de reparto D llega hasta el día anterior al siguiente día de reparto; si no hay, hasta fin del mes siguiente (sin pasar del horizonte).
  - Reparto (`allocation`): en D, después de los flujos del día, cada cuenta de gasto recibe exactamente lo que necesita para no bajar de 0 hasta el final de la ventana (proyectando solo sus propios flujos y los pagos de tarjeta estimados que salen de ella, desde su saldo actual). Sale primero de la cuenta de ingresos y después del fondo, cada una solo por encima de su propia reserva en la ventana (sus salidas y pagos de tarjeta). Las necesidades se atienden por fecha (la más temprana primero; a igualdad, por nombre de cuenta): con dinero suficiente cada cuenta recibe justo lo suyo; si falta, un pago temprano no se queda sin cubrir por otro posterior.
  - Fondo (`fund`): después del reparto, lo que le sobra a la cuenta de ingresos por encima de su reserva va al fondo (si hay fondo; si no, se queda donde está). Sin cuenta de ingresos no hay reparto.
  - Cobertura (`cover`): al final de cada día, cualquier activo que no sea tarjeta (de gasto, de ingresos o el fondo) que esté por debajo de 0 toma de la cuenta de ingresos y después del fondo, cada una por encima de su reserva hasta el día anterior al siguiente día de reparto, y nunca de sí misma.
  - Falta total: si después de la cobertura alguna cuenta sigue en negativo, falta dinero en conjunto. Nuevo aviso `insufficientFunds` (código), uno por racha de días seguidos con falta: «Not enough money overall from FECHA: CUENTA short X MONEDA (worst X EUR on FECHA)». `amount` es el peor total de la racha (negativo, moneda principal), `accountId` la cuenta que más falta el primer día y `date` el primer día. `minBeforeIncome` y `shortBeforeIncome` no cambian.
- `accountBalances.transfers`: `reason` es `cardPayment` (uno por pago, como antes) o `allocation` | `fund` | `cover`, agregados por (motivo, origen, destino, mes) con la fecha del primero. Los literales `autoTopUp` y `surplus` siguen en el tipo como obsoletos, pero ya no se emiten.
- Ya no se emiten `overdraft` ni `topUpNeeded` (ni `Warning.cause`): los códigos y `WarningCause` siguen en los tipos, marcados como obsoletos, para que los consumidores compilen.
- Cuenta de fondo: nuevo `accounts.fundAccountId` (activo que no sea tarjeta, del libro y distinto de `incomeAccountId`; si no, `invalidAccountsConfig` y no hay fondo). `surplusAccountId` se sigue aceptando como alias cuando no hay `fundAccountId`.
- Eliminadas (se aceptan al leer y se ignoran, nunca dan error): `operatingAccountIds`, `topUpSources`, `topUpSourcesByAccount`, `incomeBuffer`, `surplusDay`, `surplusMinBalance` y `prefundAccountIds`. Eran reglas de tesorería, no hechos: decidían a mano quién recarga a quién, cuándo y cuánto se deja de colchón, y la política única las sustituye. Si la configuración guardada tiene alguna, sale UN aviso nuevo `deprecatedConfig` con la lista de claves que hay que quitar. El esquema estricto las mantiene como campos opcionales obsoletos (cualquier valor, «Deprecated, ignored since 0.6.0»), así que escribir una configuración antigua no falla; la lectura tolerante las conserva tal cual para poder avisar.
- `operatingAccountIds` deja de ser obligatorio y desaparece de la configuración por defecto (`defaultAccountsConfig()` = `{ cards: [], nonSpendingAccountIds: [], categoryAccounts: {}, billAccounts: {} }`). Nuevo `DEPRECATED_ACCOUNT_KEYS` exportado.
- Se mantiene: cuenta de ingresos, tarjetas (con su lógica de pago y `cardDebtGrowing`), `defaultAccountId`, `nonSpendingAccountIds`, `categoryAccounts`, `billAccounts`, el `accountId` de los ítems, `holidays`, la inferencia de cuentas, `assignments`, `minBeforeIncome` y `shortBeforeIncome`, y la invariante (la suma de las filas es `balance`, `check` a 0).
- Orden de filas: cuenta de ingresos, fondo, resto de activos por nombre, tarjetas y `unassigned`.
- Revisión:
  - `deprecatedConfig` solo avisa de claves con un valor real (no de listas u objetos vacíos, que eran los valores por defecto).
  - `insufficientFunds` aclara que solo cuentan la cuenta de ingreso y el fondo («Money sitting in other accounts is not used»).
  - Las rachas que empiezan en el mismo mes o en el siguiente se agrupan en un solo aviso.

## 0.5.0

Funcionalidad nueva (ingresos en el último día hábil, reserva hasta el próximo ingreso y mínimo antes del ingreso), así que sube la minor.

- `repeat.day: 'lastBusinessDay'` en los ingresos recurrentes: cada ocurrencia cae en el último día hábil (lunes–viernes y que no esté en `holidays`) de su mes, en vez del día de `date`. Los meses del periodo se siguen contando desde el mes de `date` (cada 1/3/12 meses); `repeat.until` y la ventana desde/hasta se aplican a la fecha ya movida. Sin `day` todo sigue igual.
- `holidays` en la configuración (lista de `YYYY-MM-DD`, por defecto `[]`; días no hábiles para `lastBusinessDay`). El esquema estricto rechaza fechas inválidas; la lectura tolerante descarta las entradas inválidas una a una. Las configuraciones guardadas siguen valiendo.
- `incomeOccurrences(item, from, to, options?)` acepta `{ holidays }` como cuarto parámetro opcional (firma anterior compatible). Nuevos helpers exportados en `dates.ts`: `lastBusinessDay(month, holidays?)` y `dayOfWeek(date)`.
- Reserva hasta el próximo ingreso: la reserva de una cuenta que sirve de fuente de recargas y para el excedente (sus propias salidas y los pagos de tarjeta que salen de ella) ya no termina siempre a fin de mes: llega hasta el día anterior al próximo ingreso hacia esa misma cuenta posterior al día (si cae dentro del horizonte); si no hay, hasta fin de mes como antes. Así una cuenta de ingresos cobrada el último día hábil conserva lo que paga el mes siguiente antes del próximo sueldo y nunca se queda en negativo por el excedente o una recarga. El `incomeBuffer` sigue siendo un extra opcional del excedente. Cambia los importes solo si la cuenta recibe ingresos futuros dentro del horizonte.
- `ProjectionResult.minBeforeIncome` `{ value, date, incomeDate }` (alineado con `months`, moneda principal, redondeado): para cada mes, el saldo TOTAL mínimo (suma de todas las filas del libro, igual al saldo proyectado) antes del ingreso principal del mes, que es el mayor ingreso pendiente individual (a igualdad, el más temprano). Candidatos: el saldo de apertura del mes (el mes actual, la posición de hoy antes de los flujos de hoy) y el cierre de cada día estrictamente anterior a `incomeDate` (el mes actual, solo desde hoy). Sin ingreso ese mes, todo el mes y `incomeDate` null. `date` es el día del mínimo (null si es la apertura). También se calcula sin cuentas.
- Nuevo aviso `shortBeforeIncome` cuando `value` < 0, agregado por racha de meses negativos consecutivos: mes de inicio de la racha, `amount` el peor valor y `date` su día. El texto detalla el primer mes y, si la racha sigue, «(also in N following months, worst X on DATE)».
- La suma de las filas sigue siendo `balance` (`check` a 0); la salida no cambia salvo donde se configuran estas funciones y el campo y el aviso nuevos.
- Revisión: la ventana de la reserva solo la marca el ingreso principal de cada mes de la cuenta (el mayor). Nunca termina antes de fin de mes, y se alarga hasta el día antes del ingreso principal del mes siguiente solo si existe. Un reembolso pequeño no la acorta, y un ingreso lejano (trimestral, anual, puntual) no la estira ni bloquea recargas. La exportación marca «último día hábil».

## 0.4.1

- Arreglo: las recargas automáticas se ejecutan otra vez después del excedente del día. Una cuenta que se recarga desde la cuenta de excedente (p. ej. ABANCA solo desde Trade Republic) puede usar el excedente que llegó ese mismo día (sueldo el día 1, `surplusDay` 1 y cargos el día 1), sin un descubierto ficticio. Orden del día: ingresos, pagos de tarjeta, salidas, recargas, cortes, excedente y recargas otra vez. Los descubiertos se miden al final del día.

## 0.4.0

Funcionalidad nueva (fuentes de recarga ordenadas), así que sube la minor.

- `accounts.topUpSources` (lista ordenada de ids; cada una debe ser un activo del libro activo y que no sea tarjeta, si no `invalidAccountsConfig` y se omite): de qué cuentas toma cada cuenta operativa sus recargas, por orden, hasta cubrir lo que le falta o agotar las fuentes. Ausente: solo `incomeAccountId`, exactamente como en 0.3.0 (mismos importes, mismos avisos y mismos textos).
- `accounts.topUpSourcesByAccount` (id de cuenta destino → lista ordenada de fuentes): para esa cuenta se usan SOLO esas fuentes; las demás usan `topUpSources` (o el valor por defecto). Los ids se validan como en `topUpSources` (también la cuenta destino).
- `accounts.surplusMinBalance` (≥ 0, en la moneda de la cuenta de excedente): mínimo que conserva la cuenta de excedente cuando actúa como fuente. El `incomeBuffer` sigue valiendo solo para el traslado del excedente.
- Disponible de una fuente = `max(0, saldo − reserva − mínimo)`. La reserva (antes solo de la cuenta de ingresos) se generaliza a cualquier cuenta: sus propias salidas asignadas y los pagos de tarjeta que salen de ella, con fecha posterior al día y hasta fin de mes. Una fuente nunca se recarga a sí misma; una cuenta operativa que también es fuente sí recibe de las demás.
- Las recargas agregadas de la salida ahora son por (origen, destino, mes): cada fuente sale por separado (`reason` sigue siendo `autoTopUp`). El aviso `topUpNeeded` lista las fuentes usadas con su importe (con varias: «transfer 2000.00 EUR from Wise USD and 3092.00 EUR from Trade Republic before that day»; con una sola se mantiene el texto de antes).
- Avisos `overdraft`: `insufficientFunds` significa que ninguna fuente tenía nada disponible. Sufijos: sin `topUpSources` el de siempre; con `topUpSources`, «— not enough funds overall: no top-up source (A, B) had anything available after its own payments»; con fuentes de `topUpSourcesByAccount`, «— not enough in A (the only top-up source for X): short N EUR on FECHA», sin mencionar nunca la cuenta de ingresos. `noIncomeAccount` pasa a significar «sin fuente de recarga configurada»; el valor del código se conserva por compatibilidad.
- Las configuraciones guardadas siguen valiendo: los tres campos son opcionales en el esquema estricto y en la lectura tolerante cada uno cae por separado.

## 0.3.0

Funcionalidad nueva (cuenta de excedente), así que sube la minor.

- Cuenta de excedente en el saldo por cuenta: `accounts.surplusAccountId` (activo que no sea tarjeta, del libro y distinto de `incomeAccountId`; si no, `invalidAccountsConfig` y la función queda apagada), `accounts.surplusDay` (entero 1–31, ajustado a la longitud del mes; por defecto el último día de cada mes) y `accounts.incomeBuffer` (≥ 0, en la moneda de la cuenta de ingresos; por defecto 0). Los tres son opcionales en el esquema estricto y en la lectura tolerante cada uno cae por separado, así que las configuraciones guardadas siguen valiendo.
- Mecánica: nueva fase final del día, después de las recargas y los cortes. El día de excedente de cada mes (desde hoy, hoy incluido) se traslada de la cuenta de ingresos a la de excedente `max(0, saldo de ingresos − reserva hasta fin de mes − incomeBuffer × factor)`, la misma reserva que limita las recargas, si supera 0,005. Exige `incomeAccountId`; sin él no se hace nada.
- `ProjectedTransfer.reason` gana `'surplus'` (una transferencia por mes, sin agregar y sin aviso). La suma de las filas sigue siendo `balance` (`check` a 0). La cuenta de excedente también puede ser operativa: recibe recargas cuando le faltan fondos y el excedente a fin de mes.

## 0.2.0

Mismo código que la etiqueta v0.1.10, republicado con la versión correcta: añade funcionalidad, así que sube la minor. De aquí en adelante, funcionalidad nueva sube la minor y los arreglos el patch. Las 0.1.6–0.1.9 también añadieron funcionalidad; se dejan como están.


- Saldo por cuenta (fase 2). Reserva de la cuenta de ingresos: una recarga solo puede tomar `max(0, saldo de la cuenta de ingresos − reserva)`, donde la reserva es lo que esa cuenta aún pagará por sí misma (suscripciones, pagos, gasto variable y pagos de tarjeta asignados a ella) con fecha posterior al día de la recarga hasta fin de ese mes. Así la cuenta de ingresos no queda en negativo por las recargas. Los pagos de tarjeta futuros se estiman: `paymentOverride` del mes, o `fixedAmount`, o el extracto ya conocido (o la deuda actual si el corte aún no ha llegado).
- `accounts.nonSpendingAccountIds` (por defecto `[]`): la inferencia nunca elige esas cuentas (categorías: la mejor entre las demás; suscripciones: el cargo vinculado más reciente cuya cuenta no sea de esa lista; si no queda ninguna, `defaultAccountId`). Un id que no sea un activo del libro da `invalidAccountsConfig` (se mantiene en el conjunto).
- Las recargas en la salida (`accountBalances.transfers`) se agregan por (cuenta receptora, mes): una sola `autoTopUp` con la fecha de la primera recarga del mes y la suma en `amountPrimary`. La mecánica diaria no cambia; los pagos de tarjeta siguen uno a uno.
- `Warning.cause` opcional (`insufficientFunds` | `notOperating` | `noIncomeAccount`) en los avisos `overdraft`, decidida al abrirse la racha negativa: cuenta operativa con cuenta de ingresos → `insufficientFunds` (sufijo «— not enough funds overall: the income account (NOMBRE) had nothing available»); cuenta no operativa → `notOperating` («— not in operatingAccountIds, so no automatic top-ups»); operativa sin cuenta de ingresos → `noIncomeAccount`. La propia cuenta de ingresos no lleva causa.
- Cuentas configurables: `accounts.categoryAccounts` (categoría → cuenta) y `accounts.billAccounts` (id de suscripción → cuenta), por defecto `{}`, y `accountId` opcional en `categoryOverride` y `billAdjustment`. Suscripción: `accountId` del `billAdjustment` ganador → `billAccounts` → inferida → `defaultAccountId` → `unassigned`. Gasto variable por categoría y mes: `accountId` del `categoryOverride` que cubre el mes → `categoryAccounts` → inferida → `defaultAccountId` → `unassigned`. Pagos e ingresos no cambian. Una cuenta configurada o de ítem que no exista, esté excluida o sea de pasivo avisa `invalidAccountsConfig` (una vez por id) y pasa al siguiente candidato (las tarjetas valen como cuenta de gasto); la inferida sigue sin pasar a la cuenta por defecto si no es válida.
- `accountBalances.assignments`: una entrada por suscripción y por categoría con flujos (`kind`, `key` = id o categoría, `label`, `accountId`, `accountName`, `source` = `item` | `config` | `inferred` | `default` | `unassigned`), ordenadas por tipo y etiqueta. Si un ítem cambia la cuenta en algunos meses salen las dos (la de `item` y la base), pero solo las cuentas que de verdad usan flujos.
- Las configuraciones guardadas siguen valiendo: los tres campos nuevos de `accounts` tienen valor por defecto en el esquema estricto y en la lectura tolerante cada uno cae por separado.
- Revisión: la reserva de una tarjeta `fixed` que se paga desde la cuenta de ingreso nunca pasa de su deuda (como el pago); los campos nuevos de `accounts` son opcionales en el esquema estricto (el motor los lee con `?? []`/`?? {}`) y en la lectura tolerante se descarta entrada a entrada; el sufijo de `insufficientFunds` dice «had nothing available after its own payments this month».

## 0.1.9

- Saldo por cuenta (fase 1): `ProjectionResult.accountBalances` = `{ rows, transfers, check }`. Cada fila es una cuenta de activo activa y no excluida (mismo conjunto y fórmula que `startingBalance`) o el cajón `unassigned`, con `start`/`startPrimary`, `endOfMonth`/`endOfMonthPrimary` por mes, `minPrimary` y `minDate` (mínimo de fin de día; `null` si nunca baja del saldo inicial). Orden: cuenta de ingresos, cuentas operativas en el orden de la configuración, resto de activos por nombre, tarjetas y `unassigned` al final (se omite si todo es 0). Invariante: la suma de las filas en `endOfMonthPrimary` es `balance` al céntimo (`check[i]` = 0); el redondeo de cada fila deja como mucho unos céntimos, que van a `unassigned` si se muestra o, si no, a la fila de mayor saldo ese mes.
- Libro diario en moneda primaria desde hoy hasta el final del horizonte; solo reparte lo pendiente que ya cuenta la proyección (`values`). Suscripciones: cada ocurrencia proyectada en su fecha (las vencidas del mes, hoy) desde la cuenta del cargo más reciente con ese `billId`. Gasto variable: lo proyectado de cada categoría y mes repartido por igual entre los días (mes en curso: de hoy a fin de mes) desde la cuenta con más gasto histórico de la categoría (mismo filtro que el histórico). Pagos: `sourceAccountId`. Ingresos: `destinationAccountId`, si no `accounts.incomeAccountId`. Lo que no tiene cuenta usa `accounts.defaultAccountId`; las cuentas excluidas, inactivas, desconocidas o de pasivo van a `unassigned` (un pago con `liabilityId` sale de su `sourceAccountId`). Orden dentro del día: ingresos, pagos de tarjeta, resto de salidas, recargas.
- Configuración `accounts: { incomeAccountId?, operatingAccountIds, defaultAccountId?, cards }` (por defecto `{ operatingAccountIds: [], cards: [] }`). Las configuraciones guardadas sin `accounts` siguen valiendo (por defecto en la lectura tolerante y en el esquema estricto); en la lectura tolerante cada campo cae por separado y las tarjetas inválidas se descartan una a una.
- Tarjetas (`cards`: `accountId`, `cutDay`, `payDay`, `fromAccountId`, `rule` `statement`|`fixed`, `fixedAmount`, `paymentOverrides`): al final del día de corte, el extracto es la deuda de la tarjeta; se paga el primer `payDay` estrictamente posterior al corte (si `payDay` ≤ `cutDay`, el mes siguiente; días ajustados a la longitud del mes) como transferencia interna `fromAccountId` → tarjeta. Corte anterior a hoy con pago pendiente: deuda actual menos los retiros de la tarjeta posteriores al corte (las transferencias no se cargan: aproximación). `fixed` paga `min(fixedAmount, deuda)`; un `paymentOverride` del mes del pago sustituye el importe (los importes de la configuración van en la moneda de la tarjeta). Aviso nuevo `cardDebtGrowing` (regla `fixed`, deuda tras el pago mayor que tras el anterior; como mucho uno por tarjeta y mes). Las cuentas `ccAsset` salen como `card` aunque no estén configuradas (sin extractos) y nunca dan `overdraft`.
- Recargas automáticas: al final de cada día, cada cuenta de `operatingAccountIds` en negativo recibe de `incomeAccountId` lo que le falta (hasta el saldo positivo de esa cuenta). Aviso nuevo `topUpNeeded` por cuenta y mes (primera fecha, saldo que tendría y total, en las monedas originales). Aviso nuevo `overdraft` para cualquier activo que no sea tarjeta y siga en negativo al final de un día (primera fecha y mínimo). Aviso nuevo `invalidAccountsConfig` para cuentas de la configuración que no existen o no valen (la tarjeta se ignora; un `fromAccountId` inválido paga desde `unassigned`).
- `Warning` gana `accountId` y `date` opcionales. `computeAccountBalances` y `UNASSIGNED_ACCOUNT` exportadas.
- Avisos `overdraft`: uno por racha negativa de cada cuenta (desde que baja de 0 hasta que vuelve a ≥ 0 o hasta el fin del horizonte), no uno por mes. El control `check` solo absorbe redondeos (≤ 1 céntimo por fila); un descuadre mayor queda visible.

## 0.1.8

- Plan frente a real del mes en curso: `Row.plan` y `Row.actual` (moneda primaria, redondeados) en todas las filas de ingresos, gasto variable, suscripciones y pagos; `Section.planTotal`/`Section.actualTotal`; y `ProjectionResult.currentMonth` (`month`, `plan` y `actual` con `income`, `outflow` = variable + suscripciones + pagos, y `net`). La primera columna de `values` sigue siendo lo pendiente del mes y es lo único que usa el saldo.
- Plan: variable = importe del reemplazo que cubre el mes (con tramos) o la media si la categoría está en modo media, sin fracción del mes; suscripciones = todas las ocurrencias del mes (pagadas o no, también las de `extendsBill`) con el mismo precio que las proyectadas; pagos e ingresos = ítems fechados en el mes con cualquier estado (también `paid`) más los vencidos sin pagar que se arrastran al mes; los pagos con `range` según `rangeMode`.
- Real: movimientos del mes hasta hoy. Variable con el mismo filtro que el histórico (incluye las categorías `subscriptionOnly` sin suscripción, con plan 0); suscripciones por `billId`; pagos e ingresos solo por `paidJournals` (sin respaldo con `amount`/`paidAmount`, para no contar dos veces). Cada movimiento cuenta una sola vez: lo vinculado a un ítem no entra en variable, un journal con `billId` se queda en la suscripción y un journal vinculado a dos ítems cuenta en el primero. Un pago `partial` vencido planifica solo lo que falta.
- Filas sintéticas `other-outflows` («Other outflows», al final de pagos: retiros del mes que no cuenta ninguna otra fila, como categorías excluidas, destinos de deuda o suscripciones desconocidas o inactivas) y `other-income` («Other income», al final de ingresos: depósitos del mes no vinculados a ningún ingreso y que no vienen de una cuenta de deuda). Solo aparecen con importe distinto de 0; plan 0 y `values` a 0.
- Una ocurrencia de `extendsBill` pagada este mes cuenta como pagada.
- Pueden aparecer filas solo por plan/real (suscripción ya pagada, pago o ingreso `paid` del mes, categoría con gasto sin media), con `values` a 0 y celdas nulas.
- **Cambia lo pendiente del gasto variable en el mes en curso**: ahora es `max(plan − real, 0)` en vez de media (o reemplazo) × fracción de días que quedan. Si se ha gastado más de lo previsto queda 0; el último día del mes queda lo que falte por gastar del plan. La celda de un reemplazo conserva su marca `manual` aunque lo pendiente sea 0.

## 0.1.7

- `billAdjustment.extendsBill` (requiere `until`): proyecta las ocurrencias de la ventana `from`–`until` con la cadencia y el día de la suscripción aunque pase su `end_date` en Firefly; solo añade fechas posteriores al `end_date`. Un `extendsBill` sobre una suscripción sin `end_date` no añade nada. Caso real: Universidad Emily (7 cuotas) proyectada a los cursos 2027/28 y 2028/29 con un solo ítem.
- El importe de `billAdjustment` y de sus tramos de `schedule` admite 0 («sin cargo esa ocurrencia»); la celda existe con valor 0. Pagos e ingresos siguen exigiendo importe positivo.
- Deudas vinculadas: `projectedEndDate` considera el `until` de los `extendsBill` de la suscripción.
- La exportación a Markdown añade ` (extiende la suscripción)` al estado.

## 0.1.6

- `schedule` opcional en `billAdjustment`, `categoryOverride` e `income` (con `repeat`): importes por tramo de meses dentro de un mismo ítem, `[{ from, to?, amount }]` (en `billAdjustment` cada tramo puede llevar su `range`, sin heredar el del ítem). Gana el tramo que cubre el mes; los meses sin tramo usan `amount`. Los tramos no se solapan, caben en la ventana del ítem y el que no lleva `to` llega al final de la ventana. En `income`, `schedule` sin `repeat` es un error. Caso real: suscripción a 167,24 hasta dic-2026, 60 durante 2027 y 70 desde 2028.
- `Cell.scheduleFrom`: `from` de cada tramo aplicado en la celda, para ver qué tramo se usó.
- `scheduleEntryFor(schedule, month)` exportada; la exportación a Markdown añade ` · tramos: …` al importe (JSON sin cambios).
## 0.1.5

- `payment.liabilityId`: el pago reduce la deuda de ese pasivo (además de las suscripciones de `debtLinks`) y no forma una fila de grupo aparte. Un pasivo con solo pagos así también tiene fila. Caso real: cuotón final del Préstamo 30.
- `PAYOFF_EPSILON` pasa de 0,005 a 0,5 (moneda primaria) para absorber el redondeo entre los `pc_*` de Firefly y las conversiones propias.

## 0.1.4

- Suscripciones del mes en curso ya vencidas y sin pago vinculado: se cuentan en el mes en curso (antes desaparecían) con el aviso nuevo `overdueBill`. La fecha esperada de Firefly suele ir unos días antes del cargo real (TGSS esperada el 28, cobrada el 30).
- `categoryOverride.to`: descripción explícita en el esquema; sin `to` el reemplazo vale solo para el mes de `from`.

## 0.1.3

- Filas de series con nombre legible: parte común de las descripciones sin «cuota n/N» (`seriesLabel`, exportada).

## 0.1.2

- `ItemsDocSchema` acepta `updatedAt` nulo o ausente (Firefly guarda `''` como `null` en las preferencias) y lo normaliza a `''`.

## 0.1.1

- `fxOverrides` rule everything: for a currency with an override, Firefly's `pc_*` values are ignored and the original amount is converted with the override factor.
- Subscriptions paid in the current month: each payment is assigned to the nearest due date (tie: the earlier one); a current-month occurrence with a payment assigned counts as paid. A late payment of last month's receipt no longer cancels this month's.
- A subscription due today and not paid is projected (`>= today`, like payments).
- `pc_*` equal to 0 with a non-zero original amount is treated as null (converted with the rate).
- Exchange rates: all pages are read and the most recent is kept. New warning `staleRate` when the Firefly rate used is more than 10 days older than `today`.
- `loadProjectionData` accepts `extraItems?: Item[]` to discover currencies for scenarios.
- Null data: a subscription with a null or invalid `date` is ignored with the new warning `invalidBill` (no throw); transactions with an empty `journalId` are not used in `possiblyPaid` or `usedJournals`.

## 0.1.0

- First release: monthly cash-flow projection (`computeProjection`), data loading from Firefly III (`loadProjectionData`), items and configuration storage in preferences, items operations and export.
