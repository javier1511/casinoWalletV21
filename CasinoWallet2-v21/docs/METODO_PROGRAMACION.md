# Método de programación en CasinoWallet2

La referencia del proyecto usa JavaScript modular, HTML por pantalla, componentes del DOM mediante clases con un método `render(parent)`, rutas Express y controladores exportados por nombre.

## Frontend

- Cada pantalla conserva su archivo HTML y su JavaScript principal. Las funciones compartidas se importan con `import`.
- `Menu.js`, `Inputs.js`, `Title.js`, `Text.js` y `Headers.js` contienen componentes reutilizables; `styles.css` contiene sus estilos.
- `webpack.config.cjs` declara explícitamente las entradas de las pantallas y crea un `HtmlWebpackPlugin` por cada HTML. Conserva Babel, MiniCssExtractPlugin y la separación de módulos comunes. El resultado se genera en `frontend/dist`.
- Los tiempos de entrada de página, enlace y controles se concentran al principio de `styles.css`: `--cw-page-transition`, `--cw-menu-transition`, `--cw-control-transition` (0.45s cada uno). `--cw-input-fill` controla el relleno azul de los campos. El clic inicia el relleno y la salida del contenido; la página de destino anima su entrada después de validar la sesión. La preferencia de movimiento reducido conserva la navegación inmediata.
- `ConfirmationDialog.js` es el componente reutilizable para confirmar operaciones. No se muestra un panel global de carga; los formularios conservan sus resultados y evitan envíos duplicados.

## Backend

- Las rutas enlazan middleware y controladores; los servicios contienen la lógica de negocio y la persistencia.
- `npm run dev` utiliza Nodemon con Babel Node. `npm run build` compila `src` en `build` con Babel y conserva SQL, imágenes y los módulos independientes que utilizan los workers.
- El paso `prebuild` limpia únicamente el directorio generado `backend/build`. Las bases A y B, los respaldos y `.env` no forman parte de esa limpieza.
- `npm start` ejecuta `backend/build/index.js`.
- Wagering de Balance es el ajuste operativo que se presenta en el menú. La API mantiene la validación de un perfil fiscal vigente y de la decisión explícita de wagering antes de registrar movimientos nuevos; una advertencia contable aparece únicamente si la validación fiscal está pendiente. Las consultas, la administración, los cierres y la conciliación de operaciones anteriores siguen disponibles. La retirada de la pantalla de configuración fiscal no sustituye ni desactiva la validación, los cálculos, los registros históricos o los reportes fiscales. Un comprobante y los reportes se calculan con la configuración efectiva de la operación registrada, no con una modificación de su vista previa.
- La pantalla de edición de tickets deja de formar parte de la navegación. Se conserva la estructura de versionado y presentación de comprobantes (depósito, devolución, premio × A/B) para no invalidar las bases existentes ni alterar la emisión o la reimpresión histórica. Los importes, retenciones, folios y demás campos obligatorios se obtienen de la operación real y son inmutables. Los textos complementarios quedan congelados para A y B al emitir cada comprobante; su renderizado HTML/PDF comparte `receiptPaper.js`. B recibe únicamente su presentación congelada, nunca los borradores o datos de configuración del editor.

## Bases de datos A y B

- `backend/src/database/schema.sql` representa la estructura definitiva de la base A vigente: tablas, columnas, claves foráneas, restricciones, índices y triggers. Cada funcionalidad nueva modifica ese SQL y su contrato de pruebas en el mismo cambio.
- `backend/src/database/schemaAudit.sql` define la estructura estática de B. Las tablas de reportes de B se publican mediante el perfil de columnas explícito de `auditReportProjection.js`. Comprueba las fuentes y la paridad de los reportes cuando se incorpore un campo al perfil.
- En una instalación nueva, el inicializador ejecuta directamente el esquema vigente y registra los metadatos propios de la instalación. La creación de una base limpia no ejecuta migraciones aditivas ni agrega tablas posteriormente. Toda adaptación de una instalación anterior se conserva en `backend/src/database/migrations/`, separada de la instalación nueva. Los archivos de migración corresponden a versiones ya utilizadas y se prueban con datos temporales.
- Los controladores, servicios y repositorios operativos utilizan la estructura existente. El contrato del esquema se verifica ejecutando el SQL directamente y comparando tablas, columnas, claves, índices y triggers con una instancia inicializada desde cero. La comparación A/B verifica el perfil publicado y los reportes que debe exponer B.
- La demo usa únicamente A y B. Toda prueba crea bases en memoria o en archivos temporales aislados. El reinicio de las bases de la demo requiere que el usuario indique cuándo hacerlo.
- La base A conserva las huellas `schema_revision` y `audit_schema_revision` de los SQL definitivos de A y B. Si cambia cualquiera de los esquemas durante la demo, prepara una pareja A/B nueva mediante `npm run setup:demo`; el inicializador no transforma automáticamente una pareja de otra revisión. Cuando exista una versión publicada, cualquier migración admitida deberá actualizar la estructura y sus metadatos mediante un proceso explícito de migración de versión.
- Para preparar un par de demo sin seleccionarlo, usa `npm run setup:demo -- --prepare RUTA_NUEVA.sqlite`. Para preparar y seleccionar un par nuevo por decisión del usuario, usa `npm run setup:demo` (o indica una ruta nueva después de `--`). Se conserva la configuración anterior como respaldo y ambas bases previas permanecen en disco.
- Para preparar pruebas limpias conservando únicamente el catálogo de una instalación marcada expresamente como demo, existe `backend/scripts/preparar_pareja_demo.cjs`. Verifica las huellas y la integridad de la pareja, crea un destino nuevo con su propia identidad y deja intactas la pareja y la selección anteriores. Las cuentas no heredan saldos ni movimientos; los equipos se conservan en el catálogo, pero la autorización de una nueva instalación exige el procedimiento normal de diagnóstico. No se utiliza para borrar registros de producción.

## Comandos desde la raíz

```sh
npm run dev
npm run build
npm start
npm test
```

Prueba de navegación con los builds del frontend y backend, y una base temporal de pruebas: `npm --prefix tests/ui run test:menu-transition`.
