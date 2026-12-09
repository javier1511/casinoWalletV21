# Revisión de calidad — CasinoWallet2 (30 de noviembre de 2026)

## Alcance

- Gemini recibió una copia de código preparada para revisión estática, sin las bases reales ni credenciales de la instalación.
- Inventario: 645 archivos; 312 examinados directamente por Gemini. Sus nueve hallazgos fueron contrastados con el código vigente.
- La validación local incluye backend, frontend y simulador de casino-node. No equivale a una certificación de hardware, fiscal ni de todos los escenarios de producción.

## Correcciones verificadas

| Área | Resultado |
| --- | --- |
| Registro de clientes | Las cuatro carteras comienzan en cero. Los movimientos posteriores conservan sus flujos contables. |
| Cancelaciones | Autorización, identidad del operador, turno y jornada abiertos, y confirmación reciente de contraseña. |
| Jornadas | Validación de calendario, orden cronológico y reapertura de la última jornada conservando su hora original. |
| Auditoría A/B | Relación exacta entre canje de cortesía y movimiento de cartera; fecha operativa y publicación coherentes. |
| Puntos y canjes | Fecha operativa durante la madrugada; altas y canjes nuevos requieren jornada abierta. Se respetan reintentos ya registrados. |
| OCR | Autenticación y permisos antes de procesar archivos; límite de 8 MB por archivo, dos imágenes y tiempo máximo de consulta. |
| Reportes | Sumas en centavos, saldos instantáneos sin duplicación, reposiciones incluidas en el reporte correspondiente y total de pago Balance explícito. |
| SAS | Lectura de los campos canónicos de telemetría y último evento. |
| Carteras | Fecha y hora actualizadas en los movimientos indicados; redondeo de movimientos de promoción sin alterar otras carteras. |

También se corrigieron los auxiliares de prueba del simulador para probar la operación acotada vigente y evitar conflictos de archivos temporales en Windows. La prueba de carga conserva la estructura canónica de A en memoria.

## Restricciones respetadas

- No se modificó el esquema definitivo de A ni B, ni se reemplazaron las bases de la demo.
- Se mantienen las fórmulas de retención, devolución y wagering vigentes.
- No se actualizó la microSD, ni se ejecutaron movimientos de dinero o pruebas con las máquinas físicas.
- La centralización de promociones y sorteos en campañas pertenece al trabajo funcional pendiente; los cálculos y formatos de referencia no constituyen una integración terminada.

## Resultados finales

| Validación | Aprobadas | Fallidas | Omitidas |
| --- | ---: | ---: | ---: |
| Backend (suite completa) | 989 | 0 | 1 |
| OCR (regresión adicional) | 1 | 0 | 0 |
| Frontend | 25 | 0 | 0 |
| Casino-node | 139 | 0 | 1 |
| Preparación de microSD simulada | 9 | 0 | 0 |
| **Total** | **1163** | **0** | **2** |

- Compilación de backend con Babel: correcta.
- Compilación de frontend con Webpack: correcta; 56 páginas verificadas.
- Pruebas DOM adicionales de reportes y carteras: correctas.
- Las pruebas sobre las bases se ejecutaron con datos aislados o en memoria.
