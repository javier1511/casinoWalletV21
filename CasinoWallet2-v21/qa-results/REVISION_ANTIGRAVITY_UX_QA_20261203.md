# Revisión Independiente UX y QA — CasinoWallet2-v21

- **Fecha de ejecución:** 03/12/2026
- **Rol:** UX Lead & QA Lead independientes
- **Alcance ejecutado:** `docs/REVISION_UX_QA_ANTIGRAVITY_20261203.md` (P0, P1 y P2 completos), conforme a `docs/METODO_PROGRAMACION.md` y `AGENTS.md`
- **Entorno de pruebas:** Laboratorio 100 % aislado (`CASINO_FINANCIAL_TEST=1`, bases SQLite temporales en `os.tmpdir()`, puerto efímero `0`, Google Chrome vía Playwright). Ninguna base A/B real, configuración activa ni gateway/Raspberry físico fue modificado.

---

## 1. Resumen ejecutivo

### Estado general
**Aprobado para liberación en laboratorio aislado con correcciones P0/P1/P2 aplicadas y verificadas (100 % de suites en verde).** La liberación operativa en sala real queda **condicionada** únicamente a las decisiones y validaciones que pertenecen al propietario (activación de pareja A/B real/demo, validación fiscal/contable de tasas reales y pruebas con Raspberry Pi / máquinas SAS físicas).

Durante la revisión independiente sobre recorridos reales en navegador se detectaron y corrigieron **3 fallos P0 bloqueantes** (incluida la **imposibilidad total de cancelar ventas desde la interfaz de `transacciones.html`** por envío de fecha `DD/MM/YYYY` frente a validación `YYYY-MM-DD`), **7 fallos P1** (incluida trazabilidad `NULL` de `actor_id` / `created_by` / `revoked_by` en acciones de seguridad HTTP y estados obsoletos sin refresco en `dias.html`, `cashiersSessions.html`, `campanas.html` y `rules.html`) y **2 bloques P2** (cortes de cifras monetarias y palabras en móvil 390 px, separación de botones en modales, contraste en encabezados de fecha/hora y zona horaria de México en `reporteFiscal.js`). Asimismo se verificó en navegador la corrección paralela en el workspace para alinear la reserva por defecto del simulador fiscal (`0 %`) con la operación real (`P0-04`).

### Indicadores finales post-corrección (03/12/2026)
| Capa de verificación | Resultado | Detalle |
|---|---|---|
| Compilación completa (`npm run build`) | **OK** | 235 archivos backend (Babel) + 59 páginas frontend (Webpack 5) |
| Integridad HTML/referencias (`npm run check:frontend`) | **OK** | 59/59 páginas verificadas |
| Pruebas unitarias frontend (`frontend/tests/*.test.cjs`) | **53 / 53** | 0 fallidas (incluye nueva regresión `QA-20261203`) |
| Suite completa backend (`npm --prefix backend run test:all`) | **1,096 / 1,096** | 0 fallidas en 132.3 s (incluye nueva regresión de trazabilidad HTTP y carga de 300 máquinas) |
| Pruebas UI en navegador real (Playwright Chrome) | **13 / 13** | 0 fallidas (subió de 11/13 en línea base a 13/13) |
| Pruebas DOM / JSDOM (`tests/ui`) | **6 / 6** | 0 fallidas |
| Auditoría independiente en navegador (6 roles + 330 máquinas) | **OK** | 0 enlaces rotos, 0 redirecciones indebidas, 0 desbordes horizontales (`1440`/`960`/`390`), 0 errores JS / `ResizeObserver` |

### Integridad de guardrails (verificada antes y después)
- `backend/database.config.json`: **intacto** (102 bytes, última modificación `02/12/2026 07:49:32 p. m.`).
- Esquemas canónicos (`backend/src/database/schema.sql`, `backend/src/database/schemaAudit.sql`): **sin modificaciones** en esta revisión.
- Secretos (`.env`), datos reales de clientes y Raspberry Pi / gateway real (`data/diagnostico-raspberry-003.txt` intacto, 4,303 bytes, `25/11/2026`): **no accedidos ni alterados**.

### Riesgos residuales
1. **Validación de laboratorio vs sala real:** Las pruebas de 300, 330 y 360 máquinas y los envíos firmados de gateway validan el comportamiento del servidor, SQLite, proyección A/B y navegador en entorno aislado; no sustituyen pruebas de red local, latencia, estabilidad eléctrica ni protocolo SAS en hardware Raspberry Pi real.
2. **Decisiones UX abiertas (no bloqueantes):** Convivencia de dos tipos de selector de fecha (`DateInput.js` vs `<input type="date">` nativo), etiqueta de rol técnico (`admin`/`user`) en cabecera de caja y enlace duplicado de `seguridadTarjetas.html` en dos secciones del menú lateral.

---

## 2. Matriz de recorridos realizados

### 2.1 Navegación real y permisos por rol (auditoría automatizada en Chrome)
| Rol | Enlaces visibles en menú | Rotos | Redirecciones indebidas | `En Desarrollo` / `Iniciar sesión` | Restricciones verificadas | Evidencia |
|---|---:|---:|---:|---|---|---|
| `admin` | 56 | 0 | 0 | No / No | Ve enlace a `configuracionFiscal.html`, no a `configuracionBalance.html` (`Requiere Superadministración`); administra caja, promociones, seguridad y sala | `despues/audit-live-results.json`, `despues/p0-ventas-preview-sin-config.png` |
| `superadmin` | 36 | 0 | 0 | No / No | Ve ambos enlaces (`configuracionFiscal.html` y `configuracionBalance.html`); guarda wagering desactivado explícitamente; consulta reportes en Base B y comprobantes según permisos | `despues/p0-superadmin-banner.png`, `despues/p0-balance-wagering-antes.png`, `audit-browser.cjs` |
| `user` (cajero) | 32 | 0 | 0 | No / No | Sin enlaces de configuración fiscal ni wagering en banner; aviso claro indicando roles responsables; opera caja tras habilitar operación | `despues/p0-cajero-inicio-sin-config.png` |
| `moderator` | 9 | 0 | 0 | No / No | Acceso acotado a sala, clientes y tarjetas sin exposición de configuración fiscal/seguridad administrativa | `despues/audit-live-results.json` |
| `marketing` | 7 | 0 | 0 | No / No | Acceso exclusivo a promociones, campañas, reglas, CRM y lealtad | `despues/audit-live-results.json` |
| `auditor` | 23 | 0 | 0 | No / No | Reportes por enlaces habituales leyendo Base B de solo lectura; excluido de comprobantes operativos y acciones de mutación | `despues/audit-live-results.json`, `audit-browser.cjs`, `room-dashboard.cjs` |

### 2.2 Escenarios funcionales P0, P1 y P2
| ID | Prioridad | Escenario / Flujo | Roles | Resoluciones | Resultado | Evidencia |
|---|---|---|---|---|---|---|
| REC-01 | P0 | Primer arranque: sin fiscal ni wagering; intento de preview de depósito y apertura en `ventas.html` y `dias.html` | `admin`, `superadmin`, `user` | 1440, 960, 390 | **OK** (tras fix P0-02 y P0-03) | `despues/p0-ventas-preview-sin-config.png`, `despues/p0-dias-sin-config.png`, `despues/p0-cajero-inicio-sin-config.png` |
| REC-02 | P0 | Configuración fiscal: 3 pestañas (`Depósitos`, `Devoluciones`, `Premios`), simulador con 0, `$0.01`, `$33.33`, `$1,000`, guardar borrador sin validar, validar/activar con reautenticación | `admin` | 1440, 960, 390 | **OK** (tras fix P0-03 y P0-04) | `despues/p0-fiscal-depositos-1440.png`, `despues/p0-fiscal-activo-falta-wagering.png`, `fiscal-module.cjs` |
| REC-03 | P0 | Solo fiscal activo (falta wagering) → Superadmin guarda wagering desactivado explícitamente → banner pasa a `ready` | `admin`, `superadmin` | 1440 | **OK** | `despues/p0-balance-wagering-antes.png`, `despues/audit-live-results.json` |
| REC-04 | P0 | Perfil fiscal vencido (`2026-12-04` con vigencia hasta `2026-12-03`): bloqueo explícito indicando `perfil vencido para 2026-12-04` | `admin` | 1440 | **OK** (tras fix P0-03) | `despues/p0-dias-perfil-vencido.png` |
| REC-05 | P0 | Comprobante real de depósito, retiros mixtos/premio/devolución, PDF 80 mm de una página y Reporte Fiscal Base B | `admin`, `superadmin`, `auditor` | 1440, 960, 390 | **OK** | `despues/p0-ticket-deposito-real.png`, `fiscal-module.cjs`, `withdrawal-preview.cjs`, `receipt-print.cjs` |
| REC-06 | P0 | Cancelación de transacción desde `transacciones.html` con motivo, reautenticación, reversión de carteras y actualización inmediata de tabla | `admin` | 1440, 960, 390 | **OK** (tras fix P0-01) | `despues/p1-transacciones-modal-cancelar.png`, `despues/p1-transacciones-despues-cancelar.png` |
| REC-07 | P1 | Apertura/cierre/reapertura de día operativo sin recarga manual y apertura de sesión de caja sin campo confuso | `admin` | 1440, 960, 390 | **OK** (tras fix P1-02 y P1-03) | `despues/p1-dias-despues-abrir-sin-recargar.png`, `despues/p1-cajeros-modal-abrir.png`, `despues/p1-cajeros-despues-abrir.png` |
| REC-08 | P1 | Promociones en borrador (`createPromotion.html`), reglas condicionales (`rules.html`) y campañas (`campanas.html`) con sincronización de entrega/confirmación | `admin`, `marketing` | 1440, 960, 390 | **OK** (tras fix P1-04 y P1-05) | `despues/p1-campanas-1440.png`, `despues/p1-rules-1440.png`, `menu-transition.cjs`, `loyalty-layout.cjs` |
| REC-09 | P1 | Calendarios en páginas principales, scroll, modales, móvil y teclado + zona horaria México en `reporteFiscal.html` | `admin`, `auditor` | 1440, 960, 390 | **OK** (tras fix P2-02) | `calendar-positioning.cjs`, `browser.cjs` |
| REC-10 | P1 | Sala con **330 máquinas** (90 sesiones abiertas, 28 sin conexión, 12 fuera de servicio, 79 incidencias / 16 críticas, 750 sesiones, 660 pares cliente/máquina) + prueba de **360 máquinas** y carga de **300 gateways** | `admin`, `auditor` | 1440, 960, 390 | **OK** | `despues/p1-saludSala-330-*.png`, `despues/p1-reporteZonas-330-1440.png`, `despues/p1-reporteClienteMaquinas-330-1440.png`, `despues/audit-330-results.json`, `room-dashboard.cjs`, `qa-300-machines.test.mjs` |
| REC-11 | P1 | Centro de Seguridad simplificado y vistas separadas (`centro`, `terminales`, `incidentes`, `seguridadTarjetas.html`) + trazabilidad real de actor HTTP | `admin`, `superadmin` | 1440, 960, 390 | **OK** (tras fix P1-01 y P2-01) | `despues/p1-seguridad-centro-1440.png`, `despues/p1-seguridad-centro-390.png`, `security-page.cjs`, `qa-security-coordination.test.mjs` |
| REC-12 | P2 | Barrido responsive (1440 / 960 / 390 px), tipografía, contraste, foco, sin desborde horizontal ni errores JS / `ResizeObserver` en 20+ pantallas clave y 59 páginas totales | Todos los roles | 1440, 960, 390 | **OK** (tras fix P2-01) | `despues/audit-live-results.json`, `resize-observer.cjs`, `operations-reports-browser.cjs`, `browser.cjs` |

---

## 3. Hallazgos priorizados

### Prioridad P0 (Bloqueantes / Exactitud financiera y fiscal)

#### P0-01 — Cancelación de ventas completamente inoperante desde la UI (`transacciones.html`)
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `transacciones.html` (`frontend/transacciones.js`)
- **Pasos para reproducir:** Iniciar sesión como `admin` o `user` → registrar una venta real en `ventas.html` → abrir `transacciones.html` → consultar la fecha operativa → hacer clic en la fila de la venta → ingresar motivo de cancelación → confirmar.
- **Resultado antes:** La UI enviaba `cancelled_date: today` obtenido de `Time.getDateTime()`, que formatea en `en-GB` (`"03/12/2026"`). El backend (`backend/src/controllers/sales.controller.js:1378`) exige `/^\d{4}-\d{2}-\d{2}$/` y devolvía **HTTP 400** (`"La fecha de cancelación debe usar el formato YYYY-MM-DD"`). Además, el flujo nunca refrescaba la tabla tras cancelar, concatenaba nombres con posibles `null` y pasaba objetos `Error` crudos al modal en el `catch`.
- **Resultado esperado:** La cancelación envía fecha ISO de `America/Mexico_City`, revierte carteras, cierra el modal de confirmación, actualiza la tabla automáticamente y muestra el mensaje claro de confirmación.
- **Impacto:** Ningún operador o administrador podía cancelar una transacción real desde la interfaz web.
- **Corrección aplicada:** Se importó `todayMexicoIso` (`DateFormat.js`) en `frontend/transacciones.js` para enviar `cancelled_date` en formato `YYYY-MM-DD`; se extrajo `loadTransactionsByDate()` para refrescar la tabla automáticamente tras cancelar; se limpió el armado del nombre del cliente (`.filter(Boolean).join(" ")`), el manejo de errores en `catch` y los acentos del modal. Verificado en Chrome (`cancelAlertText: "Transacción cancelada y carteras revertidas correctamente"`, `rowsStillShownAfterCancel: 0`) y cubierto con prueba de regresión `QA-20261203`.

#### P0-02 — Vista previa engañosa de depósito (7.5 % heredado) cuando la operación está bloqueada por configuración
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `ventas.html` (`frontend/ventas.js`)
- **Pasos para reproducir:** Con base limpia sin perfil fiscal ni wagering configurado, abrir `ventas.html`, seleccionar un cliente y capturar `$100` en efectivo.
- **Resultado antes:** `POST /api/sales/deposit-preview` respondía `409 OPERATION_CONFIGURATION_REQUIRED`, pero el cliente atrapaba el error silenciosamente y caía en el cálculo local heredado `calculateSaleDeposit()`, mostrando `Base $75.00`, `Componente 25%: $25.00`, `Reserva $7.50`, `Abono a Balance $92.50` como si la operación fuera válida y fuera a aplicar 7.5 %.
- **Resultado esperado:** Ante `409 OPERATION_CONFIGURATION_REQUIRED`, la vista previa no debe inventar cifras ni porcentajes heredados; debe mostrar el mensaje exacto del servidor y guiones (`—`) en los importes calculados.
- **Impacto:** Riesgo alto de confusión al cajero y promesas falsas de abono al cliente cuando la operación está legalmente bloqueada.
- **Corrección aplicada:** En `frontend/ventas.js` se detecta `OPERATION_CONFIGURATION_REQUIRED` al fallar `previewDeposit`, se muestra el motivo exacto del servidor y `—` en todos los campos calculados; además se suscribe a `operation-configuration-changed` y se aclaró el aviso de consulta de comprobantes para roles sin permiso directo.

#### P0-03 — Banner de preparación operativa sin motivo fiscal específico, sin detalle de bloqueos y con auto-enlaces redundantes
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `backend/src/services/operationReadiness.service.js`, `frontend/OperationReadiness.js`
- **Pasos para reproducir:** Revisar el banner en `ventas.html`, `configuracionFiscal.html`, `dias.html` y `cashiersSessions.html` en los 5 estados (sin configurar, borrador sin validar, validado sin activar, perfil vencido, solo uno configurado) con `admin`, `superadmin` y `user`.
- **Resultado antes:** Todos los estados fiscales pendientes mostraban genéricamente `"Configuración fiscal: Pendiente"`; el texto para `admin` decía `"Solicita al responsable con permisos de administración"` aunque faltaba wagering (exclusivo de `superadmin`); y al estar ya en `configuracionFiscal.html`, el banner seguía mostrando el enlace `"Configurar"` hacia la misma página.
- **Resultado esperado:** Indicar la causa exacta (`sin perfil activo`, `borrador guardado sin validar`, `validado sin activar`, `perfil vencido`, `vigencia futura`, `traslape`), especificar qué acciones están bloqueadas frente a cuáles siguen disponibles, indicar el rol responsable exacto (`Administración o Superadministración` vs `Superadministración`) y reemplazar el auto-enlace por `"Estás en esta pantalla"`.
- **Impacto:** Fricción operativa severa en primer arranque y confusión entre roles `admin` y `superadmin`.
- **Corrección aplicada:** Se agregó el campo no rupturista `fiscalReason` a `getOperationReadiness()` y se actualizó `frontend/OperationReadiness.js` manteniendo íntegros los prefijos de contrato (`Configuración fiscal: Pendiente`/`Configurado`, `Wagering de Balance: Pendiente`/`Configurado`).

#### P0-04 — Discrepancia inicial entre simulador fiscal (7.5 % reserva) y operación real (0 % reserva)
- **Estado:** Verificado resuelto (corrección paralela en workspace + compilación y verificación completa)
- **Pantalla / Archivo:** `configuracionFiscal.html`, `frontend/FiscalManualFields.js`, `frontend/configuracionFiscal.js`
- **Detalle:** En la captura `antes/p0-fiscal-activo-falta-wagering.png`, el simulador mostraba por defecto política comercial heredada (`7.5 %`, acreditando `$825.00` de `$1,000.00`), mientras que un depósito real con perfil activo sin política comercial aplicaba `0 %` de reserva (`$900.00` de `$1,000.00`, visto en `antes/p0-ticket-deposito-real.png`). El módulo `FiscalManualFields.js` en el workspace estableció `"zero"` como selección por defecto cuando no hay política comercial activa. Tras compilar (`npm run build`), se verificó en `despues/p0-fiscal-depositos-1440.png` (`Reserva comercial $0.00`, `Participación estatal $10.00`, `Saldo acreditado $90.00` para `$100`) y en `tests/ui/fiscal-module.cjs` + `frontend/tests/fiscal-manual-fields.test.cjs` (100 % verde).

---

### Prioridad P1 (Altos / Integridad operativa, seguridad y flujos de rol)

#### P1-01 — Trazabilidad rota (`NULL`) en acciones HTTP del Centro de Seguridad y registros de caja
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `backend/src/security/securityOverview.routes.js`, `backend/src/controllers/sales.controller.js`, `backend/tests/qa-security-coordination.test.mjs`
- **Pasos para reproducir:** Registrar o revocar una terminal, revocar una sesión o actualizar política desde `seguridad.html` (`POST/DELETE /api/security/...`) y revisar `security_events.actor_id`, `authorized_terminals.created_by` y `revoked_by`.
- **Resultado antes:** Las rutas leían `req.userId`, propiedad inexistente porque `verifyAccountToken` asigna `req.user`. Toda acción administrativa dejaba `actor_id = NULL`, `created_by = NULL` y `revoked_by = NULL`. Lo mismo ocurría en `sales.controller.js:1163`.
- **Resultado esperado:** Cada acción de seguridad debe registrar el ID real del usuario autenticado (`req.user.id`).
- **Impacto:** Pérdida de atribución forense en eventos y terminales de seguridad.
- **Corrección aplicada:** Se sustituyó `req.userId` por `req.user?.id` en los 4 endpoints de `securityOverview.routes.js` y en `sales.controller.js`; se añadió una prueba de regresión HTTP en `backend/tests/qa-security-coordination.test.mjs` verificando `created_by`, `revoked_by` y `security_events.actor_id`.

#### P1-02 — `dias.html`: modal pegado, tarjetas sin refresco tras abrir/cerrar/reabrir, error intrusivo al cargar vacío y acentos corruptos en backend
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `frontend/dias.js`, `frontend/dias.html`, `backend/src/controllers/businessDays.controller.js`
- **Resultado antes:** Al abrir un día operativo, el modal de captura (`ChangesModal`) quedaba abierto detrás de la alerta y las 6 tarjetas de estado permanecían vacías hasta recargar manualmente con F5; al entrar sin día abierto saltaba un modal de error 404; el controlador devolvía cadenas dañadas (`v?lida`, `d?a`, `S?lo`, `m?s`).
- **Corrección aplicada:** Se cierra `ChangesModal`, se limpia el campo, se recarga `getCurrentBusinessDay({ silentNotFound: true })` y se emite `operation-configuration-changed` sin requerir recarga; en ausencia de día abierto se renderizan tarjetas limpias (`Sin día abierto` / `Cerrado`); se corrigieron las 9 cadenas UTF-8 corruptas en `businessDays.controller.js` y la ortografía en `dias.html`. Verificado en `despues/p1-dias-despues-abrir-sin-recargar.png` (`diasModalStillOpenAfterOpenDay: 0`, `diasCardDateAfterOpenDay: "Fecha operativa\n2026-12-03"`).

#### P1-03 — `cashiersSessions.html`: campo editable confuso con literal `"open"` y modal sin cierre automático
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `frontend/cashiersSessions.js`, `frontend/cashiersSessions.html`
- **Resultado antes:** Al pulsar abrir sesión de caja aparecía una caja de texto editable con la palabra `"open"` sin explicación, y el modal no se cerraba al confirmar con éxito.
- **Corrección aplicada:** Se oculta visualmente `inputContainer` en el modal de apertura (manteniendo el valor interno `"open"` para no romper contratos existentes), se cierra el modal al concluir correctamente y se corrigieron tildes y símbolos de botones (`+ Nueva sesión`, `− Cerrar sesión`, `Dólares`). Verificado en `despues/p1-cajeros-modal-abrir.png` (`cashierModalInputVisible: false`, `cashierModalStillOpenAfterOpen: 0`).

#### P1-04 — `campanas.html` y `createPromotion.html`: resumen de entrega desincronizado y errores ortográficos
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `frontend/campanas.js`, `frontend/createPromotion.js`
- **Resultado antes:** Al seleccionar una promoción en `campanas.html` y cambiar el selector de entrega (`promotion_delivery_mode`) a `Confirmación por operador`, el resumen lateral seguía diciendo `Entrega automática` (`synced: false`). `createPromotion.js` mostraba `"desde Campanas."` sin ñ y varias etiquetas sin tilde.
- **Corrección aplicada:** Se añadió `delivery.addEventListener("change", updateAutomationNotice)` en `campanas.js` y se corrigió la ortografía en ambos módulos respetando los contratos de prueba. Verificado en `despues/p1-campanas-1440.png` (`synced: true`).

#### P1-05 — `rules.html`: campos condicionales inaplicables visibles y deshabilitados
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `frontend/rules.js`
- **Resultado antes:** Los campos `¿Cuántos días operativos?`, `Importe de cada tramo` y `Valor final (rango)` quedaban siempre visibles en pantalla aunque no aplicaran al alcance/recurrencia/operador seleccionado.
- **Corrección aplicada:** Se oculta dinámicamente el contenedor `.rules__field` (`hidden = true`) cuando el campo no aplica, aprovechando la regla existente `.rules__field[hidden]`. Verificado en `despues/p1-rules-1440.png`.

#### P1-06 — Menú lateral autenticado con enlace `"/ En Desarrollo /"` y enlace redundante `"Iniciar sesión"`
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `frontend/menuItems.js`
- **Resultado antes:** Los roles `admin` y `user` veían un enlace residual `"/ En Desarrollo /"` apuntando a `gateways.html`, y los 6 roles veían `"Iniciar sesión"` estando ya autenticados.
- **Corrección aplicada:** Se eliminaron ambas entradas del menú lateral y se corrigieron las tildes de `Reporte diario por máquina` y `Reporte mensual por máquina`. Verificado en el barrido de 6 roles (`hasEnDesarrollo: false`, `hasLoginLinkWhileSignedIn: false`).

#### P1-07 — Pruebas UI de regresión desactualizadas en línea base (`menu-transition.cjs`, `browser.cjs`)
- **Estado:** Corregido y verificado
- **Archivo:** `tests/ui/menu-transition.cjs`, `tests/ui/browser.cjs`
- **Detalle:** En la ejecución base previa a cambios fallaban 2 de 13 pruebas Playwright: `menu-transition.cjs` recibía `409` en `POST /api/cashier/funds` porque su fixture no configuraba perfil fiscal ni wagering; `browser.cjs` rechazaba las fechas iniciales legítimas de `configuracionFiscal.html` y `reporteFiscal.html`.
- **Corrección aplicada:** `menu-transition.cjs` ahora valida explícitamente el bloqueo `409 OPERATION_CONFIGURATION_REQUIRED`, configura fiscal + wagering en su base aislada y valida el alta `201`; `browser.cjs` incorpora ambas páginas fiscales a `initialDates`. Resultado: **13/13 Playwright UI en verde**.

---

### Prioridad P2 (Medios / UX visual, responsive, consistencia y localización)

#### P2-01 — Desajustes visuales en KPIs numéricos, tabla móvil de seguridad, modales y contraste de fecha/hora
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `frontend/styles.css`
- **Resultado antes:**
  - En `reporteClienteMaquinas.html` (1440 px), montos como `$66,000.00` se partían en dos líneas (`$66,000.0` / `0`) y palabras como `comparación` se partían (`comparaci` / `ón`).
  - En `seguridad.html` a 390 px, los nombres de rol se partían a mitad de palabra (`marketin` / `g`, `superad` / `min`).
  - Los botones `Aceptar` y `Cerrar` en modales aparecían pegados (`gap: 0px`).
  - En `dias.html`, las etiquetas `Fecha` y `Hora` en la esquina superior usaban `var(--loginLeftBackgroundBorderBottom)` (tono crema casi invisible sobre fondo claro).
- **Corrección aplicada:** Se añadieron reglas acotadas al final de `frontend/styles.css` (única hoja de estilos canónica): `gap: 12px` en contenedores de botones modales, `minmax(185px, 1fr)` y `clamp(1.15rem, 1.5vw, 1.55rem)` + `tabular-nums` en `.ops-kpis` / `.ops-kpi strong`, `overflow-wrap: break-word` en `.loyalty-table td`, `min-width: 680px` con scroll contenido para `#security-sections .loyalty-table`, y color `#526579` + negrita para `.dias__date-container .date__label` y `.dias__time-container .time__label`. Verificado en `despues/p1-reporteClienteMaquinas-330-1440.png`, `despues/p1-seguridad-centro-390.png`, `despues/p1-cajeros-modal-abrir.png` y `despues/p0-dias-perfil-vencido.png`.

#### P2-02 — Fecha inicial en `reporteFiscal.html` dependiente de la zona horaria local del navegador
- **Estado:** Corregido y verificado
- **Pantalla / Archivo:** `frontend/reporteFiscal.js`
- **Corrección aplicada:** Se reemplazó el cálculo manual con `new Date()` local por `todayMexicoIso()` de `DateFormat.js` (`America/Mexico_City`).

#### P2-03 — Coexistencia de dos patrones de calendario (`DateInput.js` personalizado vs `<input type="date">` nativo)
- **Estado:** Abierto (decisión del propietario)
- **Pantallas:** `dias.html`, `reporteZonas.html`, `reporteClienteMaquinas.html`, `campanas.html` (usan `DateInput.js` con formato visible `DD/MM/AAAA`) frente a `configuracionFiscal.html`, `reporteFiscal.html`, `transacciones.html` y otras ~17 pantallas con `<input type="date">` nativo.
- **Evaluación:** Ambos funcionan correctamente sin recortes ni solapamientos (`calendar-positioning.cjs` OK en desktop, scroll, modal, móvil y teclado). Sin embargo, cambiar masivamente ~20 vistas excede un ajuste de bajo riesgo y queda listado como mejora de consistencia a decisión del propietario.

#### P2-04 — Etiqueta de rol en inglés (`admin`/`user`) y modal 404 inicial en vistas de caja sin día abierto
- **Estado:** Abierto (bajo impacto; sujeto a contrato de regresión)
- **Pantallas:** `dias.html`, `cashiersSessions.html`, `ventas.html`
- **Detalle:** La cabecera superior muestra el código interno de rol (`admin` en lugar de `Administrador`) en `#cajerosSesionData`. Además, `cashiersSessions.html` y `ventas.html` muestran un modal emergente `"No hay un día operativo abierto"` al cargar si no hay jornada abierta (no se eliminó en `cashiersSessions.js` porque `frontend/tests/qa-frontend-regressions.test.cjs:27` valida explícitamente esa llamada).

---

### Prioridad P3 (Menores / Oportunidades de pulido)

#### P3-01 — Enlace duplicado `./seguridadTarjetas.html` en dos categorías del menú lateral
- **Estado:** Abierto (decisión del propietario)
- **Pantallas:** Menú lateral para `admin`, `user` y `moderator` (`Seguridad → Seguridad de tarjetas` y `Clientes → Seguridad de tarjetas`).
- **Propuesta:** Confirmar si se desea conservar por doble descubribilidad operativa o consolidar únicamente bajo `Seguridad` (o `Clientes`).

#### P3-02 — Visibilidad contextual del bloque `#fiscal-commercial` al cambiar de pestaña en `configuracionFiscal.html`
- **Estado:** Abierto (observación informativa)
- **Detalle:** Dentro del acordeón `Historial y versiones`, el bloque de política comercial `#fiscal-commercial` solo se muestra en la pestaña `Depósitos` (correcto funcionalmente porque aplica a depósitos), ocultándose en `Devoluciones` y `Premios`. Añadir una micro-nota explicativa cuando el acordeón esté expandido en otra pestaña evitaría que un operador crea que desapareció.

---

## 4. Comparativa visual antes y después

Todas las evidencias se almacenaron en:
- **Antes:** `qa-results/evidencias-20261203/antes/`
- **Después:** `qa-results/evidencias-20261203/despues/`

| Escenario | Antes (`evidencias-20261203/antes/`) | Después (`evidencias-20261203/despues/`) | Cambio verificado |
|---|---|---|---|
| Preview de depósito bloqueado (P0-02/P0-03) | `p0-ventas-preview-sin-config.png` | `p0-ventas-preview-sin-config.png` | Dejaba cifras inventadas 7.5 % (`$92.50`) → ahora muestra aviso exacto del servidor y `—` + banner detallado con responsable `Superadministración` |
| Configuración fiscal y simulador (P0-03/P0-04) | `p0-fiscal-depositos-1440.png` | `p0-fiscal-depositos-1440.png` | Sin auto-enlace redundante (`Estás en esta pantalla`), simulador alineado a reserva `$0.00` (`$90.00` acreditado de `$100`) y sello claro de `SIMULACIÓN` |
| Perfil fiscal vencido y contraste `Fecha`/`Hora` (P0-03/P2-01) | `p0-dias-perfil-vencido.png` | `p0-dias-perfil-vencido.png` | Banner explica `perfil vencido para 2026-12-04`; tarjetas limpias `Sin día abierto`/`Cerrado`; etiquetas `Fecha`/`Hora` ahora oscuras y legibles |
| Apertura de día sin recargar (P1-02) | `p1-dias-despues-abrir-sin-recargar.png` | `p1-dias-despues-abrir-sin-recargar.png` | Modal ya no queda pegado; tarjetas muestran inmediatamente `2026-12-03` y `Abierto` sin F5 |
| Modal abrir sesión de caja (P1-03/P2-01) | `p1-cajeros-modal-abrir.png` | `p1-cajeros-modal-abrir.png` | Input confuso `"open"` eliminado de la vista; botones con separación de 12 px; cierre automático al confirmar (`p1-cajeros-despues-abrir.png`) |
| Cancelación de venta en `transacciones.html` (P0-01/P2-01) | `p1-transacciones-modal-cancelar.png` | `p1-transacciones-modal-cancelar.png` y `p1-transacciones-despues-cancelar.png` | Acentos y espaciado corregidos; cancelación ahora exitosa (antes HTTP 400) con reversión de carteras y tabla actualizada (`0` filas activas) |
| Sincronización de entrega en Campañas (P1-04) | `p1-campanas-1440.png` | `p1-campanas-1440.png` | Resumen lateral cambia en vivo de `Entrega automática` a `Requiere confirmación` |
| Campos condicionales en Reglas (P1-05) | `p1-rules-1440.png` | `p1-rules-1440.png` | Campos inaplicables ocultos dinámicamente; formulario mucho más limpio |
| KPIs monetarios con 330 máquinas (P2-01) | `p1-reporteClienteMaquinas-330-1440.png` | `p1-reporteClienteMaquinas-330-1440.png` | `$66,000.00`, `$49,470.00` y `$56,100.00` en una sola línea limpia, sin quiebres de dígito |
| Centro de Seguridad en móvil 390 px (P2-01) | `p1-seguridad-centro-390.png` | `p1-seguridad-centro-390.png` | Sin cortes de palabras (`marketing`, `moderador`, `superadmin` legibles dentro de tabla con scroll contenido y `docWidth === 390`) |
| Salud de sala 330 máquinas (1440/960/390 px) | `p1-saludSala-330-1440.png`, `-960.png`, `-390.png` | `p1-saludSala-330-1440.png`, `-960.png`, `-390.png` | 330 máquinas, 90 ocupadas, 28 sin conexión, 12 fuera de servicio, 79 incidencias (16 críticas), 0 desborde, carga 187–217 ms |

---

## 5. Lista exacta de archivos modificados en esta revisión

> **Nota sobre estado previo del repositorio:** El árbol de trabajo contenía modificaciones previas y un ajuste paralelo en `configuracionFiscal.html`/`FiscalManualFields.js`/`tests/ui/fiscal-module.cjs` que fueron respetados sin sobrescribir. La tabla siguiente lista **exclusivamente los archivos modificados por esta revisión UX/QA**:

| Archivo | Motivo del cambio |
|---|---|
| `backend/src/security/securityOverview.routes.js` | Corregir `req.userId` → `req.user?.id` en revocación de sesiones, registro/revocación de terminales y política de seguridad (P1-01) |
| `backend/src/controllers/sales.controller.js` | Corregir `req.userId` → `req.user?.id` en etiqueta de caja al liquidar/registrar operación (P1-01) |
| `backend/src/controllers/businessDays.controller.js` | Corregir 9 mensajes con caracteres `?` corruptos por tildes UTF-8 válidas (P1-02) |
| `backend/src/services/operationReadiness.service.js` | Exponer `fiscalReason` (`ready`, `missing`, `draft_unvalidated`, `draft_validated`, `expired`, `not_yet_valid`, `overlap`) sin romper contrato existente (P0-03) |
| `backend/tests/qa-security-coordination.test.mjs` | Agregar prueba de regresión HTTP verificando `created_by`, `revoked_by` y `security_events.actor_id` no nulos (P1-01) |
| `frontend/OperationReadiness.js` | Mostrar motivo fiscal exacto, acciones bloqueadas vs disponibles, rol responsable y suprimir auto-enlace en la misma página (P0-03) |
| `frontend/ventas.js` | Evitar cálculo heredado 7.5 % ante `409 OPERATION_CONFIGURATION_REQUIRED`, escuchar `operation-configuration-changed` y mejorar texto de comprobantes (P0-02) |
| `frontend/transacciones.js` | Enviar `cancelled_date: todayMexicoIso()` (`YYYY-MM-DD`), refrescar tabla tras cancelar, limpiar nombres nulos, errores `catch` y acentos (P0-01) |
| `frontend/dias.js` | Cerrar `ChangesModal` y refrescar tarjetas sin recarga tras abrir/cerrar/reabrir, emitir `operation-configuration-changed` y mostrar tarjetas vacías limpias ante 404 inicial (P1-02) |
| `frontend/dias.html` | Corregir acentos y símbolos en títulos y botones de jornada operativa (P1-02) |
| `frontend/cashiersSessions.js` | Ocultar input editable `"open"` en modal de apertura, cerrar modal tras éxito y corregir acentos (P1-03) |
| `frontend/cashiersSessions.html` | Corregir etiquetas y acentos en botones (`+ Nueva sesión`, `− Cerrar sesión`) (P1-03) |
| `frontend/campanas.js` | Registrar listener `change` en `promotion_delivery_mode` para sincronizar resumen lateral en vivo y corregir acentos (P1-04) |
| `frontend/createPromotion.js` | Corregir `Campanas` → `Campañas` y tildes en etiquetas y textos de ayuda (P1-04) |
| `frontend/rules.js` | Ocultar contenedores `.rules__field` de campos condicionales inaplicables (P1-05) |
| `frontend/menuItems.js` | Eliminar enlace `"/ En Desarrollo /"` y `"Iniciar sesión"` en sesión autenticada; añadir tildes en reportes de máquina (P1-06) |
| `frontend/reporteFiscal.js` | Usar `todayMexicoIso()` (`America/Mexico_City`) para la fecha inicial en lugar de reloj local del navegador (P2-02) |
| `frontend/styles.css` | Añadir ajustes quirúrgicos de separación en botones modales, tipografía fluida/tabular en `.ops-kpis`, scroll contenido en tabla de seguridad móvil y contraste en etiquetas `Fecha`/`Hora` de `dias.html` (P2-01) |
| `frontend/tests/qa-frontend-regressions.test.cjs` | Agregar prueba de regresión `QA-20261203` para `transacciones.js`, `ventas.js`, `campanas.js` y `menuItems.js` |
| `tests/ui/menu-transition.cjs` | Verificar bloqueo `409 OPERATION_CONFIGURATION_REQUIRED`, configurar fiscal+wagering en BD aislada y confirmar alta `201` (P1-07) |
| `tests/ui/browser.cjs` | Incorporar `configuracionFiscal.html` y `reporteFiscal.html` a la lista `initialDates` de fechas prellenadas legítimas (P1-07) |

---

## 6. Resultados de pruebas ejecutadas después de los cambios

Todas las ejecuciones siguientes se realizaron el **03/12/2026** sobre el código compilado final (`backend/build` + `frontend/dist`) en entorno aislado:

### 6.1 Compilación y pruebas unitarias/integración
1. **Build completo:** `npm.cmd run build` → **OK (código 0)** — `235` archivos backend compilados con Babel (1,483 ms); `webpack 5.112.0` compilado sin errores (26,760 ms).
2. **Chequeo de páginas HTML y referencias locales:** `npm.cmd run check:frontend` → **OK (código 0)** — `59` páginas verificadas.
3. **Pruebas unitarias frontend:** `node --test frontend/tests/*.test.cjs` → **`53/53` aprobadas, `0` fallidas** (677.9 ms).
4. **Suite completa backend (incluye contratos de esquemas A/B, readiness, promociones, fiscal, seguridad, recuperación y carga de 300 máquinas):**
   - Comando: `npm.cmd --prefix backend run test:all`
   - Resultado: **`1,096/1,096` aprobadas, `0` fallidas** (132,278.6 ms).
   - Incluye `backend/tests/qa-300-machines.test.mjs` (300 gateways registrados/autorizados, 1,200 heartbeats firmados, 80 consultas concurrentes de reportes, 30 depósitos y paridad A/B) y la nueva regresión HTTP en `backend/tests/qa-security-coordination.test.mjs`.

### 6.2 Pruebas automatizadas de UI en navegador real (Playwright Chrome) y DOM
Ejecutadas con `PLAYWRIGHT_CHROMIUM_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe"`:

| Prueba | Tipo | Resultado | Hallazgo / Verificación clave |
|---|---|---|---|
| `tests/ui/fiscal-module.cjs` | Playwright | **OK** | Flujo fiscal completo, simulador, tickets PDF 80 mm y Reporte Fiscal Base B |
| `tests/ui/withdrawal-preview.cjs` | Playwright | **OK** | Dos retiros de premio, devolución final, retenciones previas y wagering bruto |
| `tests/ui/security-page.cjs` | Playwright | **OK** | Centro de Seguridad simplificado y vistas separadas intactas |
| `tests/ui/operations-reports-browser.cjs` | Playwright | **OK** | Reportes por zona y cliente/máquina en 1440 / 960 / 390 px sin desborde (`docWidth === viewport`) |
| `tests/ui/room-dashboard.cjs` | Playwright | **OK** | Mapa 3D de **360 máquinas**, zonas reales, prioridad, atención atribuible, fallo de lectura y Base B solo lectura |
| `tests/ui/calendar-positioning.cjs` | Playwright | **OK** | Calendarios en páginas, scroll, modal, móvil y teclado |
| `tests/ui/resize-observer.cjs` | Playwright | **OK** | Mapa pausado 800→500→700 y `destroy` sin tareas ni errores |
| `tests/ui/menu-transition.cjs` | Playwright | **OK** | Bloqueo 409, configuración, navegación, campañas, reglas, promociones y puntos |
| `tests/ui/receipt-print.cjs` | Playwright | **OK** | 11 variantes de ticket 80 mm en una sola página (alturas 88.2–147.8 mm) |
| `tests/ui/loyalty-layout.cjs` | Playwright | **OK** | 11 pantallas de lealtad/CRM/caja en 1440 y 390 px con `bad: []` |
| `tests/ui/audit-browser.cjs` | Playwright | **OK** | Auditor y superadmin en Base B, PDF, tickets y permisos |
| `tests/ui/casino-node-loyalty-display.cjs` | Playwright | **OK** | Cortesía inmediata separada de productos, sin duplicación |
| `tests/ui/browser.cjs` | Playwright | **OK** | 59 páginas verificadas, Excel 54 celdas numéricas, móvil 0 desborde, `INTERACTION ERRORS []` |
| `npm --prefix tests/ui run test:reports` | JSDOM | **OK** | Fechas vacías, catálogos, paginación, centavos, texto seguro |
| `npm --prefix tests/ui run test:promotions-menu` | JSDOM | **OK** | Entrada HTML, menú, borrador con vigencia en Campañas |
| `npm --prefix tests/ui run test:reports-wallets` | JSDOM | **OK** | 3 reportes, ganancias bloqueadas y wagering |
| `npm --prefix tests/ui run test:confirmation` | DOM | **OK** | Confirmar, cancelar y evitar duplicación |
| `node --experimental-vm-modules tests/ui/gateway-page-dom.cjs` | JSDOM | **OK** | Columnas alineadas y autorización condicionada a guardar |
| `node tests/ui/gateway-manual-dom.cjs` | DOM | **OK** | Campos obligatorios, modelo opcional, ayuda y edición |

### 6.3 Recorrido independiente con 330 máquinas en navegador real
Ejecutado sobre base temporal aislada con 330 máquinas (6 zonas reales), 90 sesiones abiertas, 28 desconexiones, 12 fuera de servicio, 79 incidencias (16 críticas), 750 sesiones y 660 pares cliente/máquina (`qa-results/evidencias-20261203/despues/audit-330-results.json`):
- `saludSala.html`: carga **217 ms**, 6 KPIs exactos (`330 / 155 / 90 / 28 / 12 / 79`), `overflow: false` en 1440 / 960 / 390 px.
- `reporteZonas.html`: carga **153 ms**, `330 de 330 máquinas · 90 con sesión abierta`, `Página 1 de 14`, `overflow: false` en 1440 / 960 / 390 px.
- `reporteClienteMaquinas.html`: carga **190 ms**, 19 KPIs totales idénticos entre páginas (`kpisStableAcrossPages: true`), `overflow: false` en 1440 / 960 / 390 px.
- Errores de página o consola: **`0`**.

> **Limitación explícita de simulación:** Todas las métricas de 300, 330 y 360 máquinas provienen de simulaciones en laboratorio local aislado con SQLite temporal y peticiones HTTP locales; no prueban enlaces físicos RS-232/SAS, red LAN del casino ni desempeño real sobre hardware Raspberry Pi.

---

## 7. Pendientes que requieren decisión del propietario (no ejecutados)

1. **Activación o selección de pareja de bases A/B demo/producción:** No se tocó `backend/database.config.json` ni ninguna base existente en `data/`. El propietario debe decidir cuándo activar una pareja nueva limpia (por ejemplo `data/demo-reset-20261203-160333`) y ejecutar su primera sincronización a Base B desde `auditoriaAdmin.html`.
2. **Validación fiscal y legal previa a salida a sala:** El responsable fiscal/contable debe revisar y dictaminar las tasas reales, vigencias y referencias normativas antes de activar un perfil fiscal definitivo y definir la política real de `Wagering de Balance` (activa o desactivada explícitamente).
3. **Hardware Raspberry Pi / Gateway SAS en sitio:** No se reautorizó, desconectó ni reprovisionó ningún gateway real. Queda pendiente la validación física en red local con Raspberry Pi y máquinas SAS reales.
4. **Decisiones de alcance UX más amplio:**
   - Unificar los ~20 formularios con `<input type="date">` nativo al componente personalizado `DateInput.js` (`DD/MM/AAAA`) para homogeneidad visual total (`P2-03`).
   - Traducir las etiquetas visibles de rol (`admin`/`user`) en la cabecera de caja y evaluar suavizar la alerta 404 inicial de `cashiersSessions.html` actualizando su contrato de regresión (`P2-04`).
   - Definir si `./seguridadTarjetas.html` permanece en `Seguridad` y `Clientes` simultáneamente o se deja en una sola sección del menú lateral (`P3-01`).
