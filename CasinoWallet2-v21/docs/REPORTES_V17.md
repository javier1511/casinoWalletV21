# Reportes de promociones y reglas · v17

## Movimientos promocionales

`GET /api/promotions/clients/reportByDate?startDate=AAAA-MM-DD&endDate=AAAA-MM-DD` acepta hasta 31 días operativos inclusivos. Devuelve `rows`, `totals`, `currentBalances`, `generatedAt` y `note`. Ya no devuelve el arreglo antiguo agrupado por fecha de activación y nombre.

Cada fila agrupa por `business_date` y `promotion_id`; dos nombres iguales no se mezclan. Los campos terminados en `_cents` son enteros. El frontend divide entre 100 para mostrar/exportar, sin quitar centavos.

| Campo | Significado |
|---|---|
| reserved_cents | Beneficios reservados por una regla en el periodo, incluyendo los que después se asignaron |
| assigned_cents | Capital asignado a clientes en el periodo |
| activated_cents | Capital activado por primera vez en el periodo |
| wagered_cents | Incremento del capital promocional aplicado al requisito de juego |
| replayed_cents | Ganancias bloqueadas vueltas a apostar |
| won_cents | Premios promocionales reconocidos |
| released_cents | Ganancias liberadas conforme a la política de la promoción |
| capital_expired_cents | Capital pendiente que venció |
| winnings_expired_cents | Ganancias bloqueadas o retirables sujetas al vencimiento que se cancelaron |
| cancelled_cents | Principal que tenía la asignación al cancelarla administrativamente |

**Las tres primeras columnas son etapas del mismo beneficio. No se suman entre sí.** Los saldos tampoco se suman a movimientos. Una reserva confirmada después conserva su fecha de reserva, mientras que la asignación tiene su propio día operativo.

Los disparadores registran deltas en la misma transacción del cambio: repetir el mismo contador no agrega un movimiento y un rollback revierte ambos. Una conciliación que utiliza el contexto operativo de una sesión registra esa jornada; por ello un reporte anterior puede incorporar una conciliación tardía. No es un cierre contable congelado ni un registro por giro de la máquina.

`currentBalances` es una fotografía al consultar de todas las asignaciones de cada campaña presente en el reporte. El importe retirable corresponde al registrado en las asignaciones; no sustituye el estado general de la cartera del cliente. Se conserva fuera de los totales históricos y se muestra en popup.

## Reglas creadas

`GET /api/rules/created-report` requiere `startDate` y `endDate` de creación operativa, hasta 366 días inclusivos. Acepta `search` (nombre/ID), `event`, `campaignId`, `status` (`active`, `inactive`, `archived`), `page` y `pageSize` (máximo 100).

`GET /api/rules/created-report/:ruleId` devuelve la configuración completa y campañas asociadas, incluidas reglas archivadas. Las fechas civiles y horas de registro se conservan aparte de `created_business_date`.

`GET /api/rules/created-report/:ruleId/executions` requiere otro rango `startDate`/`endDate`: consulta el día operativo de cada evaluación, no la creación. Expone los valores comparados, resultado y acciones. Una evaluación cumplida puede reservar, asignar o no entregar por límite; el popup distingue esas etapas. La evidencia describe el resultado en ese momento, no el estado actual de una reserva.

Estas rutas conservan autenticación y roles de Reglas: administrador/moderador. Consultarlas no ejecuta reglas ni modifica saldos. El Excel del reporte de creación corresponde a la página visible y lo indica el botón.

El límite de beneficios se comparte por cliente y campaña dentro del periodo configurado. Crear una regla no vuelve a ejecutar eventos anteriores; elegir todo el día operativo sí permite consultar el acumulado de esa jornada cuando llegue un evento nuevo.
