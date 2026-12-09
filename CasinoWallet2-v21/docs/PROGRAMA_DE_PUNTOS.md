# Programa de puntos de CasinoWallet2

## Configuración

El usuario con rol `admin` entra en **Programa de lealtad → Equivalencias de puntos**. Ni el operador de caja, marketing, auditor ni superadmin pueden modificar estas equivalencias. El backend también comprueba el permiso.

Los orígenes monetarios utilizan esta fórmula:

`puntos = importe elegible en MXN × puntos configurados / importe de equivalencia`

Por ejemplo, si la equivalencia es 2 puntos por cada $100, un importe elegible de $500 genera 10 puntos y uno de $75 genera 1.5 puntos. Se conservan hasta cuatro decimales.

| Origen | Importe o evento que se considera |
| --- | --- |
| Depósitos | Importe bruto recibido en efectivo, tarjeta y dólares en MXN, antes de reserva y custodia. Excluye la reposición de tarjeta, el fondo de caja, la cortesía y las promociones. |
| Coin In | Importe de Balance jugado durante una sesión SAS liquidada. |
| Premios (Coin Out) | Premios generados en el juego de Balance de una sesión liquidada. |
| Ganancia neta (Win) | Diferencia positiva entre premios y Coin In de Balance. |
| Visita | Una sesión válida liquidada por cliente y día operativo. |
| Registro | Un alta de cliente nuevo. |
| Cumpleaños | Una acreditación anual el día de cumpleaños. |
| Evento | Participación registrada en una actividad de tipo evento vigente. |
| Puntos libres | Asignación por personal autorizado, con cantidad y motivo. |

Si no se habilita la combinación de orígenes monetarios, se puede activar únicamente uno de los cuatro primeros. Los demás orígenes pueden coexistir. Los cambios de equivalencias de acumulación se aplican a eventos nuevos y no recalculan depósitos o sesiones anteriores. El vencimiento de puntos se configura en días; cero significa sin vencimiento.

Los eventos nuevos de depósito conservan su importe bruto en centavos. Las acreditaciones ya registradas y eventos anteriores pendientes mantienen la base neta original. Una regla de depósito de $100 y una equivalencia de un punto por $100 recibido toman los $100 completos, aunque después de la reserva se acrediten $92.50 en Balance.

## Canje y consulta

La equivalencia de **canje por cortesía** es independiente de la acumulación. Por ejemplo, 100 puntos por $50 de cortesía: el cliente gasta esos 100 puntos y recibe $50 en su cartera de cortesía, no en Balance ni en promociones. El catálogo permite indicar los puntos que cuesta cada producto o servicio, su imagen y descripción.

Desde la pantalla de la máquina, **Mis puntos** → acercar la tarjeta → **Cambiar puntos por cortesía** → confirmar. El sistema acredita la cortesía y descuenta los puntos en la misma transacción, emite un folio y marca la operación como entregada automáticamente. No requiere que el personal registre una entrega. El catálogo de productos y servicios, en cambio, sí conserva la entrega pendiente. Cada canje de cortesía utiliza el bloque configurado en Equivalencias de puntos.

El apartado **Puntos de clientes / asignación** permite consultar puntos y movimientos, así como realizar asignaciones libres cuando estén habilitadas y el usuario tenga permiso. Los canjes requieren suficiente saldo de puntos y las validaciones correspondientes de tarjeta y sesión.

## Campañas, reglas y CRM

El CRM permite formar y editar segmentos de clientes. El identificador del segmento permanece estable al cambiar su nombre o integrantes, de modo que las campañas que lo utilizan conservan su vínculo. Al seleccionar varios segmentos, alcanza con pertenecer a uno. Una campaña sin segmentos abarca todos los clientes.

Las reglas definen evento, condiciones, alcance del acumulado y frecuencia. Se pueden guardar reglas con condiciones y sin acciones. Las campañas vinculan esas reglas con las promociones que se deben entregar. Las acciones independientes de puntos, categoría y SMS permanecen disponibles según el motor de reglas. Cada regla vinculada que cumpla sus condiciones puede activar la campaña. El estado y la vigencia de la promoción y la campaña deben permitir la entrega en el día operativo del evento.

El depósito individual, los depósitos acumulados, su promedio y los tramos de reglas utilizan el importe bruto recibido en efectivo, tarjeta y dólares, excluyendo ventas anuladas y respetando los límites del evento. Se suman centavos antes de evaluar los umbrales para conservar las comparaciones exactas.

Una promoción con modalidad automática por campaña se acredita mediante la operación de asignación autorizada del motor. La modalidad con confirmación genera una reserva pendiente para el operador. Cuando varias campañas califican para el mismo evento y la misma promoción, se evita una segunda asignación. Una regla de puntos compartida también conserva una única entrega por evento o periodo según su frecuencia. Las campañas muestran las entregas, reservas, puntos asignados y anulados para verificar el resultado.
