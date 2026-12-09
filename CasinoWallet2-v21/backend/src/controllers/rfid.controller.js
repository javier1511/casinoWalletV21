import {
    cardReplacementErrors,
    replaceClientCard,
} from "../services/cardReplacement.service.js";
import { cardStatus, normalizeUid } from "../security/cardSecurity.js";
import { getDepositPlayOnlyBalance } from "../repositories/saleDeposit.repository.js";
import { getBalanceWageringProgress } from "../services/balanceWagering.service.js";
import db from "../database/db.js";

const cleanRfid = normalizeUid;

export const replaceRfid = (req, res) => {
    try {
        const { id, newRfid } = req.body ?? {};
        const clientId = Number(id);
        if (!Number.isSafeInteger(clientId) || clientId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "El id debe ser un número entero válido",
            });
        }
        replaceClientCard({ clientId, newUid: newRfid, actorId: req.user.id });
        const client = db.prepare(`
            SELECT
                id, nombre, primer_apellido, segundo_apellido, card_uid,
                balance, promotion_balance, promotion_withdrawable_balance, courtesy_balance
            FROM clients
            WHERE id = ?
        `).get(clientId);
        return res.status(200).json({
            ok: true,
            message: "RFID actualizado correctamente",
            data: { client: { ...client, deposit_play_only_balance: getDepositPlayOnlyBalance(clientId) } },
        });
    } catch (error) {
        const mapped = cardReplacementErrors[error.message];
        if (mapped) {
            return res.status(mapped[0]).json({
                ok: false,
                code: error.message,
                message: mapped[1],
            });
        }
        console.error("Error actualizando RFID:", error);
        return res.status(500).json({
            ok: false,
            message: "No se pudo actualizar el RFID",
        });
    }
};

/* =========================================================
   OBTENER CLIENTE POR RFID
========================================================= */

export const getClientByRfid = (req, res) => {
    try {
        const { card_uid } = req.params;
        if (!card_uid) {
            return res.status(400).json({
                ok: false,
                message: "La tarjeta es requerida para buscar",
            });
        }
        const cleanTag = cleanRfid(card_uid);
        if (!cleanTag) {
            return res.status(400).json({
                ok: false,
                message: "La tarjeta es requerida para buscar",
            });
        }
        const client = db
            .prepare(
                `
        SELECT
            id,
            category,
            nombre,
            primer_apellido,
            segundo_apellido,
            genero,
            celular,
            email,
            curp,
            nacimiento,
            registro,
            hora,
            card_uid,
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM
            clients
        WHERE
            UPPER(card_uid) = UPPER(?)
        `,
            )
            .get(cleanTag);
        if (!client) {
            return res.status(404).json({
                ok: false,
                message: "Cliente no encontrado",
            });
        }
        const activeMachineSession = db
            .prepare(
                `
            SELECT id, machine_id, status, started_date, started_time
            FROM machine_sessions
            WHERE client_id = ? AND status = 'active'
            LIMIT 1
            `,
            )
            .get(client.id) || null;
        const securityCard = cardStatus(client.id);
        return res.status(200).json({
            ok: true,
            data: {
                client: {
                    ...client,
                    deposit_play_only_balance: getDepositPlayOnlyBalance(client.id),
                    balance_wagering: getBalanceWageringProgress(client.id),
                    active_machine_session: activeMachineSession,
                    card_status: securityCard?.status ?? "enabled",
                },
            },
        });
    } catch (error) {
        console.error("Error buscando cliente por RFID:", error);
        return res.status(500).json({
            ok: false,
            message: error.message ?? "No se pudo buscar el cliente",
        });
    }
};
