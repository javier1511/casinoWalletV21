# API CasinoWallet2 v4.0.0

Importa `CasinoWallet2.postman_collection.json` en Postman como colección.

## Conexión local

La variable `baseUrl` está configurada como `http://localhost:8081/api`, que utiliza el proxy de desarrollo. Puedes sustituirla por la URL del backend, incluido el prefijo `/api`, si utilizas el servidor directamente.

1. En las variables de la colección, captura `username` y `password` de un usuario de prueba.
2. Ejecuta `POST /auth/signin`. Postman conserva la cookie de sesión `cw_session`; el script de respuesta guarda `csrfToken` y `userId` automáticamente.
3. Ejecuta `GET /auth/session` para confirmar la sesión. Las peticiones de escritura de usuario incluyen `X-CSRF-Token: {{csrfToken}}`.
4. Revisa los valores de fechas, identificadores y demás datos de ejemplo antes de ejecutar cada solicitud. Usa una clave `requestKey` distinta para cada operación nueva que requiera idempotencia.

Las carpetas distinguen las operaciones normales, de auditoría y del casino-node. Las solicitudes HMAC de la Raspberry incluyen los nombres de los headers, con valores vacíos; las firmas y las pruebas SAS deben proporcionarlas el cliente oficial del dispositivo y el hardware correspondiente. No se incluyen credenciales ni datos de clientes reales. Los endpoints que requieren evidencia, respuestas de previsualización o confirmación del superadministrador no se completan con datos inventados.

Los ejemplos ilustran el formato de entrada y no sustituyen los requisitos de estado, autorización y validación del servidor. Los endpoints retirados se incluyen como referencia y responden con 410.

## Retiros y retenciones

`POST /sales/withdrawal-preview/:clientId` consulta los importes fiscales utilizando el día operativo y la sesión de caja abiertos. Recibe los montos de depósito, pago por cartera y jackpot y `withdrawal_kind` (`full` o `prize_only`). Cuando `eligible` es verdadero, devuelve el desglose de origen, devolución, premio, retenciones, neto, saldo restante e historial anterior del ciclo, además del `fingerprint`. Para confirmar el mismo cálculo, copia ese `fingerprint` al campo opcional `withdrawal_expected` de `POST /sales` junto con los mismos importes y modalidad de retiro. Si cambia el cálculo, el servidor responde con 409 y solicita una nueva consulta.

Las reglas nuevas pueden guardarse con `actions: []`. Después, `POST /loyalty/campaigns` o `PUT /loyalty/campaigns/:id` vincula los identificadores de reglas, promociones y segmentos. Consulta las opciones del catálogo con `GET /loyalty/campaigns/options` y las entregas y reservas con `GET /loyalty/campaigns`.

## Actualizar la colección

Desde la raíz del proyecto:

```sh
node scripts/generar-postman.cjs
```

El generador verifica que no haya rutas duplicadas, que las rutas del inventario histórico estén presentes y que cada método de escritura tenga un ejemplo de body o esté identificado como una operación sin payload. `CasinoWallet2.api-inventory.json` contiene también el inventario de métodos, rutas y autenticación en formato JSON simple.
