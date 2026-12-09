# MicroSD de CasinoWallet · Raspberry Pi OS Trixie

Proceso para **casino-node v2.0.0-rc.13 (candidata de prueba local)**. El ZIP limpio de esta versión se conserva en el proyecto como `casino-node-v2.0.0-rc.13.zip`. La herramienta de Windows valida el SHA-256 del ZIP y el manifiesto de los archivos extraídos antes de copiarlos. El paquete incluye los diagnósticos, permisos PC/SC, calibración persistente, canje directo de puntos por cortesías, visualización de IP, SSH, instalación completa y reprovisionamiento explícito de la credencial para el mismo dispositivo. Las claves individuales y diarios SAS quedan en cada equipo. Se instala directamente la revisión vigente.

## 1. Grabar Raspberry Pi OS

Utiliza Raspberry Pi Imager 2.x con la edición Raspberry Pi OS de 64 bits **con escritorio**, no Lite. Identifica la microSD por su modelo y capacidad. La grabación borra el dispositivo seleccionado; no elegir un disco del sistema. Configura en Imager:

- Hostname: el Device ID que utilizarás en CasinoWallet, por ejemplo `raspberry-casino-003`.
- Usuario local: `casino` (puede ser otro usuario indicado al preparador).
- Contraseña del sistema operativo: elegida por el administrador de la Raspberry. Es independiente de la credencial de CasinoWallet.
- SSH: habilitado desde el primer arranque. Puedes escoger contraseña o clave pública en Imager. Si configuras una sola cuenta local con contraseña y no hay claves públicas configuradas, el preparador habilita el acceso con esa contraseña existente. Si deseas añadir la llave pública Ed25519 de tu propia laptop, usa `--llave-ssh RUTA.pub` al preparar la tarjeta. No se copia nunca la llave privada ni se restablece la contraseña.
- Hora local: `America/Mexico_City`.
- Red: Ethernet o Wi-Fi según la instalación. El instalador de primer arranque separa las tareas del sistema de las del usuario; no requiere sudo sin contraseña.

Imager 2.x utiliza cloud-init para Trixie. Al terminar la grabación y verificación, vuelve a conectar la tarjeta a Windows para que aparezca la partición FAT32 `bootfs`. **Todavía no arranques la Raspberry.**

Si Imager dejó `user-data` sin personalizar, `scripts/configurar-usuario-microsd.ps1` permite configurar la cuenta `casino` mediante una contraseña ingresada localmente, sin volver a grabar el sistema.

## 2. Crear credencial desde CasinoWallet2

En el frontend actualizado, entra a **Gateways → Crear credencial de Raspberry**. Indica únicamente la IPv4 real o reservada de la Raspberry. El backend asigna el siguiente Device ID disponible, la clave individual y el puerto 3001, conserva DHCP y determina su propia URL a partir de la interfaz local de esa subred. Si hay más de una interfaz compatible, indica la URL mediante Opciones avanzadas o configura `GATEWAY_API_URL` en el servidor. La configuración IPv4 fija y otros valores son opcionales en Opciones avanzadas. Descarga `casino-node.env`. No edites ni copies el `.env` central del backend.

## 3. Preparar primer arranque desde Windows

La herramienta primero puede simular la operación sin modificar la tarjeta. Sustituye `D:\` por la letra real de `bootfs` y la ruta al archivo descargado:

```powershell
npm.cmd run preparar:microsd -- --bootfs D:\ --usuario casino --config 'C:\ruta\casino-node.env'
```

Comprueba que el informe identifica el dispositivo, IP y versión esperados; no imprime la clave. Después aplica:

```powershell
npm.cmd run preparar:microsd -- --bootfs D:\ --usuario casino --config 'C:\ruta\casino-node.env' --aplicar
```

Sólo si se utiliza la TFT GPIO PiScreen ILI9486 de 480×320 previamente identificada, agrega `--pantalla-tft` a ambos comandos. Se conserva un respaldo de `config.txt`, se habilita `piscreen,drm` y se restaura silenciosamente la matriz verificada cuando la misma pareja pantalla/táctil y su resolución coinciden. Si se reemplaza por otro panel GPIO idéntico sin número de serie, solicita una recalibración desde Gateways.

Para preparar una tarjeta maestra **sin credenciales de dispositivo**, omite `--config` y no arranques esa tarjeta. Puedes repetir el comando posteriormente con una configuración individual. No clones microSD que ya hayan arrancado ni configuraciones de otra Raspberry.

En una prueba individual sin una IP reservada por el administrador de red, puede arrancarse primero la tarjeta preparada sin credencial para conocer la IP entregada por DHCP. La ventana **CasinoWallet - IP de Raspberry** muestra las IPv4 de las interfaces de red (Ethernet y Wi-Fi), sin vencimiento. Apaga la Raspberry, vuelve a conectar esa misma tarjeta y añade la credencial descargada para la dirección observada, sin convertirla en IP estática. La dirección DHCP puede cambiar; para producción utiliza una dirección reservada.

En una tarjeta de prueba que ya había ejecutado cloud-init antes de agregar este asistente, puedes consultar la IP sin límite de tiempo con `watch -n 2 -t 'ip -4 -o addr show dev eth0'`. Las tarjetas nuevas muestran el asistente en el escritorio automáticamente.

Una vez añadida la credencial, el mismo asistente muestra el estado real del servicio de instalación, la última fase registrada, posibles errores/reintentos, la IP de Ethernet o Wi-Fi, SSH y la autorización. Se abre como ventana gráfica normal, no a pantalla completa, y se actualiza cada cuatro segundos sin capturar el teclado. **Abrir terminal** permite administrar la Raspberry y **Cerrar** libera el escritorio sin reaparición automática. Puede volver a abrirse desde el menú de aplicaciones. Las tarjetas nuevas conservan además el registro `bootfs/casino-instalacion.log`; no se muestran contraseñas ni claves en pantalla. La calibración tiene un botón Cancelar/Escritorio y un límite de espera; si se cancela, conserva la última matriz válida y registra la calibración como pendiente, no como realizada.

El preparador extrae el ZIP verificado a `bootfs/casino-node/`, crea la unidad de primer arranque, agrega comandos al `runcmd` de cloud-init existente y crea el marcador `bootfs/ssh` (sin extensión). Conserva la cuenta, contraseña, claves públicas y red de Imager y deja `user-data.casino-original` como respaldo local. No formatea, no cambia la IP de Windows ni sustituye otras credenciales. Si ya existe una configuración individual diferente, se detiene. No subir nunca el contenido preparado de `bootfs` al repositorio.

## 4. Primera prueba física

1. Expulsa la tarjeta y colócala en la Raspberry. Conecta pantalla, táctil, FTDI SAS, RFID y red. Enciende el equipo.
2. Cloud-init configura el arranque de escritorio del usuario dedicado y habilita `casino-node-firstboot.service`. La instalación de dependencias requiere Internet; si falla la red, el servicio reintenta.
3. Espera el diagnóstico de la Raspberry en Gateways. Revisa serie SAS, IP, FTDI, RFID y pantalla. Si aparece el asistente de cinco puntos, realiza la calibración física.
4. Al recibir la primera serie SAS válida, el backend crea la máquina con ID autoincremental y nombre técnico `FABRICANTE-SERIE` (por ejemplo `NOVOMATIC-000013E91879`). Si no conoce fabricante usa `MAQ-SERIE` hasta confirmarlo en la primera captura. Completa fabricante y modelo cuando no se obtengan de SAS, asigna la zona y autoriza sólo si el diagnóstico es correcto. El nombre del juego no se usa como identificador; se rechazan nombres y series duplicados. Chromium abre la pantalla Diamante automáticamente.
5. Una vez comprobada la instalación y conservado el archivo original descargado, retira de la partición bootfs la configuración individual; la aplicación ya utiliza su copia privada en `/opt/casino-node/.env`.

Comprobaciones desde la Raspberry:

```bash
sudo cloud-init status --long
sudo systemctl status casino-node-firstboot.service casino-node.service
sudo journalctl -u casino-node-firstboot.service -u casino-node.service -n 100 --no-pager
cd /opt/casino-node
npm run diagnostic
```

## Verificar el preparador en Windows

```powershell
npm.cmd run test:microsd
```

### Actualización completa de una Raspberry ya instalada

La herramienta de actualización sustituye el paquete completo de `bootfs/casino-node` con la versión revisada, guarda las carpetas históricas fuera de las rutas de arranque y conserva `casino-node.env`, `user-data`, `meta-data`, red y configuración de pantalla. No rearma cloud-init ni cambia el disco Linux desde Windows.

```powershell
npm.cmd run actualizar:microsd -- --bootfs D:\ --usuario casino
npm.cmd run actualizar:microsd -- --bootfs D:\ --usuario casino --aplicar
```

El último paso crea el marcador SSH oficial. Coloca la tarjeta en la Raspberry y conecta por SSH utilizando la IP que aparece en pantalla y la autenticación de la cuenta local. En una Raspberry que ya pasó por cloud-init, el marcador habilita el servicio; respeta el método de autenticación instalado (contraseña o llave pública). Si el sistema fue configurado sin contraseña SSH ni llave autorizada, se necesita una sesión administrativa local para habilitar el método elegido.

Con la máquina fuera de servicio y sin sesiones en curso, ejecuta desde la sesión SSH autenticada:

```bash
sudo bash /boot/firmware/casino-node/scripts/actualizar-casino-node.sh casino
```

La herramienta actualiza la instalación `/opt/casino-node` completa, utilizando su credencial privada existente y preservando su directorio de datos, registros y calibración. Si la credencial de la microSD difiere de la instalación, el asistente indica que está pendiente su aplicación. La actualización ordinaria conserva la credencial instalada y solicita el reprovisionamiento explícito.

### Reprovisionar una Raspberry existente tras cambiar de servidor, IP o credencial

1. Utiliza la credencial vigente de Gateways para el mismo Device ID y la IP real del dispositivo. Si se reinicializó la base y aún no existe su credencial, genera una nueva. Guarda el archivo descargado de forma privada.
2. Con la Raspberry apagada, conecta la microSD a Windows. Si retiraste de bootfs la credencial individual anterior, restaura primero su copia privada para verificar la identidad. Prepara el paquete y la credencial indicando `--reprovisionar` y la ruta del archivo vigente. El primer comando muestra el plan sin escribir en la tarjeta.

   ```powershell
   npm.cmd run actualizar:microsd -- --bootfs D:\ --usuario casino --config 'C:\ruta\casino-node.env' --reprovisionar
   npm.cmd run actualizar:microsd -- --bootfs D:\ --usuario casino --config 'C:\ruta\casino-node.env' --reprovisionar --aplicar
   ```

3. Expulsa la tarjeta, vuelve a colocarla en la Raspberry y enciéndela. Con la máquina fuera de servicio, conéctate por SSH desde la computadora a la IP que muestra el asistente. Ejecuta el reprovisionamiento con la cuenta y su contraseña local.

   ```bash
   sudo bash /boot/firmware/casino-node/scripts/actualizar-casino-node.sh casino --reprovisionar
   ```

4. Verifica en Gateways que aparezca el diagnóstico de la Raspberry. Si cambió la base del servidor, puede quedar pendiente la vinculación de la máquina. Comprueba la conciliación del historial anterior antes de preparar el traslado y autorizar.

El reprovisionamiento requiere que la credencial corresponda al mismo dispositivo y que la IP asignada sea la que tiene realmente la Raspberry. Conserva los datos locales, la calibración, el historial SAS y una copia privada de la configuración previa. Los cambios de red del sistema operativo requieren la configuración correspondiente del administrador de red.

### Preparar futuras versiones

Actualiza el código en el repositorio `casino-node/`, usa `npm.cmd run versionar:casino-node -- 2.0.0-rc.N` (sustituyendo N por la revisión elegida) para actualizar sólo la metadata del paquete y Gateways sin tocar las sumas de integridad de dependencias, verifica las pruebas y genera el ZIP y el manifiesto con `npm.cmd run empaquetar:casino-node`. Usa sólo el preparador de microSD o el actualizador completo; los scripts de parche anteriores son referencias históricas.

Las pruebas emplean una partición simulada en una carpeta temporal, sin acceder a discos físicos. La instalación de Linux, el funcionamiento SAS real y la calibración de cada modelo todavía se validan en la Raspberry.

Referencia oficial: [Raspberry Pi Imager](https://www.raspberrypi.com/documentation/computers/imager.html) y [formatos de personalización de las imágenes Raspberry Pi OS](https://github.com/raspberrypi/rpi-imager/blob/main/doc/os_customisation_formats.md).
