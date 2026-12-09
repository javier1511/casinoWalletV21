# QA integral del backend · 1 de diciembre de 2026

## Resultado

**1070 pruebas aprobadas, 0 fallidas y 0 omitidas** en los 66 archivos de regresión existentes al iniciar la revisión. Las dos nuevas pruebas de carga `qa-300-cashiers.test.mjs` y `qa-300-machines.test.mjs`, incorporadas durante la revisión, se ejecutan por separado por los responsables de cada escenario de carga.

| Grupo | Archivos | Aprobadas | Fallidas | Omitidas | Registro |
|---|---:|---:|---:|---:|---|
| API, auditoría, caja, apuestas y primeros reportes | 25 | 484 | 0 | 0 | `qa-300-backend-group1.log` |
| Operaciones, promociones, campañas, seguridad y alertas | 25 | 320 | 0 | 0 | `qa-300-backend-group2.log` |
| Contratos, esquemas, conciliación, fuentes y telemetría | 14 | 172 | 0 | 0 | `qa-300-backend-group3-final.log` |
| Recuperación financiera | 1 | 49 | 0 | 0 | `qa-300-backend-recovery.log` |
| Integración backend + casino-node con SAS simulado | 1 | 45 | 0 | 0 | `qa-300-backend-dispatch-retest.log` |
| **Total** | **66** | **1070** | **0** | **0** | |

Las ejecuciones monolíticas de `npm.cmd --prefix backend run test:all` terminaron prematuramente durante varias interrupciones de proceso/turno y no llegaron al resumen de Node. Se conservan los registros parciales `qa-300-backend-all.log`, `qa-300-backend-retry.log` y `qa-300-backend-complete.log`. Las cinco ejecuciones finales cubren todos los archivos originales, sin reducir las aserciones ni cambiar la concurrencia de cada grupo (`--test-concurrency=1`). `qa-300-backend-group3-final.log` evita contar dos veces los archivos repetidos en un grupo anterior mientras se incorporaban los nuevos escenarios de carga.

## Corrección comprobada del arnés de integración SAS

La integración se omitía automáticamente porque buscaba casino-node exclusivamente en el layout histórico de un repositorio hermano. Esta copia contiene `casino-node/` dentro del proyecto. Se adaptaron las rutas de los archivos de prueba a ambos layouts. La primera ejecución completa descubrió además que el restablecimiento de datos temporales no limpiaba registros hijos de las funcionalidades incorporadas (por ejemplo, los eventos de registro de lealtad). El primer caso pasó y los otros 44 fallaron por restricciones de claves foráneas al preparar sus fixtures. Se corrigió la limpieza de fixtures en orden de dependencias, manteniendo las claves foráneas activadas. Las 45 pruebas pasaron en la repetición, incluyendo HTTP y HMAC entre servicios, recuperación de cargas, reintentos idempotentes y conciliación con el motor SAS simulado.

## Revisión de los resultados anteriores de Antigravity

- QA-CW-01 a QA-CW-04 aprobados en la nueva ejecución, incluidas aperturas tardías, fechas reales, segundo valor nulo y protección de folios después del sorteo.
- QA-INT-01 a QA-INT-03 aprobados, incluidas plantillas de promoción, más de 1000 folios, PDF de 250 folios, anulación parcial y despacho diferido tras inicio del sorteo.
- SEG-01 a SEG-03 aprobados, incluidas coordinación defensiva de sesiones y terminales, revocación y permisos.
- Los contratos canónicos de esquema y la paridad de reportes A/B pasaron. El esquema incompatible se rechaza antes de efectuar DDL o transformar una pareja anterior.
- Los retiros, retenciones registradas, comprobantes y reportes fiscales reales se conciliaron en las pruebas existentes. El repositorio todavía carece de un motor de perfiles fiscales configurable. La revisión verifica la aritmética y la trazabilidad implementadas, no constituye una determinación fiscal legal.
- La prueba integrada de cancelación de ingreso por reposición de tarjeta confirma que se conserva el nuevo UID y no se altera la cartera.

La conservación de ganancias promocionales bloqueadas al vencer/cancelar continúa pendiente de definir su resolución administrativa posterior. El sorteo usa `coin_in_amount` para Coin In y `balance_machine_win` para créditos redimibles agotados, conforme a la semántica implementada y probada. La aceptación de esas políticas de negocio y la comprobación de una sala física siguen fuera de las pruebas automatizadas.

## Aislamiento

Las pruebas de base de datos se ejecutaron en archivos temporales o memoria, con `CASINO_FINANCIAL_TEST=1`. No se seleccionó, reemplazó ni escribió la pareja A/B de la demo desde esta revisión. No se contactó una Raspberry ni se efectuaron operaciones reales de juego o dinero. Los cambios de código se limitaron al arnés de pruebas de integración.
