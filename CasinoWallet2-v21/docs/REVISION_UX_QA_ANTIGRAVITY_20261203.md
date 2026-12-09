# Solicitud de revisión independiente — UX y Calidad

**Proyecto:** CasinoWallet2-v21 · **Fecha:** 03/12/2026

## 1. Rol y objetivo

Actúa como **UX Lead / especialista en experiencia de usuario y QA Lead** con experiencia en sistemas de operación de sala, caja y control financiero. Haz una revisión independiente del producto y de sus recorridos completos, no sólo del código o de las capturas. El objetivo es que una instalación nueva pueda configurarse, comprenderse y probarse sin instrucciones técnicas innecesarias, sin inconsistencias entre pantallas y sin errores de operación.

Lee primero `AGENTS.md` (si existe en la raíz) y `docs/METODO_PROGRAMACION.md`. Respeta la arquitectura, las páginas y componentes existentes, el CSS único, los permisos, los esquemas canónicos y las transacciones financieras. No cambies la pareja A/B seleccionada, no borres ni alteres bases existentes, no leas secretos ni exportes datos de clientes; usa fixtures sintéticas en bases temporales. **No reautorices, desconectes ni reprovisiones la Raspberry/gateway real.**

## 2. Prioridades de revisión UX

### P0 — Primer arranque y habilitación de operación

- Revisar la experiencia con fiscal y wagering sin configurar, con sólo uno configurado, con perfil fiscal en borrador/validado pero no activo, con perfil vigente y con fecha vencida.
- El aviso debe indicar claramente qué falta, quién puede solucionarlo, adónde ir y qué acciones están bloqueadas. Confirmar que las cuentas de administración y superadministración sólo presentan enlaces a tareas que realmente pueden ejecutar.
- Revisar el recorrido Configuración fiscal → guardar/validar/activar → Wagering de Balance → guardar explícitamente (incluida elección de desactivarlo) → abrir jornada/caja y operar. El sistema debe mostrar el estado real sin obligar al usuario a recargar a ciegas.
- Mantener disponibles configuración, consulta, cierres, conciliación y recuperación de operaciones anteriores. No eliminar confirmaciones esenciales ni validaciones de servidor por simplificar la interfaz.

### P0 — Fiscal, comprobantes y A/B

- Probar las tres pestañas de depósitos, devoluciones y premios. Revisar que tasas/configuración, vista previa del ticket y vista previa de B sean claras y consistentes; distinguir bruto, retenciones, importe efectivamente acreditado/pagado y obligaciones del operador.
- La configuración de referencia y los borradores son simulaciones; no deben producir movimientos ni presentarse como comprobantes fiscales reales. La operación efectiva debe usar exclusivamente el perfil vigente, y el ticket y reportes A/B deben reflejar los importes efectivamente registrados. No ocultar transacciones ni modificar retroactivamente tickets o auditoría.
- Validar el comportamiento con política comercial explícita y con importes cero, redondeo, valores límites, cancelación, reintento, premios y devolución de capital. Revisar descarga/impresión PDF 80 mm y accesibilidad de la configuración avanzada.

### P1 — Caja, promociones, reglas y campañas

- Recorrer apertura/cierre de jornada y caja, búsqueda de clientes/RFID, depósitos, devoluciones, premios, cancelaciones, reimpresión y recuperación.
- Revisar nombres, instrucciones y campos condicionales de reglas/promociones/campañas. Evitar controles irrelevantes, ambigüedad entre tramos y límites, y opciones inaccesibles. Probar borradores, estado activo, vigencias, acumulación, folios, reservas, confirmaciones, duplicados y expiraciones.
- Verificar calendario de todos los formularios: ubicación, foco, teclado, formato y fechas operativas; validaciones y mensajes de error deben estar junto al control correspondiente.
- Si falta configuración operativa, los otorgamientos monetarios nuevos deben aplazarse sin duplicar ni perder eventos; cancelaciones y vencimientos deben seguir funcionando.

### P1 — Indicadores, sala y máquinas por zona

- Revisar Clientes por máquina, Máquinas por zona y mapa 3D. Los indicadores deben ser comprensibles, útiles, deduplicados y correspondientes al filtro completo, no sólo a la página visible.
- Revisar búsqueda por cliente/máquina, agrupación por zona, filtros, paginación, alertas, detalle e historial de atención. Distinguir sesión abierta de presencia física, lecturas confirmadas/provisionales y sin verificar, desconexión y estado de sala. No inventar datos; sólo mostrar las máquinas registradas.
- Simular 300–360 equipos en laboratorio, incluyendo 90 sesiones abiertas, desconexiones, lecturas incompletas, concurrencia, reintentos e incidencias. Confirmar que el mapa y tablas mantengan rendimiento y legibilidad.

### P1 — Navegación y seguridad defensiva

- Revisar el Centro de Seguridad simplificado. Terminales e historial deben estar en sus vistas administrativas dedicadas y tarjetas en su pantalla correspondiente. No eliminar controles de identidad, autorización, trazabilidad ni protección de sesiones.
- Revisar navegación por roles, consistencia visual, rutas válidas, formularios y diálogos. Validar desde código y fixtures que se conservan los permisos y los registros de atención. No realizar intrusiones, pruebas ofensivas ni desarrollar exploits.

### P2 — Diseño transversal

- Revisar escritorio 1440 px, laptop 960 px y móvil 390 px, contraste, tamaños de texto, jerarquía, espaciado, consistencia de tablas/tarjetas, navegación por teclado, foco visible, estados vacíos/cargando/error y mensajes sin lenguaje técnico innecesario.
- Verificar no desbordamiento de página; el scroll horizontal debe quedar dentro de tablas amplias. Confirmar que no aparezcan errores `ResizeObserver`, excepciones de JavaScript ni `Not Found` en rutas válidas.
- Priorizar una interfaz simple y coherente; evitar incrementar pasos, pantallas, opciones o complejidad sin una razón operativa concreta.

## 3. Método QA y evidencia

1. Inspeccionar el estado actual del repositorio y los cambios sin sobrescribir trabajo existente. Usar `docs/METODO_PROGRAMACION.md` como contrato.
2. Ejecutar `npm run build`, `npm run check:frontend`, pruebas unitarias y regresión backend/frontend sobre bases temporales. Usar Chrome/Playwright para escenarios de navegador con fixtures aisladas.
3. Revisar pruebas existentes incluidas `backend/tests/operation-readiness.test.mjs`, `backend/tests/operation-readiness-promotions.test.mjs`, `backend/tests/demo-reset-preparation.test.mjs`, `backend/tests/qa-300-machines.test.mjs`, `tests/ui/fiscal-module.cjs`, `tests/ui/withdrawal-preview.cjs`, `tests/ui/security-page.cjs` y `tests/ui/operations-reports-browser.cjs`.
4. No asumir resultados por el nombre de una prueba. Reportar comandos reales, fecha, conteo de aprobadas/fallidas y limitaciones (simulación no equivale a hardware real). Antes de probar cambios, verificar aislamiento y no usar la A/B activa.
5. Corregir únicamente defectos reproducibles y mejoras UX de alcance claramente definido, de bajo riesgo, que preserven comportamiento, permisos, contabilidad y esquema. Documentar un plan antes de cambios amplios o sensibles, dejar los hallazgos que exijan decisión para revisión del propietario.

## 4. Entregable

Guardar `qa-results/REVISION_ANTIGRAVITY_UX_QA_20261203.md` con:

- Resumen ejecutivo (estado, riesgos y recomendación de liberar o no).
- Matriz de recorridos por rol, escenarios, resolución, resultado y evidencia.
- Hallazgos priorizados P0/P1/P2/P3, con pantalla/ruta, pasos de uso normal, resultado actual, esperado, impacto y corrección propuesta.
- Capturas comparables antes/después cuando se hagan cambios de interfaz.
- Lista exacta de archivos modificados y motivos; pruebas de regresión posteriores.
- Pendientes del propietario (incluida cualquier decisión de activación de la nueva demo o vinculación de hardware), sin ejecutar tales acciones.

**Criterio de aceptación:** cero defectos críticos de operación atribuibles a los cambios; bloqueo fiscal/wagering efectivo en el backend y claro en UX; tickets/reportes coherentes con registros reales; sin pérdida de trazabilidad; navegación usable y responsive; pruebas relevantes aprobadas; origen A/B y gateway preservados.
