# Validación de CasinoWallet2 v17

Pruebas realizadas sobre código de esta entrega, usando SQLite temporal. No se abrió la base de datos de trabajo del usuario para modificarla.

| Comprobación | Resultado |
|---|---:|
| Suite completa backend | 877 aprobadas, 0 fallidas, 0 omitidas |
| Pruebas combinadas backend/gateway incluidas en la suite | 42 aprobadas |
| Suite propia de `casino-node` recibido | 71 aprobadas, 0 fallidas, 0 omitidas |
| Contratos estáticos frontend | 5 aprobados |
| HTML y referencias locales | 46 páginas verificadas |
| Casos nuevos de base y reportes, incluidos en backend | 21 aprobados |
| Revalidación de esquema y contratos después del formato SQL | 26 aprobadas |
| Interacción de reportes con DOM simulado | Aprobada |
| Instalador sobre original, v15 y v16 | 10 comprobaciones aprobadas |
| Compilación backend y frontend | Babel y Webpack correctos |

## Cobertura nueva

- Base vacía con versión e identidad propias. No contiene usuarios, clientes, sesiones ni promociones importadas.
- Rechazo de base anterior: comparación de bytes antes/después sin cambios.
- Apertura repetida v17 conserva identidad, datos y saldos. El comando de preparación no borra una base v17 existente.
- Selección de ruta nueva con `.env` conservado; la configuración local tiene prioridad sobre una ruta antigua del entorno.
- Dos campañas con el mismo nombre permanecen separadas por ID. Sumas en centavos enteros, incluidos 1.01, 2.02, 1.15 y 0.75.
- Asignación, activación y actividad en diferentes jornadas; las consultas anteriores no absorben acumulados posteriores como si fueran movimientos del primer día.
- Reservas pendientes no se presentan como saldo activado. Repetición de un mismo cambio no crea movimiento duplicado; rollback financiero revierte el movimiento de reporte.
- Apuestas, premios, liberación, vencimiento y cancelación registrados por separado.
- Autor de regla tomado de la sesión autenticada, ignorando un `created_by` falso enviado por el cliente.
- Creación por día operativo, archivo con conservación de detalles, filtros y paginación. Fechas de ejecución independientes de creación.
- Fechas inexistentes o invertidas, paginación inválida, identificadores y filtros inválidos rechazados por la API.
- Inventario HTTP de 142 rutas: acceso sin credenciales, lecturas autenticadas y flujos de negocio seleccionados. Las pruebas de promoción/reglas, caja, cierres, concurrencia, expiración, fuentes mixtas y reintentos forman parte de la suite completa.
- DOM simulado de ambos reportes: fechas vacías, catálogo de eventos, 10 columnas de reglas/14 de promociones, detalles en popup, paginación con filtros estables, representación de centavos y texto externo sin interpretar HTML. Una consulta fallida limpia la tabla y deshabilita exportación.
- Instalador: revisión sin escritura, servicios detenidos, copias de respaldo, repetición idempotente, bloqueo de archivos con cambios locales, preservación de `.env`, base anterior y selección local de base.

## Límites de la comprobación

El Chromium del entorno no pudo abrir su socket de proceso (`Operation not permitted`). Las interacciones de los dos reportes se verificaron con JSDOM; no se presenta la revisión visual completa ni la descarga real de Excel en navegador como aprobadas. El script de navegador permanece disponible en `tests/ui`.

La Raspberry y la máquina físicas no estuvieron conectadas. Las pruebas de gateway e integración usan el código recibido y motores simulados; no certifican el encendido del monitor, la placa SAS física ni todas las combinaciones posibles de hardware.

El ZIP contiene fuente, instalador y documentación. No incluye dependencias, compilados, bases antiguas, resultados de laboratorio ni archivos comprimidos anidados. `.env` coincide byte por byte con el original recibido.
