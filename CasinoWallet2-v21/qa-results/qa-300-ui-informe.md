# Verificación frontend, UI y gateway · 1 de diciembre de 2026

Pruebas de CasinoWallet2 y casino-node RC13. Node.js 24.11.1, Playwright 1.51.1 y Google Chrome local 158.0.8127.88. Los escenarios HTTP de `tests/ui/server.mjs` crean SQLite temporales mediante `CASINO_FINANCIAL_TEST=1`; los restantes escenarios emplean respuestas ficticias, DOM aislados o periféricos simulados. Las pruebas no utilizan la pareja de demostración, SD física, terminales SAS ni lectores reales.

## Compilación y contratos

| Ejecución | Resultado | Log |
|---|---|---|
| Pruebas unitarias frontend | 40 aprobadas, 0 fallos | `qa-300-ui-frontend-final.log` |
| Validación de HTML y referencias | 57 páginas | `qa-300-ui-frontend-check-final.log` |
| Backend Babel | 225 archivos compilados | `qa-300-ui-backend-build.log` |
| Frontend Webpack | Compilación correcta después del ajuste SAS móvil | `qa-300-ui-frontend-build-final.log` |
| Preparación microSD | 10 aprobadas, 0 fallos | `qa-300-ui-microsd.log` |

## Suites UI

| Suite | Resultado y cobertura | Log |
|---|---|---|
| Reportes DOM | Fechas vacías, catálogos, filtros, paginación, popups, centavos y error de lectura | `qa-300-ui-reports.log` |
| Promociones y menú DOM | Plantilla en borrador, validación, envío único, recuperación de error | `qa-300-ui-promotions-menu-retest.log` |
| Reportes de carteras DOM | Tres reportes, columnas, ganancias bloqueadas y wagering | `qa-300-ui-reports-wallets.log` |
| Confirmación | Confirmar, cancelar y evitar acciones duplicadas | `qa-300-ui-confirmation.log` |
| Formulario gateway DOM | Campos vacíos iniciales, modelo opcional, ayuda y edición | `qa-300-ui-gateway-manual.log` |
| Gateway DOM | Columnas alineadas y autorización después del guardado | `qa-300-ui-gateway-page.log` |
| Cortesía en terminal | Recompensa inmediata, confirmación y una sola solicitud | `qa-300-ui-casino-loyalty.log` |
| Centro de riesgos | 360 máquinas, atención, filtros, pérdida de lectura y Base B de solo lectura | `qa-300-ui-room-dashboard.log` |
| Auditoría | Auditor y superadministrador, PDF, tickets, reportes y ajustes conforme a permisos | `qa-300-ui-audit.log` |
| Tickets térmicos | Depósito, cancelado, devolución, premio, retiro parcial, histórico, pendiente, texto largo, mixto, auditoría y logotipo ausente; todos de una página y ancho 80 mm | `qa-300-ui-receipt.log` |
| Centro de seguridad | Política, sesiones, terminales, tarjetas e incidentes | `qa-300-ui-security.log` |
| Calendario | Anclaje, scroll, modal, móvil y teclado | `qa-300-ui-calendar.log` |
| Interfaz lealtad | 11 pantallas a 1440 y 390 px, controles dentro del viewport; configuración de balance para superadmin | `qa-300-ui-loyalty-layout.log` |
| Menús y navegación | Guardado real, validación, reglas, segmentos, campañas, confirmaciones y puntos | `qa-300-ui-menu-transition.log` |
| Retiro | Dos premios parciales, devolución, retenciones previas y wagering de depósito bruto | `qa-300-ui-withdrawal.log` |
| Navegación general Chromium | 57 páginas, SAS, reportes, expediente, plantilla, ayuda, simulación, catálogo, Excel de 54 celdas numéricas, caja y 6 páginas móviles sin desbordamiento; 0 errores JS | `qa-300-ui-browser-all-verified.log` |

Las 16 suites produjeron resultados correctos. El recorrido general inicialmente conservó aserciones anteriores a la separación de plantillas promocionales y campañas. Se actualizaron únicamente esas pruebas para verificar el contrato vigente: fechas explícitas de jornada en Campañas y día actual en Reporte de puntos, plantilla de promoción en borrador, acción adicional de regla explícita y detalle de promoción. Los primeros intentos quedan registrados en sus logs de diagnóstico.

### Desbordamiento SAS en móvil, corregido y probado

La primera verificación completa detectó que `sasEvents.html` excedía un viewport de 390 px. La medición de geometría (`qa-300-ui-sas-mobile-before.log`) documentó un ancho de documento de 552 px y el campo de fecha final fuera de pantalla, causado por los filtros flex sin ajuste. La tabla de 1,910 px estaba contenida en su propio scroll de 390 px, según diseño del reporte.

Se aplicó una cuadrícula de una columna debajo de 650 px únicamente a los filtros de eventos de gateways/SAS, con botones que pueden pasar a otra fila. Se añadió una verificación de navegador que consulta el período SAS en móvil, prueba scroll horizontal dentro de la tabla con datos y confirma que todos los controles caben en el viewport. La compilación y el retest final pasan; `gateways`, `sasEvents`, `createPromotion`, `rules`, `reporteZonas` y `ventas` registran `overflow:false` a 390 px.

### Centro de riesgos con 300+ máquinas

- API ficticia con transición de 0 a 1 máquina mediante actualización automática y 360 por actualización manual.
- Ocho zonas de tamaños reales del escenario (45, 39, 50, 51, 38, 40, 47 y 50). El total refleja 360 y la Zona 4 mantiene 51.
- Tres alertas activas con severidades distintas. Se selecciona M-176 con saldo simulado de $1,250.00, se registra una atención por supervisor y permanece como incidencia vigente. El filtro de Zona 1 y solo alertas muestra M-024; la lectura fallida bloquea una nueva atención.
- El auditor consulta Base B con permisos de lectura y carece del botón de atención. El escenario verifica ausencia de desbordamiento del panel a 430 px y ausencia de excepciones del navegador.
- Los tests puros de geometría comprueban 1, 360, 1,000 y 1,401 máquinas únicas, zonas desiguales, conteos y posición estable ante refresh y severidad. La carga de laboratorio no acredita que hayan sido conectadas físicamente 300 o más máquinas.

## Gateway e IoT simulados

La suite completa de Node se dividió en tramos para evitar la interrupción del ejecutor de Windows durante un comando largo. Resultados únicos de las 16 suites de archivos:

| Tramo | Aprobadas | Omitidas | Log |
|---|---:|---:|---|
| AFT, autorización/heartbeat/pantalla, fixture, motor simulado e historial | 54 | 1 | `qa-300-ui-gateway-first.log` |
| Ciclo SAS, arranque con máquina apagada | 1 | 0 | `qa-300-ui-lifecycle-first.log` |
| Reintento de capabilities | 1 | 0 | `qa-300-ui-lifecycle-retry.log` |
| Reinicio, caída, desconexión y configuración incorrecta | 5 | 0 | `qa-300-ui-lifecycle-rest.log` |
| Medidores, display, identidad, cuarentena, actualización y estado | 46 | 0 | `qa-300-ui-gateway-rest-a.log` |
| Entrega de reportes y ciclo RFID | 39 | 0 | `qa-300-ui-gateway-rest-b.log` |
| **Total** | **146** | **1** | **147 pruebas únicas, 0 fallos en los tramos** |

La prueba omitida `singleton real impide dos vigilantes y permite volver después de cerrarlo` se restringe explícitamente a Linux, al usar sockets Unix. La prueba simulada del mismo singleton sí pasó.

La suite Python de calibración y configuración de periféricos pasó 28 de 28 en Ubuntu WSL. Un alias temporal de `node.exe` de Windows proporcionó Node al único caso de Python que lo requiere. Log final `qa-300-ui-python-retest.log`.

Los ensayos C `parser-test.c` y `startup-test.c` no se compilaron debido a la falta de GCC y pkg-config en el entorno disponible. La suite Node sí ejecutó los motores SAS simulados, reintentos, medidores, ciclo de sesión, autorización y actualizaciones. Queda pendiente una validación física de Raspberry Pi, USB/FTDI, RFID PC/SC, pantalla táctil, comunicaciones SAS y red de sala, así como compilación y pruebas C en Linux con sus dependencias.
