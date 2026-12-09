# QA independiente de Codex — entrega de Antigravity
Fecha operativa de revisión: 30/11/2026
Alcance: revisión de la implementación de Antigravity, sin cambios de código ni de configuración por Codex.

## Veredicto: CONDITIONAL FAIL

Arranque y compatibilidad del esquema: PASS. No se aprueba aún para operación financiera: quedan inconsistencias funcionales comprobadas y decisiones de negocio sobre premios conservados y acumulación.

## Pruebas repetidas por Codex

| Validación | Aprobadas | Fallidas | Omitidas |
| --- | ---: | ---: | ---: |
| Backend completo (bases aisladas) | 1006 | 0 | 1 |
| Frontend | 31 | 0 | 0 |
| Casino-node simulador | 139 | 0 | 1 |
| Preparación microSD simulada | 9 | 0 | 0 |
| Total suites automáticas | 1185 | 0 | 2 |

Babel compiló 220 archivos; Webpack compiló correctamente y se verificaron 56 páginas. Las pruebas UI adicionales: diseño lealtad (escritorio/móvil) PASS, tickets de caja de 80 mm PASS (una página), vista previa de retiros PASS, transición/navegación de menú FAIL por contrato textual de campañas (la prueba no llega a completar todos los pasos posteriores).

## Pareja A/B activa

Configuración apunta a data/demo-2026-12-01T00-36-00-075Z/casino_v20.sqlite y su .audit.sqlite. Ambas huellas compatibles con los esquemas actuales; integrity_check = ok en A y B, sin faltas de claves foráneas. La pareja anterior de 27/11/2026 permanece en disco. Aún no hay usuarios, clientes ni gateways en la pareja nueva. El alta administrativa y autorización de equipos son pasos operativos, no un defecto de huella.

## Hallazgos nuevos/pendientes comprobados por Codex

### QA-CW-01 | Alta | Unificar reloj de campaña y promoción

En SQLite temporal, jornada operativa 30/11 abierta civilmente el 01/12 a las 01:00. Campaña/promoción de 17:00 a 18:00 de la misma jornada. Al evaluar a las 01:30 civil del 01/12, el reloj de campaña devuelve false mientras la disponibilidad de fondos promocionales devuelve true. Ambas rutas deben aplicar exactamente la misma interpretación de los extremos; añadir regresión en el caso de apertura tardía y cruces de medianoche. Evidencia: backend/src/loyalty/campaignPolicy.service.js (campaignEventClock), backend/src/promotions/promotionCampaign.service.js (campaignHasStarted, campaignAllowsNewFunds).

### QA-CW-02 | Alta | Rechazar fechas inexistentes en sorteos

En una base temporal, se guardó un sorteo con fecha 31/11/2026 a las 19:00. Fue aceptado y convertido silenciosamente al 01/12/2026 19:00 local (UTC 02/12 01:00). Validación de calendario real y zona horaria antes de normalizar, tanto para sorteos como para reclamación. Evidencia: backend/src/loyalty/campaignRaffle.service.js (validTime, saveRaffleConfig).

### QA-CW-03 | Media | Contrato de presentación y navegación

La prueba tests/ui/menu-transition.cjs falla en línea 239: esperaba el separador del resumen de promoción y recibió una barra vertical. Además se muestra el literal "y null" en una condición que no tiene segundo valor. Corregir la presentación y el contrato de prueba de forma consciente; repetir la prueba completa (no saltarla ni debilitar las aserciones de transición). Evidencia: frontend/campanas.js (ruleConditionText y resumen de promoción).

## Pendientes de decisión que Antigravity no cerró

- Premios bloqueados cuando se elige conservar al vencer o al cancelar: no se dispone de un flujo resuelto de disposición. Propuesta: conservar identificados, habilitar resolución administrativa con historial y no liberar dinero automáticamente sin decisión.
- Créditos redimibles agotados: confirmar si se refiere a pérdida neta de Balance o principal empleado; la implementación actual utiliza balance_machine_win, no necesariamente pérdida neta. Coin In: confirmar si incluye las otras carteras.
- Alta de roles especiales: confirmar separación de administrador operativo frente a superadmin/auditor.
- Anulación del cobro de reposición RFID: confirmar si conserva la tarjeta nueva.
- El paquete rc.12 de casino-node no representa las fuentes modificadas. Debe versionarse, empaquetarse y validarse antes de actualizar equipo real.
- La auditoría inicial difirió el cierre de ciertos estados históricos de operaciones y los triggers de auditoría de promociones; no certificar su cierre sin evidencia.

No se manipularon las bases activas, ni se ejecutaron movimientos de dinero ni pruebas sobre Raspberry. Las pruebas de interfaz usaron un laboratorio separado. No se hicieron cambios al código de Antigravity.

## Segunda revisión independiente (30/11/2026, 20:04)

- QA-CW-01: PASS en el escenario original y cuatro límites adicionales; campaña y promoción coinciden a las 01:30, 16:59:59, 17:00, 18:00 y 18:00:01.
- QA-CW-02: PASS; rechaza 31/11, 29/02 no bisiesto y reclamación inexistente, acepta fechas válidas.
- QA-CW-03: PASS; prueba completa de navegación, rellenos, guardado, edición y confirmación aprobada.
- Backend recompilado: 220 archivos, 1009 PASS, 0 FAIL, 1 SKIP.
- Frontend recompilado: 32 PASS, 0 FAIL y 56 páginas verificadas.
- Casino-node y microSD conservan los resultados anteriores, sin cambios en esta entrega.

### QA-CW-04 | Alta | Folios emitidos después del sorteo en apertura tardía

En laboratorio SQLite aislado, jornada operativa 30/11 abierta civilmente el 01/12 a la 01:00, campaña diurna 17:00–18:00 y sorteo programado civilmente el 30/11 a las 18:30. El reloj de campaña habilitó el evento del 01/12 a las 17:05 (según la corrección anterior), pero se emitió un ticket con un folio para el sorteo del día anterior. El ticket conserva la ventana de acumulación 30/11 17:00–18:00 y la fecha de emisión del 01/12. Evidencia: qa-results/qa-codex-antigravity-retest-raffle-rollover.log.

La elegibilidad temporal y los horarios efectivos del sorteo deben ser coherentes con los mismos extremos de la jornada. No emitir automáticamente folios para un sorteo ya iniciado, ni mover silenciosamente horarios de premios configurados. Ante incompatibilidad, informar el estado y preservar el hecho operativo para revisión autorizada. Validar también cola diferida que se despacha después del primer sorteo. Agregar regresiones en laboratorio y confirmar que una campaña con sorteo posterior a la ventana efectiva sigue emitiendo normalmente. Se mantiene CONDITIONAL FAIL para la funcionalidad de sorteos hasta corregir este caso.

## Tercera revisión independiente (30/11/2026, 20:20)

**Veredicto de correcciones QA-CW-01 a QA-CW-04: PASS.**

- Rechazo de nueva configuración incompatible con apertura tardía: PASS.
- Configuración previa que se vuelve incompatible: ningún folio y evento retenido para revisión: PASS.
- Campaña con sorteo posterior a ventana efectiva: emisión normal, snapshot con inicio/fin reales: PASS.
- Texto del ticket: fecha civil efectiva correcta, horario de premios conservado: PASS.
- Evento despachado al comenzar el sorteo: ningún folio, evidencia de revisión: PASS.
- Evidencia: A conserva detalle; la proyección B conserva los tres resultados, su tipo, motivo y campaña. No publica información personal del ticket. La ampliación de detalle de revisión en B puede definirse si se necesita como reporte específico.
- Backend: compilación correcta, 1010 pruebas aprobadas, 0 fallidas, 1 omitida en ejecución completa repetida.
- Frontend: 33 aprobadas, 0 fallidas; build, 56 páginas y prueba completa de navegación PASS.
- Casino-node: 139 aprobadas, 0 fallidas, 1 omitida en la revisión anterior sin cambios de código posteriores.
- MicroSD: 9 aprobadas, 0 fallidas en la revisión anterior sin cambios de código posteriores.
- A/B: huellas coinciden, integrity_check correcto en ambas, sin violaciones de claves foráneas.

Se mantienen las decisiones de negocio pendientes y el empaquetado del dispositivo antes de aprobar uso financiero real. Codex no realizó cambios de implementación.
