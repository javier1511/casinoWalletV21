# Revisión de comprobantes de pago y caja

Se revisaron visualmente los cinco PDF de referencia del Casino Centenario (seis operaciones) y el comprobante anterior de Casino Diamante. Los importes son MXN. Se omitieron los datos de identificación personal del análisis de operación.

## Importes de los comprobantes

| Fecha | Saldo inicial | Devolución | Premio | Federal | Estatal | Pago impreso |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 27/01/2026 | $48,620.50 | $48,620.50 | $0.00 | $0.00 | $0.00 | $48,620.50 |
| 26/10/2025 | $30,161.24 | $30,161.24 | $0.00 | $0.00 | $0.00 | $30,161.24 |
| 14/01/2026 (primera operación) | $492.40 | $492.40 | $0.00 | $0.00 | $0.00 | $492.40 |
| 14/01/2026 (segunda operación) | $258,793.50 | $175.10 | $258,618.40 | $2,586.18 | $15,517.10 | $240,690.21 |
| 24/12/2025 | $80,685.81 | $26,414.05 | $54,271.76 | $542.72 | $3,256.31 | $76,886.79 |
| 12/10/2025 | $286,028.95 | $15,700.00 | $270,328.95 | $2,703.29 | $16,219.74 | $267,105.92 |
| **Total** | **$704,782.40** | **$121,563.29** | **$583,219.11** | **$5,832.19** | **$34,993.15** | **$663,957.06** |

Los seis comprobantes muestran saldo final y no redimible cancelado de $0. El saldo inicial coincide con la suma de devolución y premio. En las devoluciones completas ambos impuestos son cero. En los pagos mixtos las retenciones impresas corresponden a 1% federal y 6% estatal del premio. Se trata de tasas observadas en estos comprobantes de referencia, no de una validación normativa para otras plazas o fechas.

## Redondeo

El sistema conserva cada impuesto redondeado a centavos y calcula el neto a partir de los importes efectivamente mostrados. Dos referencias presentan una diferencia de centavo (probablemente por redondear el total con mayor precisión interna). El pago del 14/01 de $240,690.21 sería $240,690.22 con la suma de retenciones impresas; el del 24/12 de $76,886.79 sería $76,886.78. Las diferencias se compensan en el total de los seis casos. CasinoWallet conserva el cuadre exacto por operación, sin ajustar un impuesto para compensar una diferencia de centavo. Los valores originales de comprobantes históricos se conservan.

## Medios de pago y efectivo en caja

Dos pagos indican explícitamente una combinación de efectivo y cheque de $200,000. El 12/10 se entregaron $67,105.92 en efectivo y $200,000 en cheque; el 14/01 se entregaron $40,690.21 en efectivo y $200,000 en cheque. Los otros comprobantes no identifican el medio en su sección visible.

Cuando se utilizan cheques, el método actual de cálculo de `enCaja` necesita identificar cuánto se entregó físicamente en efectivo. El cheque debe formar parte del retiro total y del resultado de ventas, pero debe aparecer por separado en la conciliación de medios de pago. Los dos ejemplos contabilizan $400,000 en cheques; restarlos del efectivo produciría una discrepancia equivalente. Queda pendiente una decisión de negocio sobre el registro de cheque u otros medios de salida para introducir un desglose contable completo.

## Comprobantes de CasinoWallet

Los retiros clasificados muestran los folios de origen, depósito bruto, capital retirable acreditado, saldo a pagar, devolución, premio gravable, importe de cada impuesto, total de retenciones, total pagado y saldo final comprobado. Los retiros antiguos sin evidencia de clasificación se identifican como pendientes de desglose. Los archivos contienen el importe registrado en la operación, y las copias de auditoría pueden recuperar el desglose fiscal y el origen únicamente si existe un asiento persistido.

### Criterio de identificación propuesto e implementado

El último retiro total confirmado o una pérdida total acreditada por una sesión conciliada delimita el ciclo. Se acumulan los depósitos activos verificados posteriores a ese cierre, junto con el depósito de la misma operación si corresponde. El depósito bruto se conserva como dato de origen. Para la devolución se usa el capital acreditado retirable, excluyendo los importes reservados y los créditos solamente jugables. Al cerrar el ciclo, la devolución equivale al menor importe entre ese capital y el monto bruto que se paga. El excedente se clasifica como premio gravable. Las retenciones se calculan individualmente sobre el premio, con el redondeo por centavo descrito arriba. Un retiro cuya procedencia no se puede verificar requiere conciliación antes de registrarse.

### Retiro de premio y continuación de juego

Cuando hay premio disponible, el operador selecciona **Sólo premio (seguir jugando)** y captura el importe bruto del premio que se pagará. El capital de origen permanece en las carteras del cliente. Cada pago conserva su propio folio, retención federal, retención estatal, neto y saldo posterior. Los pagos anteriores se consultan como historial del ciclo. El premio ya pagado se descontó del saldo bruto en la operación original y sus retenciones se presentan por separado en los comprobantes siguientes.

Con depósito recibido de $1,000, capital retirable de $925 y saldo de $1,500, se pueden pagar $300 de premio (neto $279), después $275 de premio (neto $255.75) y finalmente devolver $925 de capital con retención cero. Si se continúa jugando y se genera otro premio, se calcula sobre el premio disponible al nuevo retiro. El saldo agotado en una sesión conciliada cierra el ciclo. Un saldo temporalmente cargado a la máquina no acredita una pérdida.

Los reportes suman las retenciones de cada pago una sola vez. Los importes de depósitos de origen se incorporan como referencias del ciclo sin repetir el mismo depósito al pagar varias partes de un premio.

### Depósitos y wagering

El criterio comercial de reglas, campañas, promociones y nuevas acumulaciones de puntos considera el importe bruto recibido. Un depósito de $100 cuenta como $100 aunque la política de reserva acredite $92.50 a Balance. Cada requisito de wagering nuevo conserva el folio, el importe original, el multiplicador vigente al registrarlo, el importe requerido y las apuestas de Balance conciliadas aplicadas. La conciliación consume primero el requisito pendiente más antiguo elegible. Si se deposita durante una sesión y sólo existe el Coin In agregado de ese cierre, el nuevo depósito recibe avance desde sesiones posteriores para evitar atribuirle juego anterior. Cuando hay un retiro total o pérdida total de Balance confirmada, el requisito de esos depósitos termina. Los depósitos posteriores conservan su propia condición y los requisitos históricos conservan la base originalmente registrada.

Ejemplo de caja. Un cliente deposita $1,000, se le acreditan $925 retirables y posteriormente termina su juego con saldo de $1,500. El retiro presenta devolución de $925, premio de $575, retención federal de $5.75, retención estatal de $34.50 y pago neto de $1,459.75. Si termina con $400, la devolución es $400 y las retenciones son $0.

En Ventas se puede consultar el cálculo fiscal antes de confirmar. El asiento se vuelve a calcular dentro de la transacción de venta. Si cambian los importes o el historial utilizados en la consulta, se exige una nueva confirmación. Los campos de origen se guardan como información del retiro para trazabilidad y los reportes los presentan como referencias del ciclo, sin sumarlos a las ventas del día.

El formato de impresión térmica utiliza 80 mm de ancho con altura calculada según el contenido, márgenes verticales pequeños, tipografía legible y encabezado compacto. El PDF descargable sigue la misma información contable y ajusta la longitud a su contenido.
