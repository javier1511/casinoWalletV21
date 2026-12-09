# QA integral independiente · CasinoWallet2-v21 · 01/12/2026

## Dictamen

**Aprobado en laboratorio para los escenarios ejecutados.** No equivale a una certificación para operación financiera real ni a una prueba de 300 máquinas SAS físicas. Los casos de uso de seguridad, contabilidad, promociones, calendarios y sala se comprobaron con datos ficticios. No se cambiaron fórmulas fiscales ni se alteraron comprobantes o movimientos reales.

## Revisión de Antigravity

Se comprobó su conversación del proyecto `CasinoWallet2-v21`, «Implementación De CasinoWallet2 Y QA». En la primera lectura estaba detenido en la aprobación de pruebas de navegador (5 de 7 etapas). En la lectura final informó 7 de 7 etapas concluidas y publicó el artefacto `encargo_integral_qa_seguridad_fiscal.md`. Sus resultados declarados fueron 1,025 pruebas backend aprobadas y una omitida, 40 frontend, 146 casino-node y una omitida, 10 microSD, 57 páginas y 10 suites UI. La revisión siguiente es independiente, no una repetición de esas cifras.

Se corroboró su funcionalidad de campañas y reglas, folios por tramos, PDF y reimpresión, prevención de emisión posterior al sorteo, calendario compartido y seguridad coordinada. Su módulo fiscal quedó como propuesta técnica y legal; no existe aún un motor configurable de perfiles fiscales listo para producción. El comportamiento aritmético actual de depósitos, capital, premios, retenciones y reportes se probó sin modificarlo.

## Regresión del backend

1,070 pruebas aprobadas, 0 fallidas, 0 omitidas en 66 archivos existentes. La ejecución por grupos evitó interrupciones externas de la corrida monolítica. No se retiraron aserciones. Se corrigió el arnés de integración SAS para encontrar `casino-node/` dentro del repositorio y limpiar exclusivamente sus fixtures temporales en orden de claves foráneas; el grupo anteriormente omitido pasó 45/45. Véase [informe backend](qa-300-backend-summary.md).

Además, se incorporaron y ejecutaron dos pruebas reproducibles de carga: [300 máquinas](../backend/tests/qa-300-machines.test.mjs) y [300 clientes y seis cajas](../backend/tests/qa-300-cashiers.test.mjs).

## Compilación, interfaz y dispositivos simulados

| Suite independiente | Aprobadas | Fallidas | Omitidas |
| --- | ---: | ---: | ---: |
| Backend (66 archivos de regresión) | 1,070 | 0 | 0 |
| Escenarios adicionales de carga de sala y cajas | 2 | 0 | 0 |
| Frontend (unitarias/contratos) | 40 | 0 | 0 |
| Casino-node (Node.js) | 146 | 0 | 1 |
| Preparación microSD | 10 | 0 | 0 |
| Periféricos/calibración (Python en WSL) | 28 | 0 | 0 |
| **Total individual** | **1,296** | **0** | **1** |
| Suites UI Chromium/JSDOM (no sumadas al total individual) | 16 | 0 | 0 |

Backend compiló 225 archivos con Babel; Webpack y las 57 páginas/referencias se verificaron. La interfaz cubrió calendario en modal, escritorio, móvil y teclado; reportes, filtros y Excel; tickets térmicos de 80 mm (11 variantes); devoluciones; lealtad; campañas, reglas, promociones; seguridad, auditoría y el mapa con 360 equipos y altas progresivas. Las pruebas de geometría comprueban hasta 1,401 máquinas. Véase [informe UI y gateway](qa-300-ui-informe.md).

Se corrigió un desbordamiento horizontal real en la pantalla de eventos SAS a 390 px: los filtros de fecha y botones no cabían dentro del ancho disponible. Se ajustaron sólo filtros SAS/Gateway y se conservó el desplazamiento interno de la tabla. El retest de Chromium confirmó 57 páginas, seis vistas móviles sin desborde ni errores JavaScript, controles operables y tabla desplazable. Se actualizaron las aserciones anteriores de promociones/reglas para reflejar las plantillas en borrador y la vigencia definida desde campañas; no se eliminaron las verificaciones funcionales.

El único caso de Node omitido exige sockets Unix nativos de Linux para comprobar el singleton real del display; su versión simulada sí aprobó. No se pudieron compilar los dos ensayos C del motor SAS (`parser-test.c`, `startup-test.c`) por ausencia de GCC/pkg-config/libftdi1 en el entorno. No se instalaron dependencias ni se tocaron equipos reales.

## Simulación de sala

Se provisionaron y autorizaron 300 identidades de gateway independientes mediante los servicios del proyecto, con máquinas en cinco zonas desiguales (125, 80, 55, 30 y 10), 300 clientes ficticios y 1,890 sesiones con estados e historial controlados.

| Escenario | Observado |
| --- | --- |
| Altas progresivas | Inventario de 300 máquinas reales del fixture, sin máquinas de relleno. |
| Heartbeats de estado normal, mixto, reconexión y carga combinada | 1,200 solicitudes HTTP firmadas, verificadas y aceptadas. |
| Consultas de reportes durante actividad | 80 consultas autenticadas concurrentes; éxito de todas. |
| Incidencias | 86 detectadas: 24 puertas, 18 AFT, 10 créditos sin sesión, 26 desconexiones, 8 recuperaciones por revisar. |
| Atención, resolución y reconexión | 5 atenciones atribuidas, 78 condiciones resueltas al recibir evidencia válida, 8 recuperaciones permanecieron pendientes deliberadamente. |
| Paridad A/B | Publicaciones comprobadas antes y después de la recuperación; el snapshot no se modifica por consultas. |
| Integridad monetaria de las tres fases de sólo telemetría | Saldos y registros financieros permanecieron sin cambios. |
| Carga combinada en el mismo proceso y SQLite | 300 heartbeats + 30 depósitos HTTP de seis cajas + 20 consultas: 350 solicitudes exitosas en 929.32 ms. 30 reintentos de los depósitos sin duplicación; ledger A y desglose publicado B conciliados. |

La ejecución empleó hasta 40 heartbeats en vuelo más 20 lecturas, y 30 depósitos en la fase combinada, en ráfagas de 300 solicitudes lógicas de gateway. No se certificaron 300 sockets HTTP abiertos exactamente en el mismo instante: el entorno Windows de prueba rechazó la apertura inicial de 320 sockets concurrentes. La prueba completa duró 8.67 s.

| Medición | Observado |
| --- | ---: |
| p95 HTTP heartbeat en estado normal | 417.43 ms |
| p95 HTTP heartbeat con fallas simuladas | 330.08 ms |
| p95 HTTP heartbeat en reconexión | 327.97 ms |
| p95 heartbeat durante depósitos/consultas simultáneos | 443.77 ms |
| p95 depósito / consulta durante carga combinada | 452.07 / 429.18 ms |
| Primera detección de alertas / p95 de escaneos repetidos | 7.04 / 3.05 ms |
| Publicación B tras carga combinada | 330.10 ms |

Los tiempos dependen del equipo y las otras pruebas ejecutadas; no son garantía de servicio en producción. Las mediciones y aserciones definitivas están en [resultado JSON](qa-300-sim-result.json) y [log](qa-300-sim.log).

## Jornada sintética de seis cajas

Mediante las rutas HTTP habituales con sesiones autenticadas y claves de idempotencia independientes, 300 clientes ficticios realizaron depósitos de distintos importes y medios de pago en ráfagas de 30 peticiones. Resultados comprobados:

| Escenario | Resultado |
| --- | ---: |
| Depósitos únicos | 300 |
| Reintentos con el mismo identificador | 30, sin duplicar ventas ni movimientos. |
| Promociones elegibles entregadas | 240 |
| Folios válidos de sorteo | 1,080 |
| Anulaciones controladas | 12, con conservación de historial y restitución de saldo. |
| Devoluciones de capital tras vista previa | 12, con saldo conciliado. |
| Ventas y devoluciones registradas | 312 (300 depósitos y 12 devoluciones; 12 depósitos anulados conservados). |
| Tiempo de depósitos | 3.73 s; p95 de solicitud 443.32 ms en este equipo. |
| Publicación y verificación A/B | 185.96 ms; totales e importes en centavos coincidentes. |

Se verificaron los totales exactos de los desgloses de depósitos, créditos, devoluciones, folios, promociones y la proyección no sensible de tarjetas. Sin violaciones de claves foráneas. Evidencia: [log jornada](qa-300-cashiers.log).

## Estado de la demo (cambio expresamente autorizado por el propietario)

La pareja anterior era de otra revisión del esquema; el rechazo `BASE_SCHEMA_REQUIERE_NUEVA_PAREJA` preservó sus datos y no fue eliminado. Se creó y seleccionó una pareja vacía compatible mediante `npm run setup:demo`. Se conserva la pareja anterior en `data/demo-2026-12-01T00-36-00-075Z/` y el respaldo de su configuración `backend/database.config.json.2026-12-02T02-54-53-331Z.bak`. La pareja nueva está en `data/demo-2026-12-02T02-54-53-300Z/`. A/B pasaron la verificación de huellas e integridad, sin faltas de claves foráneas. Backend `/api/health` devuelve `ok:true` y frontend HTTP 200. El administrador y las máquinas se deben dar de alta en la nueva pareja, sin copiar movimientos de la anterior. Las pruebas automatizadas no utilizaron esa pareja.

## Pendientes previos a producción física

- Validar sesiones/caja y terminales con política estricta en un piloto autorizado; actualmente existe modo de transición/auditoría. No se cambió la configuración de seguridad de la demo durante el QA.
- Confirmar el perímetro VPN real, la red LAN/Wi-Fi, hardware RFID/SAS/AFT, impresoras, pérdida de energía, contención en reconexiones y una prueba sostenida de 24 horas. El UID RFID no autentica físicamente una tarjeta; probar hardware criptográfico compatible antes de prometer protección contra clonación.
- Resolver la política de ganancias promocionales retenidas y verificar semántica de créditos redimibles/coin-in con el propietario. Preparar una versión del paquete de Raspberry que corresponda a las fuentes aprobadas si es necesaria una actualización física.
- Revisar con el asesor fiscal la configuración legal y las retenciones aplicables antes de activar nuevas fórmulas. Los tickets y reportes deben reflejar movimientos reales conciliados.

