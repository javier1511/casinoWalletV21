import db from "./db.js";

/* =========================================================
   ESCRITURA SQLITE CON BLOQUEO DESDE EL INICIO

   Recibe una función SINCRÓNICA que sólo trabaja con SQLite.
   Devuelve su resultado después del COMMIT o propaga el error.

   BEGIN IMMEDIATE evita leer un snapshot que después no pueda
   convertirse en escritor. Los reintentos son acotados y sólo
   repiten una transacción completa que ya fue revertida.

   Si el llamador tiene una transacción abierta, se utiliza un
   SAVEPOINT y NO se reintenta dentro del snapshot del padre.
   Nunca envolver aquí fetch, AFT, SMS ni efectos externos.
========================================================= */
export const runWriteTransaction = (operation, { maxAttempts = 3 } = {}) => {
    if (
        typeof operation !== "function" ||
        !Number.isInteger(maxAttempts) ||
        maxAttempts < 1 ||
        maxAttempts > 3
    ) {
        throw new Error("SQLITE_WRITE_TRANSACTION_ARGUMENTS_INVALID");
    }

    const transaction = db.transaction(() => {
        const result = operation();
        if (result && typeof result.then === "function") {
            throw new Error("SQLITE_WRITE_TRANSACTION_MUST_BE_SYNCHRONOUS");
        }
        return result;
    });

    if (db.inTransaction) {
        return transaction();
    }

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            return transaction.immediate();
        } catch (error) {
            const busy = String(error.code || "").startsWith("SQLITE_BUSY");
            if (!busy || db.inTransaction || attempt === maxAttempts) {
                throw error;
            }
            // busy_timeout limita cada espera SQLite. Esta pausa breve
            // evita que dos procesos vuelvan a competir en el mismo instante.
            const pause = new Int32Array(new SharedArrayBuffer(4));
            Atomics.wait(pause, 0, 0, 10 * attempt);
        }
    }
};
