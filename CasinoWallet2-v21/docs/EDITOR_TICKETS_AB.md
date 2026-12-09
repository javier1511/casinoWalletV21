# Editor de tickets A/B

## Uso

Administración → Editor de tickets A/B. El administrador selecciona Depósitos, Devoluciones o Premios, y Ticket A o B. Esto da seis configuraciones independientes de presentación. La tabla de concepto/valor muestra primero los importes automáticos del cálculo; debajo se pueden añadir, editar, quitar y reordenar hasta ocho renglones informativos de texto, con alineación izquierda o centro. No hay campos manuales para reemplazar importes, retenciones, saldos, folios o información fiscal, ni para ocultar los renglones obligatorios.

Se comprueba el formato con un importe hipotético y se descarga un PDF térmico marcado como simulación. Guardar crea un borrador; activar una versión requiere confirmación administrativa, motivo y reautenticación. La activación archiva la versión anterior de la misma combinación y afecta exclusivamente a comprobantes nuevos. El historial registra el usuario, acción y cambios. Se permite borrar borradores, no versiones utilizadas ni registros históricos.

## Integración

- Los cálculos de caja, saldo y carga de RFID/máquina permanecen en los servicios financieros. La configuración fiscal y de wagering conserva sus requisitos de preparación y vigencia.
- Al emitir una venta nueva, `digitalReceipts.service` guarda las presentaciones A/B seleccionadas en el mismo snapshot del comprobante; no modifica su cálculo. Un retiro con premio y capital usa la plantilla de premio, uno sólo de capital usa devolución, y un depósito sin retiro usa depósito. Se conservan todas las líneas de una operación mixta; pagos no clasificados conservan el formato estándar.
- `receiptPaper.js`, `Ticket.js` y el PDF consumen el mismo modelo. La proyección explícita de auditoría publica únicamente el snapshot B del comprobante, con los importes y folio reales de A. Los borradores, auditoría de plantillas y credenciales no se publican en B.
- Nuevas tablas canónicas A: `receipt_template_versions`, `receipt_template_audit`. B no requiere DDL nuevo. La migración aditiva explícita `receiptTemplateRevision.js` conserva filas previas, identidad, huellas y publicación B. El script `backend/scripts/migrar_pareja_tickets.cjs` prepara una pareja nueva por copia y sólo cambia el selector en la acción de activación, después de verificar que origen y copia no cambiaron. No se ejecuta en el arranque.

## QA

La revisión aportada por Antigravity (03/12/2026, `qa-results/REVISION_ANTIGRAVITY_UX_QA_20261203.md`) documenta 1,096 pruebas backend, 59 páginas y 13 recorridos de navegador aprobados antes de este módulo. Sus mejoras de UX, trazabilidad, fecha operativa, cancelaciones, sala y protección de operaciones se conservan. Las nuevas pruebas cubren seis combinaciones, versiones, autorización, idempotencia de ventas, reimpresión histórica, publicación de B, PDFs y migraciones. Las simulaciones de máquinas no sustituyen pruebas físicas SAS; las decisiones operativas/fiscales pendientes del informe siguen requiriendo al responsable correspondiente.
