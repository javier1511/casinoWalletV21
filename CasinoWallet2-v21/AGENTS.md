# CasinoWallet2

- Sigue el método de programación documentado en `docs/METODO_PROGRAMACION.md`.
- Toda funcionalidad nueva que requiera tablas, columnas, índices, restricciones o triggers debe incorporarlos directamente al esquema canónico vigente de A (`backend/src/database/schema.sql`). El esquema estático de B está en `backend/src/database/schemaAudit.sql`, con sus reportes publicados por la proyección explícita y filtrada de auditoría.
- Una instalación nueva debe nacer con la estructura definitiva en una sola inicialización. Mantén las migraciones de instalaciones anteriores en módulos separados y evita DDL en controladores, servicios y repositorios operativos. Actualiza las pruebas del contrato de esquemas y de la proyección A/B junto con la funcionalidad.
- Las pruebas de bases de datos deben ser aisladas, en memoria o archivos temporales. El reemplazo de las bases A y B de la demo se hace deliberadamente cuando el usuario lo solicita.
- Una revisión distinta del esquema definitivo durante la demo exige preparar una pareja nueva. Las migraciones de una versión publicada son explícitas y actualizan los metadatos de revisión; nunca omitas la comprobación de la huella del esquema para abrir una pareja incompatible.
