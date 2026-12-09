# Análisis de campañas, fondo de caja y reportes

## Campañas: diagnóstico del 26 de noviembre de 2026

Se revisaron las campañas, sus segmentos CRM, reglas, promociones, auditorías de evaluación y el día operativo de la base A en modo de lectura.

| Elemento | Hallazgo |
| --- | --- |
| Día operativo abierto | 2026-11-25 |
| Campaña #2 `test100` | Activa, segmento `test`, promoción #3 `1003`, regla #1 |
| Campaña #3 `test1003` | Activa, todos los clientes, promoción #3 `1003`, regla #1 |
| Regla #1 `test100` | Evento de depósito, monto estrictamente mayor a $100; entrega la promoción #1 `test100` |
| Promoción #1 | Vigente a partir del 26 de noviembre |
| Promoción #3 | Vigente a partir del 25 de noviembre |
| Evaluaciones recientes | Depósito de $100, condición `> 100` no cumplida; también se observó exclusión por público o periodo |

Una campaña activa no entrega una promoción por sí sola. Una regla activa debe recibir el evento, cumplir importe, audiencia, vigencia y demás requisitos de entrega. Las fechas se comparan contra el día operativo, no contra el reloj de la computadora. Los puntos son un flujo independiente de las promociones.

## Flujo actualizado el 27 de noviembre de 2026

Las reglas nuevas definen las condiciones de elegibilidad, el evento y la frecuencia. En Campañas se seleccionan el público CRM, las reglas y las promociones. Las promociones conservan su importe, su estado, la modalidad de entrega y su vigencia. Las promociones vinculadas a campañas tienen prioridad sobre los destinos históricos guardados en reglas anteriores.

1. Crear una promoción activa con vigencia y modalidad de entrega automática por campaña o con confirmación del operador.
2. Crear una regla activa con condiciones. Por ejemplo, depósito mayor o igual a $100. Una regla sin acciones queda disponible para vincularla a una campaña.
3. Crear o actualizar una campaña activa con sus fechas operativas, segmento opcional, reglas y promociones. Sin segmentos aplica a todos los clientes. Los segmentos seleccionados se combinan por pertenencia a cualquiera de ellos. Cada regla se evalúa en su evento y todas sus condiciones deben cumplirse.
4. Registrar un evento nuevo que cumpla las condiciones y consultar la última evaluación y las entregas o reservas en la campaña. El mismo evento y promoción se identifican una sola vez aunque califiquen varias campañas. Las promociones diferentes conservan sus respectivas validaciones.

En la base consultada, el depósito de $200 del día operativo 25 sí superó la condición de la regla #1, pero se rechazó con `CAMPAIGN_PROMOTION_MISMATCH` debido al destino histórico #1. Las campañas #2 y #3 tienen seleccionada la promoción #3. El motor actualizado toma la selección de la campaña, por lo que la promoción #3 es la candidata para eventos nuevos que cumplan la regla. El umbral de la regla existente sigue siendo > $100; para incluir exactamente $100 debe configurarse una nueva regla con >= $100 y vincularla en la campaña. Los movimientos registrados anteriormente conservan sus resultados.

La ejecución del conjunto de pruebas también reveló que el Coin In de una sesión recuperada podía quedar fuera de la evaluación por una actualización de metadatos hecha después de generar el evento de cierre. Se corrigió la lectura para usar el evento de cierre confirmado, identificado por la sesión y su fecha de creación. Se conserva el límite de hechos anteriores al evento evaluado y no se acredita juego sin cierre conciliado.

## Fondo de caja

El fondo es dinero disponible para operar la caja; no es un depósito de un cliente, una venta ni un premio. Desde Ventas, con día operativo y sesión de cajero abiertos, se captura el importe y se pulsa **Registrar fondo**, sin seleccionar cliente.

La nueva tabla `cashier_fund_movements` registra folio, fecha operativa, sesión de caja, usuario, importe en centavos y fecha de creación. La clave de solicitud evita duplicar un fondo si se pierde la respuesta. El registro no genera saldo de jugador, puntos ni eventos de depósito. Se conserva el historial de los fondos registrados anteriormente dentro de ventas, si existen. El flujo registra entradas de fondo; no incluye salidas ni anulaciones de fondo independientes.

API: `GET /api/cashier/funds?cashierSessionId=...` y `POST /api/cashier/funds`, con sesión autenticada. El inventario de API incluye los nuevos endpoints.

## Cálculo de reportes

| Concepto | Fórmula / significado |
| --- | --- |
| Fondo | Fondo histórico de ventas activas + movimientos nuevos de fondo |
| Ventas | Efectivo + tarjeta + dólares convertidos a MXN |
| Resultado neto de ventas (`netwin`) | Ventas + reposición de tarjetas − pagos brutos − jackpots brutos |
| Retenciones | Impuesto federal + estatal retenido en el pago |
| Efectivo en caja (`enCaja`) | Fondo + efectivo + dólares convertidos a MXN + reposición − pagos brutos − jackpots brutos + retenciones |

El saldo de caja no suma los cobros por tarjeta. El fondo no se resta ni se suma al resultado neto de ventas. El resultado de ventas es distinto del win calculado por contadores SAS. Cuando solamente se registra un fondo, debe existir una fila con fondo y efectivo en caja, aun si no hay ventas.

Ejemplo sin retenciones: fondo $1,000, efectivo $500, tarjeta $300, pago $200. Ventas $800; efectivo en caja $1,300; resultado neto de ventas $600.

Las agregaciones diarias, mensuales, por cajero y saldo por fecha incluyen este registro. La proyección de reportes de B incorpora la tabla sin publicar la clave de idempotencia y utiliza las mismas fórmulas que A. Se conservan exclusivamente las bases A y B; las pruebas usan bases temporales aisladas.

## Hallazgo de permisos

La revisión de contratos HTTP detectó que se había retirado el control de acceso de registro de empleados. Se restituyó el requisito original de sesión autenticada con rol administrador. No se modificaron usuarios existentes.
