# CasinoWallet2 · base nueva y reportes v17

Esta versión inicia con una base SQLite vacía. No migra, importa ni convierte la base anterior. El código parte de la v16 revisada; `.env` conserva sus bytes originales. El actualizador protege también la base y la configuración local que ya existan.

## Cambios incluidos

- Esquema inicial explícito en `backend/src/database/schema.sql`. Se retiraron los ocho inicializadores de migración. Una base anterior se rechaza antes de escribir.
- Promociones con datos básicos, vigencia, modalidad de entrega, activación y política de ganancias. Categorías, días y antigüedad del cliente pertenecen a reglas. Las columnas comerciales antiguas ya no existen en la base nueva.
- Reporte de movimientos promocionales agrupado por **ID de campaña y día operativo**. Reserva, asignación y activación son etapas separadas; no se suman como si fueran beneficios diferentes. Apuestas, premios, liberación, vencimiento y cancelación se registran como movimientos en centavos enteros.
- Los saldos actuales se consultan en popup y se identifican como actuales. No se presentan como el cierre histórico del periodo consultado.
- Reporte de reglas creadas: fechas operativas de creación, nombre/ID, evento, campaña, estado, paginación y exportación de la página a Excel. Las reglas archivadas conservan sus detalles. El popup incluye configuración, condiciones, acciones, campaña y consulta de ejecuciones con fechas independientes.
- Registro de usuario creador y día operativo de creación de las reglas. Las campañas también conservan el usuario creador.
- Fechas vacías, ayudas en popup, encabezados sin subtítulos SQL y una única hoja `frontend/styles.css`. Código con componentes existentes, funciones explícitas y SQL vertical.

Las políticas de carteras, ganancias bloqueadas jugables, idempotencia y evidencia SAS se conservan. Este paquete no contiene modificaciones de `casino-node`.

## Aplicar al proyecto instalado desde PowerShell

1. Detén backend y frontend. Descomprime el ZIP completo en una carpeta diferente de tu proyecto. Ajusta el nombre si el navegador añadió `(1)` a la descarga.

```powershell
$paquete = "$HOME\Downloads\CasinoWallet2_Base_Nueva_Reportes_v17"
Expand-Archive -LiteralPath "$HOME\Downloads\CasinoWallet2_Base_Nueva_Reportes_v17.zip" -DestinationPath $paquete
$proyecto = "$HOME\Downloads\codigos\backend\CasinoWallet2"
node "$paquete\aplicar_cambios.cjs" $proyecto
```

Si la comprobación informa un conflicto local, detente: el actualizador no lo reemplaza. Si termina correctamente:

```powershell
node "$paquete\aplicar_cambios.cjs" $proyecto --aplicar --servicios-detenidos
if ($LASTEXITCODE -ne 0) { throw "No se aplicó la actualización" }
Set-Location $proyecto
npm run install:all
if ($LASTEXITCODE -ne 0) { throw "No terminó la instalación de dependencias" }
npm run setup:database
if ($LASTEXITCODE -ne 0) { throw "No se preparó la base nueva" }
npm --prefix backend run setup:admin
if ($LASTEXITCODE -ne 0) { throw "Revisa la creación del administrador" }
npm run build
if ($LASTEXITCODE -ne 0) { throw "Falló la compilación" }
npm test
if ($LASTEXITCODE -ne 0) { throw "Hay pruebas pendientes de corregir" }
npm start
```

El actualizador respalda los archivos reemplazados o retirados en una carpeta hermana `CasinoWallet2_respaldo_v17_...`. No modifica `.env`, `data/`, dependencias ni `backend/database.config.json`.

`setup:database` prepara `data/casino_v17.sqlite` y selecciona esa ruta en `backend/database.config.json`, sin editar `.env`. La selección local tiene prioridad sobre la ruta antigua de `.env`. Si ya existe una base v17 en esa ruta, la reutiliza sin vaciarla; si contiene un esquema anterior, se detiene. Para elegir otro nombre desde el comienzo:

```powershell
npm run setup:database -- "../data/casino_pruebas_nuevo.sqlite"
```

Ese argumento es relativo a `backend`. Si ya seleccionaste otra ubicación, el comando se detiene para no cambiarla silenciosamente. Conserva esa configuración antes de elegir otra. El respaldo con `npm --prefix backend run backup` utiliza la base seleccionada.

## Primera operación en la base nueva

- Crea el administrador con el comando anterior. Su contraseña se define localmente; no se incluye una contraseña preestablecida.
- Abre el día operativo y registra de nuevo usuarios, clientes y configuraciones de prueba. Las campañas y reglas se crean con la jornada abierta.
- Registra/autoriza otra vez el gateway desde la pantalla Gateways y comprueba su relación con la máquina. La base nueva tiene otra identidad de backend.
- Antes de hacer nuevas pruebas de carga/retiro, comprueba el estado real de la máquina. Cambiar SQLite no vacía el crédito físico ni liquida sesiones de la base anterior. Los diarios de la Raspberry se conservan; no los borres para silenciar avisos de la instancia anterior.

No se incluye una SQLite con clientes o movimientos ni se copian los datos antiguos. Las pruebas utilizan bases temporales independientes.

## Reportes y pruebas

Consulta `docs/PROMOCIONES_REGLAS.md`, `docs/REPORTES_V17.md` y `docs/VALIDACION_V17.md`.

En un proyecto sin `casino-node` como carpeta hermana, la prueba combinada informa que falta esa integración. Para repetirla con el gateway disponible:

```powershell
npm --prefix backend run test:gateway
```

El conjunto completo del backend se ejecuta con `npm test` en la raíz. Para las pruebas de interacción de los dos reportes con DOM simulado:

```powershell
npm --prefix tests/ui install
npm --prefix tests/ui run test:reports
```

La compilación y las pruebas automatizadas no certifican el monitor físico de la máquina ni todos los escenarios posibles del hardware SAS.
