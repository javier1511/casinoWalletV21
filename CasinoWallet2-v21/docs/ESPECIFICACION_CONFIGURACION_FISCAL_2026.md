# Solicitud a Antigravity: configuración fiscal y comprobantes automáticos

## Objetivo

Integrar en CasinoWallet2 una configuración fiscal centralizada para establecimientos físicos, inicialmente Tamaulipas, con vigencias y trazabilidad. Conservar en A el importe bruto realmente recibido o pagado, el saldo acreditado y los asientos fiscales reales por separado. B debe publicar los mismos movimientos y desglose fiscal registrados en A; un reporte puede agruparlos de otra manera, pero nunca cambiar importes, omitir hechos declarables ni inventar retenciones. Los tickets se generan automáticamente de estos asientos. No crear un diseñador manual de tickets ni reportes.

**Editor de presentación aprobado (03/12/2026):** se permiten plantillas A/B por tipo de operación, compuestas por renglones de texto adicionales de concepto y valor, con orden y alineación editables. Los renglones de importes y fiscalidad permanecen automáticos y no se pueden sustituir u ocultar. El editor presenta una simulación marcada, guarda borradores y activa versiones explícitamente; las plantillas no son un mecanismo de cambio de saldos ni de reportes financieros.

## Menú

Administración → Configuración fiscal. La interfaz principal acordada usa **tres pestañas: Depósitos, Devoluciones y Premios**, con una barra compacta de perfil y vigencia. Cada pestaña presenta tres columnas: configuración manual de tasas/importe de prueba, ticket automático y vista previa de los mismos importes en Base B. La simulación no registra ni publica movimientos. Los impuestos propios del operador tienen tasas editables y un simulador separado con importes hipotéticos del periodo; su resultado es una estimación y nunca sustituye la conciliación de las operaciones realmente registradas. El historial y la política comercial son independientes; la validación documentada y la reautenticación se solicitan en la activación. No se muestran formularios para crear conceptos técnicos ni registrar disminuciones en el flujo de las tres pestañas.

Los siguientes requisitos son funcionalidades del módulo (no entradas independientes de navegación):

1. Perfiles fiscales: nombre, entidad, fecha de inicio/fin, estado borrador/activo/archivado y versión.
2. Impuestos y retenciones: configurar los conceptos de la tabla, base gravable legal, tasa, responsable del pago y momento de causación; distinguir impuestos del cliente y del operador.
3. Disminuciones fiscales: únicamente deducciones/acreditamientos legalmente procedentes, documentados y aprobados; no aplicarlos mediante exclusión de operaciones o alteración de reportes.
4. Simulador fiscal: ingresar importes hipotéticos y visualizar desglose, saldos, obligaciones y vista previa de ticket; no crea ventas, impuestos causados ni movimientos en A/B. Los ejemplos se identifican como simulaciones no válidas como comprobantes.
5. Historial de configuraciones: actor, fecha, motivo, valores anteriores/nuevos, vigencias y estados. Permitir eliminar borradores no utilizados; una versión aplicada a operaciones sólo puede archivarse y conservarse para reimpresión y fiscalización.
6. Política comercial de acreditación: apartado independiente de impuestos y retenciones. Configurar la reserva comercial real (incluida una opción sin reserva comercial), su base y vigencia. No debe desactivar ni modificar impuestos legalmente debidos; el resultado real debe conciliar efectivo, saldo acreditado y obligaciones fiscales. Cualquier financiación del operador sólo se admite cuando haya tratamiento fiscal validado y un asiento real que la respalde. Mostrar cuánto afecta la reserva al saldo antes de confirmar.

## Perfil inicial de referencia (sujeto a validación fiscal)

| Concepto | Tasa inicial | Aplicación |
|---|---:|---|
| Estatal por participación en apuestas | 10% | Depósitos/recargas destinados a apostar, según hecho y base legales |
| ISR federal | 1% | Premios, según la base legal aplicable |
| Estatal sobre premios | 6% | Premios de juegos con apuestas |
| Estatal sobre juegos con apuestas | 6% | Obligación propia del operador, según su base legal |
| IEPS federal | 50% | Base gravable del operador de juegos con apuestas |

Referencias para revisión con el responsable fiscal: [Ley de Hacienda del Estado de Tamaulipas](https://www.congresotamaulipas.gob.mx/Parlamentario/Archivos/Leyes/Ley%20de%20Hacienda%2012-feb-2026-2.pdf), especialmente artículos 24 Bis a 24 Septies; [Ley del ISR](https://www.diputados.gob.mx/LeyesBiblio/pdf/LISR.pdf), arts. 137–139; [Ley del IEPS](https://www.diputados.gob.mx/LeyesBiblio/pdf_mov/Ley_del_Impuesto_Especial_sobre_Produccion_y_Servicios.pdf). Revisar vigencias, bases, posibles acreditamientos, reglas de retiro total en Tamaulipas y requisitos de comprobantes. No activar automáticamente tasas sin validación administrativa y fiscal. Los gravámenes propios del operador no se muestran como retenciones del cliente.

Para el perfil de referencia de Tamaulipas, el art. 24 Ter, fracción II de la [ley estatal compilada al 12 de febrero de 2026](https://www.congresotamaulipas.gob.mx/Parlamentario/Archivos/Leyes/Ley%20de%20Hacienda%2012-feb-2026-2-1.pdf) exige retiro total. El art. 24 Sexies distingue la retención causada que no se devuelve del capital disponible que se reintegra. La fracción I del art. 24 Ter considera también beneficios promocionales en el monto apostado y requiere registro de las devoluciones. Por tanto, antes de usar los cálculos periódicos como declaración fiscal se debe conciliar la base completa conforme a dichos conceptos y a la Ley del IEPS; un ejemplo manual de recargas menos pagos no certifica por sí solo la obligación definitiva. Las tasas iniciales son referencias editables en una nueva versión documentada, no autorizaciones automáticas para modificar una obligación legal.

## Reglas funcionales

- A es la fuente de verdad: guardar importe bruto, importe realmente acreditado/entregado, base por concepto, impuesto causado, retención realmente efectuada o importe realmente asumido por el operador cuando sea legalmente procedente, neto, versión del perfil fiscal, folio y actor. Conciliar saldo, efectivo, obligaciones y contabilidad; no afirmar que el cliente pagó un impuesto que no pagó.
- Configurar el cálculo del impuesto por concepto y vigencia, no parámetros arbitrarios que cambien de forma retroactiva una venta ni el ticket. Usar enteros de centavos y redondeo determinado y probado. Recalcular/validar dentro de la transacción de venta y conservar el resultado persistido.
- B utiliza la proyección explícita de auditoría de A para reportes diarios/mensuales, conciliación de caja, recargas, premios, impuestos retenidos, impuestos asumidos por el operador, obligaciones y ajustes debidamente documentados. Verificar paridad financiera y folios con A; distinguir presentación de datos y clasificación contable de cualquier modificación de importes.
- El ticket de caja y PDF se componen automáticamente del desglose persistido; reimpresiones conservan la versión y valores originales. Identificar base, concepto, tasa, importe realmente retenido, neto y forma de pago. Incluir los datos obligatorios según el tipo de comprobante. No emitir como fiscal una simple simulación ni sustituir un CFDI cuando corresponda.
- Separar los cálculos de obligaciones propias del operador en reportes de periodo, sin trasladarlos indebidamente al saldo del cliente. No confundir la reserva comercial actualmente usada en `saleDeposit.service.js` con un impuesto legal.
- La política comercial actual calcula el 10% de reserva sobre una base interna del 75% (importe efectivo de reserva del 7.5% del bruto). Antes de reemplazarla, revisar la vista previa en `frontend/ventas.js`, creación/cancelación de venta, ledger de carteras, desglose de depósito, tickets históricos, retiros, reportes A/B y acumulaciones de promoción/puntos/wagering. Estos últimos ya usan el bruto en las operaciones nuevas; no cambiar su semántica ni recalcular históricos. La vista previa debe consultar el cálculo autorizado del servidor y la venta validar su versión dentro de la transacción. Las etiquetas comerciales no deben afirmar un impuesto inexistente; conservar comprobantes históricos y corregir las etiquetas para operaciones nuevas.
- Los movimientos históricos, sus comprobantes y sus reportes no deben reescribirse. Ajustes legítimos deben tener asiento compensatorio y huella, no borrar operaciones financieras. La gestión de datos personales respeta retención y trazabilidad legal.

## Ejemplos de vista previa para demostrar la interfaz

Los siguientes importes son ficticios y sólo ilustran la interfaz, suponiendo que las bases indicadas fueron validadas. Mostrar una marca visible **SIMULACIÓN — NO VÁLIDO COMO COMPROBANTE** en pantalla, PDF e impresión de prueba.

Ejemplo específico del simulador de acreditación, sin reserva comercial y sin cálculo fiscal de una operación real:

```text
           CASINOWALLET2 · DEMO
       SIMULACIÓN — SIN VALIDEZ FISCAL
              RECARGA DE SALDO
Importe recibido (simulado)      $100.00
Reserva comercial (0%)            $0.00
Saldo acreditado (simulado)      $100.00
Impuestos: no calculados en esta simulación
       NO REPRESENTA UNA OPERACIÓN REAL
```

```text
                CASINO WALLET 2
        SIMULACIÓN — SIN VALIDEZ FISCAL
              RECARGA / DEPÓSITO
Folio prueba: SIM-00001
Importe bruto recibido        $1,000.00
Base ilustrativa              $1,000.00
Participación estatal (10%)     $100.00
Saldo acreditado                $900.00
Perfil: Tamaulipas 2026 · ejemplo
```

```text
                CASINO WALLET 2
        SIMULACIÓN — SIN VALIDEZ FISCAL
              PAGO DE PREMIO
Folio prueba: SIM-00002
Premio gravable ilustrativo   $5,000.00
ISR federal (1%)                 $50.00
Impuesto estatal (6%)           $300.00
Total retenciones               $350.00
Importe neto a pagar          $4,650.00
Perfil: Tamaulipas 2026 · ejemplo
```

## Implementación y controles

- Revisar primero `AGENTS.md`, `docs/METODO_PROGRAMACION.md`, `docs/ANALISIS_TICKETS_2026-11-27.md`, `saleDeposit.service.js`, `withdrawalAccounting.service.js`, `digitalReceipts.service.js`, `receiptPaper.js`, `salesReport.repository.js`, `auditReportProjection.js` y las pruebas existentes.
- Respetar las capas del proyecto y el esquema definitivo A en `backend/src/database/schema.sql`; actualizar explícitamente el contrato/proyección de B. No ejecutar DDL operativo, no desactivar verificaciones de huellas y no reemplazar la pareja A/B de demo sin autorización expresa. Preparar migración explícita cuando sea necesaria y probarla en copias aisladas.
- Mantener permisos administrativos, bitácora, aprobación y fecha efectiva. No habilitar dos versiones activas superpuestas para la misma plaza. Validar tipo de evento, base no negativa, tasas y resultado; en caso de duda de procedencia no asumir impuesto cero ni generar un comprobante falso: solicitar conciliación/validación.
- Probar depósitos, premios, devolución de capital, cargas, anulaciones legítimas, cambio de vigencia, reimpresión, redondeo al centavo, impuesto realmente retenido/asumido (cuando proceda), obligación de operador, simulación sin escrituras, perfiles y permisos, sincronización A/B, escenarios concurrentes y contratos de esquemas. Revisar las reglas legales específicas de retiro antes de habilitar operaciones de esa plaza.
- Entregar implementación completa y pruebas aisladas, sin modificar la base de datos real. Mostrar capturas o ejemplos del formulario de impuestos, simulador y vista previa térmica de ticket y el reporte fiscal B correspondiente a los mismos casos de prueba. Informar qué partes requieren revisión fiscal antes de activar el perfil.

## Criterio de aceptación

Un cambio autorizado de tasa/vigencia afecta las operaciones futuras y su ticket automático; A registra los hechos brutos y fiscales reales, B refleja los mismos hechos y las reimpresiones históricas no cambian. El simulador demuestra el resultado sin afectar ninguna base operativa.
