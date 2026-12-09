/* =========================================================
   ACTUALIZACIÓN DE CARTERA AL CONFIRMAR UNA CARGA SAS

   Comparar con los valores EXACTOS almacenados en SQLite.
   Los importes de la operación siguen expresados en centavos;
   NO redondear los cuatro saldos antes del WHERE.

   Una sola cartera cambia. Las otras tres quedan intactas.
   Debe ejecutarse dentro de la transacción financiera existente.
========================================================= */

import { getCurrentDateTime } from "../utils/dateTime.js";

const WALLET_COLUMNS = {
    balance: {
        column: "balance",
        afterKey: "balance",
    },
    promotion: {
        column: "promotion_balance",
        afterKey: "promotion",
    },
    promotion_withdrawable: {
        column: "promotion_withdrawable_balance",
        afterKey: "promotionWithdrawable",
    },
    courtesy: {
        column: "courtesy_balance",
        afterKey: "courtesy",
    },
};
export function updateClientWalletForFundLoad(db, client, source, after) {
    const sourceConfig = WALLET_COLUMNS[source];
    if (!sourceConfig) {
        throw new Error("INVALID_FUND_SOURCE");
    }
    const column = sourceConfig.column;
    const columns = Object.values(WALLET_COLUMNS).map((config) => {
        return config.column;
    });
    const stored = {};
    for (const name of columns) {
        const amount = client[name];
        if (
            typeof amount !== "number" ||
            !Number.isFinite(amount) ||
            amount < 0
        ) {
            throw new Error("CLIENT_WALLET_INVALID_STORED_AMOUNT");
        }
        stored[name] = amount;
    }
    const newValue = Number(after[sourceConfig.afterKey]);
    if (!Number.isFinite(newValue) || newValue < 0) {
        throw new Error("CLIENT_WALLET_INVALID_NEW_AMOUNT");
    }

    // CAS contra los valores leídos realmente de SQLite.
    // La transacción que llama a este método asegura atomicidad
    // con machine_sessions, fund_loads y wallet_transactions.
    const stamp = getCurrentDateTime();
    const result = db
        .prepare(
            `
        UPDATE clients
        SET
            ${column} = @new_value,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @client_id
            AND balance = @balance_before
            AND promotion_balance = @promotion_before
            AND promotion_withdrawable_balance = @promotion_withdrawable_before
            AND courtesy_balance = @courtesy_before
        `,
        )
        .run({
            client_id: client.id,
            new_value: newValue,
            updated_date: stamp.date,
            updated_time: stamp.time,
            updated_at: stamp.timestamp,
            balance_before: stored.balance,
            promotion_before: stored.promotion_balance,
            promotion_withdrawable_before:
                stored.promotion_withdrawable_balance,
            courtesy_before: stored.courtesy_balance,
        });
    if (result.changes !== 1) {
        throw new Error("CLIENT_WALLET_UPDATE_FAILED");
    }
    return result;
}
