# Aprovisionamiento de Gateways · CasinoWallet2 v21

Versión complementaria de `casino-node`: **[2.0.0-rc.3](https://github.com/javier1511/casino-node/tree/v2.0.0-rc.3)**. Base: `casino-node-novomatic` con el controlador de pantalla Diamante. Los cambios de backend y frontend se aplican juntos; los gateways históricos siguen usando las claves de `.env` si no se dieron de alta con el nuevo flujo.

## Datos y credenciales

- La tabla `gateway_provisioning` contiene estado técnico y diagnóstico. `gateway_provisioning_transfers` registra las reasignaciones autorizadas sin eliminar máquinas ni sesiones.
- Sólo se utilizan las bases A (operativa) y B (auditoría). La tabla `gateway_credentials` de A contiene las credenciales cifradas e IP reservadas; `setup:database` conserva exclusivamente ese registro al crear una nueva A, sin trasladar autorizaciones ni movimientos. `backup` conserva A y B. Una instalación anterior puede importar una vez el registro técnico legado y archivarlo después (no se crea una tercera base).
- Se recomienda una clave estable `GATEWAY_PROVISIONING_KEY` de al menos 32 caracteres mantenida fuera de Git; si no existe se usa `JWT_SECRET`. No cambiar la clave sin un plan de rotación del registro técnico.
- El administrador recibe la variable con su valor una sola vez al dar de alta un dispositivo. Los listados no devuelven credenciales. No se modifica el `.env` existente.
- En una base contable nueva el gateway vuelve a registrarse como pendiente. La asignación anterior del dispositivo se conserva en su diario local; no reutilizar automáticamente IDs numéricos de otra instancia.

## Flujo de prueba

1. Compilar y reiniciar CasinoWallet2 v21 en una base de prueba. La extensión de esquema es aditiva; no reemplaza la base ni recalcula movimientos.
2. Generar una credencial nueva desde Gateways. Guardar el archivo de la microSD y reservar IP por DHCP o definir los parámetros de red fija Ethernet.
3. Preparar el sistema Raspberry según el README del repositorio privado de casino-node.
4. Revisar los datos de serie y juego que envía el diagnóstico. El fabricante puede sugerirse a partir de identificadores SAS previamente confirmados por administradores; el modelo físico se confirma manualmente si SAS no lo expresa. No confundir número de activo con número de serie.
5. Completar zona y los demás datos obligatorios. Esperar diagnóstico correcto y autorizar. El kiosco abre sólo con autorización vigente.
6. Realizar pruebas con máquinas reales, deshabilitar y comprobar cierre de pantalla, reiniciar y comprobar que los pendientes temporales no eliminan la autorización. Registrar una reasignación de prueba sin alterar el historial anterior; probar otra base independiente conservando el registro de credenciales.

El botón de diagnóstico solicita una actualización; los dispositivos administrados informan continuamente, con intervalo de 15 segundos más la duración de la comprobación. La pérdida temporal de diagnóstico suspende operación, pero no borra una autorización previa. El cambio confirmado de identidad sí devuelve el gateway a pendiente.

Para recalibrar desde el frontend, coloca el gateway en pendiente con las operaciones conciliadas y usa **Diagnóstico → Recalibrar pantalla**. El dispositivo invalida el perfil anterior, presenta los cinco puntos y reporta la nueva verificación. La autorización queda bloqueada mientras la solicitud no se confirme.

## Pruebas de desarrollo

```powershell
node --test backend/tests/gateway-provisioning.test.mjs backend/tests/gateway-manual-configuration.test.mjs backend/tests/gateway-auth-reporting.test.mjs
npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build
```

El repositorio de Raspberry contiene las pruebas de decodificación de las tramas SAS y del permiso operativo. Los binarios se compilan en Linux; pruebas de software no sustituyen una validación de hardware y primer arranque.

Para preparar una microSD Trixie desde Windows sin intervenir la partición Linux, consulta [MicroSD y primer arranque](./MICROSD_PRIMER_ARRANQUE.md).
