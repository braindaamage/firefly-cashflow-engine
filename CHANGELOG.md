# Changelog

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
