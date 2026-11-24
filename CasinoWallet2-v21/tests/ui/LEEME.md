# Prueba de navegador

Usa una SQLite temporal y datos ficticios. El servidor de prueba escucha en `127.0.0.1:4013`. No utiliza la base instalada ni conecta una máquina SAS.

Desde la raíz del proyecto:

```powershell
npm.cmd run build
npm.cmd --prefix tests/ui install
npm.cmd --prefix tests/ui exec playwright install chromium
npm.cmd --prefix tests/ui test
```

Recorre las 46 páginas y comprueba errores de JavaScript, fechas iniciales vacías, columnas de gateways, filtros SAS, popups, exportación Excel, creación de campañas, ayuda de reglas y simulación. Conserva resultados locales en `tests/results`, excluidos de Git y de la entrega.

Esta prueba completa no pudo ejecutarse en el entorno de preparación: el Chromium de terminal no pudo abrir su socket y el navegador disponible no tuvo acceso al servidor local. No se presenta como aprobada. Las comprobaciones estáticas del frontend y compilación se ejecutan por separado.

## Interacción de reportes sin navegador

```powershell
npm.cmd --prefix tests/ui install
npm.cmd --prefix tests/ui run test:reports
```

Estas pruebas utilizan JSDOM para los inputs, encabezados, popups y estados de los dos reportes. Simulan las respuestas de API y la gráfica; las API se prueban por HTTP en la suite backend. No verifican el diseño visual ni la descarga de Excel en un navegador real.

## Creación de promociones y menú

`npm run test:promotions-menu` carga la entrada del HTML y ejecuta el menú real, validación, envío único, confirmación y error de API en JSDOM. La API está simulada; no sustituye una revisión visual en navegador.

## Reportes y promociones del cliente

`npm run test:reports-wallets` comprueba los HTML de zonas, cliente por máquina y estado de sala, el orden de sus valores, los popups, las fechas vacías y las promociones e historial de caja. La API se simula y el DOM se ejecuta con JSDOM: no reemplaza una revisión visual.
