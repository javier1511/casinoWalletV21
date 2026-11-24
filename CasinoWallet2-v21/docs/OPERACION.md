# Operación desde el frontend

## Vendedor desde celular

1. Abre la dirección HTTPS del casino e inicia sesión. No copies JWT ni uses Postman.
2. En Ventas busca al cliente. El saldo y nombre aparecen en el resumen; los datos completos quedan plegados.
3. En **Ingresos de caja**, captura el depósito en efectivo, tarjeta o dólares. El resumen muestra lo recibido, la base, la reserva y el importe que se acredita en custodia.
4. Pulsa Vender una sola vez. Mientras se procesa, el botón se deshabilita.
5. La respuesta muestra el comprobante digital guardado. Pulsa **Imprimir PDF** para abrir el ticket de 80 mm en el visor del navegador. En ese visor, selecciona la impresora térmica y el tamaño de papel de 80 mm.

Para cobrar un reemplazo de tarjeta, una cuenta de administrador o moderador captura el importe en **Ingresos de caja → Reposición de tarjeta**. Al confirmar el importe se abre el popup para leer la tarjeta nueva. **Vender** registra el cobro y el reemplazo juntos. El cobro aparece por separado en caja y en el comprobante.

Si la respuesta se pierde después de registrar la venta, el siguiente intento dentro de esa misma pestaña conserva la clave y solicita la misma operación. No cambies el cliente/importes ni abras otra pestaña para intentar repetirla. Si cerraste la pestaña, consulta Comprobantes antes de hacer una venta nueva.

Los vendedores ven sus comprobantes; administrador y moderador pueden consultar los de otros usuarios. Al cancelar una venta, su comprobante conserva la fotografía original y muestra el estado actual cancelado. No representa un documento fiscal.

## Administrador

- El rol `admin` puede entrar en **Registro de usuarios** y crear cuentas de cualquier rol.
- Mi cuenta cambia tu contraseña sin comandos; necesitas conocer la actual.
- El navegador conserva una sesión con expiración e inactividad. El acceso termina al cerrar sesión o cuando expira; no hay credenciales permanentes en localStorage.
- Las acciones sensibles solicitan una confirmación reciente de contraseña. Dentro de los siguientes cinco minutos, en la misma sesión, no vuelven a pedirla para cada botón.
- El PIN del jugador no forma parte de este flujo.

## Recuperación

Se conservan las acciones separadas:

**Diagnosticar:** consulta evidencia y estado. No solicita carga ni retiro físico. Los diagnósticos existentes pueden terminar la contabilización administrativa de un no envío que esté demostrado por el protocolo; no debe confundirse con un simple visor de logs.

**Conciliar AFT:** busca y valida la operación original y puede aplicar su carga contable; no inicia el cierre ni un nuevo retiro.

**Recuperar y cerrar:** puede ejecutar el retiro y liquidar la sesión. Requiere autorización y condiciones verificables.

**Resolver excepción:** cierre administrativo sin movimiento de saldo para el caso limitado siguiente.

Los lotes existentes de recuperación se conservan; no se introdujo una certificación de rendimiento para 300 máquinas ni un nuevo algoritmo de paralelismo.

## Resolver excepción sin fondos contabilizados

Debe estar habilitada la política `EXCEPTIONAL_NO_MOVEMENT_ENABLED=1`. Esta política no sustituye comprobaciones ni debe utilizarse para ocultar fallos de producción.

El backend exige: una sesión activa, una sola carga incierta pendiente o processing, ningún débito/actividad de fondos de esa sesión, ningún cashout, identidad consistente del comando y de la instancia del backend, recuperación en revisión, y ausencia de otra sesión irregular que impida atribuir el estado de la máquina.

El primer administrador abre Resolver excepción. El sistema muestra máquina, cliente, sesión, importe y transferencia desde los datos reales. No hay descripción extensa obligatoria, referencias inventadas ni una frase que copiar. Debe confirmar personalmente tres observaciones, inicialmente desmarcadas:

- Crédito físico cero verificado.
- No hubo juego/retiros intermedios en el intervalo investigado.
- Acepta registrar el resultado como incierto, sin declarar una confirmación SAS.

El segundo administrador inicia sesión con su cuenta, verifica nuevamente y aprueba. El primero no puede aprobarse a sí mismo. Si los datos cambiaron, el sistema exige actualizar la propuesta y una nueva revisión independiente.

La ejecución pide al gateway una cuarentena durable de ese identificador. No envía `credit_transfer`, `cashout_all` ni otro comando SAS de dinero. Si hay una intención AFT o evidencia incompatible, o el gateway no responde, no se completa el cierre.

Si todo se valida, cancela carga y sesión, finaliza la recuperación por decisión administrativa y **no cambia el saldo del cliente**. Conserva `business_date`, expediente, responsables, evidencia y el resultado `transferOutcome: unproven`. Las confirmaciones y envíos tardíos para ese ID quedan bloqueados.

No se marca como una transferencia técnica exitosa. La observación de crédito cero no prueba por sí sola el no envío. La decisión asume una excepción administrativa documentada bajo la política del casino.

Los casos con fondos ya contabilizados no admiten este atajo. Tampoco se implementó una compensación genérica, un abono comercial o una resolución automática de discrepancias sin evidencia.

## La operación histórica LD49BF28B41273AE1D0

La instalación no altera esta operación ni afirma que se envió o no se envió. La nueva política evalúa su estado real cuando el administrador abre el panel. Que el código admita una excepción no significa que el caso pase sus condiciones automáticamente.

## Datos y seguridad operativa

No cambies CASINO_DB_PATH o AFT_DATA_DIR para quitar una alerta. Conserva recibos e intenciones. Si cambia la máquina física, la Raspberry o el almacén, revisa la asociación antes de permitir nuevos movimientos.

Las fechas visibles se formatean DD/MM/AAAA; los datos y filtros mantienen ISO cuando lo exige la API. El día operativo y el momento físico de una resolución son conceptos distintos.
## Auditoría con dos bases SQLite

El rol `superadmin` accede a **Auditoría**, incluidos los tickets y la administración de ajustes, y a **Reportes de auditoría**. Sus consultas y exportaciones de datos operativos usan B. El rol `auditor` ingresa desde el menú **Reportes** y consulta B. Cada cuenta puede administrar su propia contraseña en **Mi cuenta**.

Con una cuenta `admin`, crea las cuentas `auditor` y `superadmin` en **Registro de usuarios**. También puedes preparar las cuentas desde una terminal del servidor, en la raíz del proyecto.

```powershell
npm.cmd --prefix backend run setup:audit-user -- superadmin administracion-auditoria
npm.cmd --prefix backend run setup:audit-user -- auditor auditoria-turno
```

El comando solicita la contraseña sin mostrarla. Las cuentas nuevas entran directamente a la pantalla de su rol.

1. Como `superadmin`, abre **Administración de auditoría**, confirma tu contraseña y sincroniza para publicar la primera copia de B. Puedes ver la generación y la fecha de corte en el panel de Auditoría.
2. En **Auditoría**, busca clientes en un periodo y selecciona los que correspondan. Indica el periodo de exclusión. Revisa el detalle antes de escribir el motivo y confirmar.
3. Consulta el archivo y el historial del lote en **Administración de auditoría**. Usa la vista previa para recuperar un lote completo o un grupo de movimientos relacionados.

La copia se crea junto al archivo de A con el sufijo `.audit.sqlite`. La sincronización se ejecuta en un hilo separado. Los reportes ordinarios y sus exportaciones consultan la generación publicada de B. Las ventas y sesiones de A conservan sus registros originales. El archivo administrativo de A mantiene la evidencia del lote y sus recuperaciones.

Una sincronización posterior archiva los movimientos tardíos que coinciden con un lote vigente antes de publicar su alcance en B. Si cambia una dependencia de un movimiento excluido y el grupo deja de ser elegible, permanece disponible la generación anterior hasta que se revise el lote. La previsualización admite hasta 50,000 registros relacionados por solicitud.
