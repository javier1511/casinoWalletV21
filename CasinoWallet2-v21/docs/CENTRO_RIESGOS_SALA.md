# Centro de riesgos de sala

Ruta del menú: **Indicadores y sala → Estado de la sala · Mapa 3D**.

## Visualización

- La sala es una distribución lógica circular, no un plano físico. Cada columna se obtiene de una máquina registrada en el inventario actual de `GET /analytics/health`. Se crean sectores a partir de las zonas que contienen máquinas. No se reservan espacios para un número determinado de máquinas y una sala vacía permanece vacía.
- El alta de una máquina se refleja en la siguiente consulta automática (30 segundos mientras la página esté visible); también existe actualización manual. Las etiquetas de zona indican el total real, incluso al filtrar solo alertas. Las máquinas sin zona aparecen como «Sin zona».
- Rotación automática y manual, pausa, zoom, selector accesible de máquina, filtros de zona y prioridad. Al seleccionar una alerta vinculada a una máquina se enfoca en el mapa. Una alerta general de sala no inventa una ubicación física.
- El verde representa disponibilidad, azul sesión activa, gris desconexión o fuera de servicio, amarillo/naranja advertencia y rojo incidencia crítica. El color y la altura priorizan el riesgo. Los KPI de conexión, ocupación y riesgo son inclusivos y pueden coincidir; no se deben sumar. La lectura de crédito se indica como observada y no equivale a saldo transferible.

## Atención y trazabilidad

`GET /analytics/room-alerts` consulta los episodios de riesgo persistidos (no crea registros). Los avisos se deduplican mientras continúe la condición. La ausencia de telemetría no constituye evidencia de que un problema anterior desapareció.

En A, los roles autorizados pueden seleccionar una alerta pendiente y **Marcar como atendida**, ingresando una observación. `POST /analytics/room-alerts/:id/attend` obtiene el empleado de la sesión autenticada, registra la fecha y hora y conserva los eventos de detección, atención y resolución. Atendida no equivale a resuelta; un riesgo atendido permanece visible hasta que se verifica el cambio de condición. La atención no altera fondos, contadores, tickets, premios ni movimientos contables. Una nueva recurrencia crea un episodio distinto.

Los eventos puntuales de seguridad (presentación simultánea de RFID, conflicto de sesión web, transferencia de sesión denegada y acceso de terminal denegado) se archivan en el historial al registrar su revisión, sin afirmar que una condición física fue resuelta. Se incorporan eventos reales registrados por el Centro de Seguridad durante las últimas 24 horas y no se publica su contenido privado. La bitácora de atención en A es de sólo anexado: el esquema impide actualizar o borrar sus eventos.

En B, la consulta está publicada en el perfil de auditoría explícito, es de solo lectura y omite datos personales del operador y notas libres. El panel diferencia la fecha de escaneo de riesgos de la consulta de datos; si se pierde comunicación o un escaneo no está vigente, conserva la última lectura y no presenta un cero como ausencia comprobada de alertas.

### Señales instrumentadas

El detector utiliza evidencia disponible de comunicación de máquina, puerta, transferencias AFT en máquinas sin sesión, crédito físico SAS verificado sin sesión ni transferencia pendiente, recuperaciones financieras, conciliaciones en revisión, segunda revisión excepcional y créditos retenidos. Los estados de máquina se comprueban aproximadamente cada 15 segundos y los agregados generales (consistencia de tarjetas, reservas promocionales vencidas, folios emitidos frente a acumulación comprobada y publicación de auditoría pendiente) cada minuto. No se interpreta una tarjeta presentada en dos terminales como prueba de clonación o culpabilidad de un cliente.

No se generan alertas de sensores no instrumentados (temperatura, por ejemplo), ni se estiman diferencias fiscales o de caja sin conciliaciones comprobadas. Esas señales deberán integrarse cuando exista una fuente de evidencia confiable. Las comprobaciones del mapa no modifican el módulo fiscal ni los movimientos operativos.

## Informes relacionados

Máquinas por zona separa el inventario actual del rendimiento histórico, las sesiones completadas de las pendientes, y las comparaciones por periodo de los conteos de conexión actuales. Clientes por máquina muestra totales de todo el filtro, independientemente de la página que se consulta, con los desgloses disponibles de carteras. Los clientes únicos de distintas zonas no son aditivos porque una misma persona puede visitar varias zonas.

## Verificación

- `node --test frontend/tests/room-risk-map.test.cjs frontend/tests/room-dashboard.test.cjs`
- `npm --prefix tests/ui run test:room-dashboard` (Chromium; utilizar `PLAYWRIGHT_CHROMIUM_PATH` si se emplea una instalación local de Chrome).
- `npm --prefix tests/ui run test:reports-wallets`
- Las pruebas backend utilizan bases temporales y verifican el esquema canónico A y la proyección explícita hacia B. No sustituyen ni seleccionan las bases de la demo.
