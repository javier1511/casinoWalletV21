# Cómo configurar promociones y reglas

## 1. Crear la campaña

Nombre e importe identifican el beneficio. Las fechas son días operativos: si la jornada sigue abierta durante la madrugada, sigue siendo esa misma jornada.

La hora inicial limita el comienzo de la primera jornada de campaña. La hora final se aplica a la última jornada y se ancla a la fecha real en que abrió. Si la jornada abre por la tarde y finaliza a las 03:00, vence esa madrugada. Sin hora final, vence al cerrar el último día operativo. Para horarios recurrentes de entrega, agrega una condición de hora en la regla.

| Modalidad | Cómo se obtiene | Cuándo se acredita |
|---|---|---|
| Por operador | El empleado asigna desde Clientes | Al activar, si el cliente está disponible |
| Por regla con confirmación | La regla reserva un beneficio; se confirma en Reglas | Al activar, después de confirmar |
| Automática por regla | Un evento válido cumple las condiciones | Al activar, sin confirmación adicional |

Asignar y activar son pasos distintos. Una asignación puede quedar disponible mientras existe otra promoción activa o el cliente está jugando. El bloqueo de sesiones y la verificación de carteras continúan aplicándose.

Las ganancias bloqueadas pueden seguir jugándose conforme a la política vigente. Conservarlas al vencer no las convierte por sí solo en saldo retirable. Se conserva su origen y tratamiento de resolución.

## 2. Elegir el evento

El evento indica **cuándo se evalúa**: depósito, registro, cambio de categoría, inicio/actualización/cierre de sesión o un cambio de promoción. No es el periodo de los datos.

Los parámetros de un depósito actual sólo aparecen para `Depósito realizado`. Los de una sesión terminada sólo aparecen para `Sesión de máquina terminada`. Esto evita condiciones que nunca podrían cumplirse por faltar el dato del evento.

## 3. Elegir qué datos se consultan

| Periodo | Datos incluidos |
|---|---|
| Día operativo actual | Toda la jornada del evento, incluidos movimientos anteriores a crear la regla |
| Últimos N días | Jornada del evento y N−1 días anteriores, con ambos extremos incluidos |
| Campaña | Desde el inicio de la campaña hasta el día del evento |
| Desde creación | Movimientos posteriores a guardar la regla; también distingue registros creados dentro del mismo segundo |
| Historial | Todos los datos disponibles hasta el corte del evento |

Coin in acumulado suma sesiones **completadas**. Coin in de la sesión terminada consulta sólo la sesión que disparó el evento. Las sesiones abiertas no aportan importes provisionales a ese acumulado.

Ejemplo: había $700 apostados en sesiones terminadas de la jornada; después de crear la regla termina otra sesión con $400. El coin in del día es $1,100 y el de esa sesión es $400. En “Desde creación” sólo entra lo posterior a crear la regla.

Los eventos pendientes conservan el corte del depósito o de la sesión. Un reintento no incorpora depósitos posteriores para recalcular el derecho original. Los límites de beneficios se vuelven a comprobar al escribir.

## 4. Condiciones y repetición

Todas las condiciones se unen con **Y**. Para aceptar varias categorías o días, usa `in` con una lista, por ejemplo `1,2,3`. Semana: lunes=1, domingo=7. Cliente nuevo: días desde registro entre 0 y 7, por ejemplo.

`>= 100` permite 100 o más; `= 100` exige exactamente 100. El comparador no decide cuántas veces se entrega el bono.

| Repetición | Ejemplo |
|---|---|
| Cada evento válido | Dos depósitos reales distintos de $100 pueden producir dos beneficios |
| Una entrega en el periodo | El segundo evento válido no vuelve a entregar esa campaña dentro del periodo |
| Cada nuevo tramo acumulado | Tramo $1,000: acumulado $1,000 entrega uno; $1,500 no agrega otro; $2,000 entrega otro |

En tramos, la base de acumulación se selecciona automáticamente cuando existe una sola condición acumulativa compatible. Si hay varias, se elige cuál genera los tramos. El límite de entregas es opcional. Si se deja vacío, se entregan todos los beneficios correspondientes a los tramos completos. Un movimiento que alcanza varios tramos puede generar varias asignaciones; sólo una puede activar capital a la vez. Los tramos usan periodos con inicio fijo, no ventanas móviles de N días.

El límite cuenta por **cliente y campaña** dentro del periodo. Incluye beneficios asignados y reservas pendientes. Cancelar o vencer no borra un beneficio del contador ni vuelve a liberar ese mismo tramo. Si varias reglas entregan la misma campaña, comparten ese contador. El parámetro “cantidad de promociones” cuenta todas las campañas; el parámetro de campaña consulta sólo la elegida.

Dos reglas coincidentes para el mismo movimiento y campaña no duplican el bono. La prioridad más alta se evalúa primero. Las acciones de categoría de menor prioridad no sustituyen una decisión ya tomada por otra de mayor prioridad.

## 5. Probar y confirmar

El demo utiliza un cliente existente y la regla del formulario. Muestra periodo, dato consultado, operador, valor esperado y cumplimiento. No guarda reglas, categorías, promociones ni saldos.

El depósito del ejemplo es hipotético: alimenta “depósito actual”, **no se suma al acumulado real**. Para condiciones de una sesión, indica una sesión terminada que pertenezca al cliente. Los resultados describen propuestas; la ejecución real vuelve a validar vigencia, límites y disponibilidad. El demo no reproduce cadenas completas de eventos derivados.

En las entregas pendientes, “Ver por qué corresponde” abre la evaluación que reservó el beneficio. Confirmar registra una sola asignación; repetir la confirmación devuelve la misma. Una campaña vencida, modificada o un movimiento cancelado bloquean la confirmación con una explicación.

Crear una campaña de modalidad automática no entrega nada sin una regla activa. Crear una regla no reenvía eventos anteriores. Cambiar una categoría tampoco genera beneficios por una bandera antigua de autoasignación.
