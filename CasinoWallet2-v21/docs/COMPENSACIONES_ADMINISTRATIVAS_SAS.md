# Compensaciones administrativas de cargas SAS no conciliadas

## Qué se incorporó

En `operacionesSas.html` aparece el botón **Compensar cliente y liberar máquina** para administradores cuando la sesión está `needs_review` y mantiene una carga pendiente. Utiliza el expediente excepcional existente: propuesta del primer administrador, aprobación de un segundo administrador distinto, comprobaciones de crédito físico cero y ausencia de juego/retiros intermedios, y cuarentena persistente de la transacción SAS en la Raspberry.

Esta opción es una **compensación extraordinaria del casino**, no una devolución AFT ni una prueba de que el dinero nunca llegó a la máquina. Conserva el importe que el cliente ya tenía y le acredita una cantidad adicional. Si el cliente tenía $100 y la carga pendiente de $100 nunca se contabilizó, aceptar una compensación de $100 deja el balance del cliente en $200, no en $100.

## Condiciones de seguridad

- `EXCEPTIONAL_COMPENSATION_ENABLED=1` habilita exclusivamente esta opción; `EXCEPTIONAL_NO_MOVEMENT_ENABLED` sigue controlando por separado el cierre sin movimiento.
- `EXCEPTIONAL_COMPENSATION_MAX_MXN=500` limita cada compensación (valor de prueba, configurable).
- Solo cargas pendientes o en proceso de **saldo normal**, sin promociones ni cortesías.
- Una carga y una sesión sin movimientos previamente contabilizados, sin otra sesión activa irregular en esa máquina y con recuperación `needs_review`.
- Dos administradores diferentes, reautenticación web existente y manifestaciones explícitas sobre crédito cero, ausencia de movimientos y resultado AFT desconocido.
- Si la Raspberry no confirma `quarantine` para el ID original, no se ejecuta el crédito ni se libera la sesión.
- Abono, asiento de cartera, registro `exceptional_compensations`, cancelación de la carga y comando, cierre de sesión y cierre de recuperación en **una única transacción SQLite**.
- Unicidad por sesión, folio de resolución y referencia contable `ADMIN_COMPENSATION:<uuid>`, sin posibilidad de acreditar dos veces la misma sesión.
- El asiento usa `adjustment_credit` por compatibilidad con el esquema actual de cartera y distingue el concepto en la referencia, descripción y tabla específica de auditoría.

## Reporte

Abrir `reporteCompensacionesSas.html` desde el enlace de Operaciones SAS. Filtros por fechas de **día operativo**, sesión, máquina y cliente. Muestra totales MXN, saldo anterior/posterior, primer/segundo administrador, folio, referencia AFT original y el concepto. Permite exportar CSV; el CSV filtra los mismos registros. Los reportes de solo lectura están restringidos a administradores. Si hay más de 5,000 resultados se indica que la vista/archivo está truncado y se requieren filtros.

Endpoints del backend:
- `GET /api/recovery/compensations`
- `GET /api/recovery/compensations.csv`
- Los endpoints preexistentes `resolution-options`, `resolutions`, `approve` se amplían con `compensateClient`.

## Caso detectado: sesión 1, IGT-001

Datos recibidos en los diagnósticos de laboratorio del 22/10/2026, **antes** de ejecutar la nueva funcionalidad:

| Dato | Observación |
| --- | --- |
| Día operativo | 2026-10-15 |
| Cliente / sesión / máquina | 1 / 1 / IGT-001 |
| Transferencia pendiente | `LD49BF28B41273AE1D0` |
| Carga sin resolver | $100.00 MXN |
| Estado de sesión | `active` |
| Carga / comando | `processing` |
| Recuperación | `needs_review`, `AFT_EVIDENCE_UNAVAILABLE` |
| Saldo inicial registrado de la sesión | $100.00 MXN |
| Saldo descontado por una carga confirmada | $0.00 MXN |
| Evidencia actual del crédito físico | No verificada |
| Transferencia histórica hallada | `RESET1792033159` (no corresponde a la carga actual) |

**No consta que la compensación se haya ejecutado.** El abono y su número de folio aparecerán en el reporte **solo después** de que los dos administradores realicen el procedimiento y el gateway confirme la cuarentena.

## Verificación realizada sobre copia aislada

- 40 páginas con enlaces y recursos locales verificados.
- Webpack 5: compilación del frontend exitosa.
- Babel: 116 archivos compilados correctamente.
- Prueba aislada con SQLite temporal en memoria: política deshabilitada, límite por importe, carga con promoción, instantánea obsoleta, propuesta idempotente, segundo administrador independiente, fallo de cuarentena sin abono, crédito por única vez, liberación de sesión, creación del asiento, totales y CSV. **Todas superadas**.

No se ha hecho prueba de extremo a extremo contra tu máquina IGT real ni contra tu SQLite de laboratorio. Los resultados positivos provienen de pruebas aisladas y compilación, no de una transferencia SAS física.

## Instalación

El ZIP contiene `backend/src`, `backend/build`, `frontend` y `frontend/dist`, con `.env` de laboratorio preparado con `EXCEPTIONAL_COMPENSATION_ENABLED=1`. Mantén las bases de datos SQLite actuales y los historiales AFT, sin sustituirlos por archivos del ZIP. En Windows, reinicia el backend para que aplique el esquema nuevo. No hay cambios obligatorios en `casino-node` de la versión adjunta, porque ya implementa `/api/recovery/quarantine`. La cuarentena exige que ese gateway esté conectado y utilice el mismo ID de máquina que el backend.
