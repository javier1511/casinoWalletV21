import {
    accountLockedFundLoad,
    cancelUndispatchedLockedLoad,
} from "../promotions/replay/promotionReplay.service.js";
import { assertMachineNotRetained } from "../recovery/sessionResolution.context.js";
import { assertNoAdministrativeResolution } from "../recovery/resolution.service.js";
import {
    recordDispatchGrant,
    getDispatchReport,
} from "../recovery/dispatch.service.js";
import { assertSessionNotRecovering } from "../recovery/context.js";
import { parseAftEvidence, moneyToCents } from "../security/aftEvidence.js";
import db from "../database/db.js";
import { updateClientWalletForFundLoad } from "./clientWalletUpdate.js";
import { appendSessionEvent } from "../operations/telemetry.service.js";
import machineSessionsRepository from "./machineSessions.repository.js";
import sessionFundActivityRepository from "./sessionFundActivity.repository.js";
import walletTransactionsRepository from "./walletTransactions.repository.js";
import clientPromotionsRepository from "../promotions/clientPromotions.repository.js";
import gatewayRepository from "./gateway.repository.js";
import gatewayCommandsRepository from "./gatewayCommands.repository.js";
import gatewayEventsService from "./gatewayEvents.service.js";
import machineFundLoadsRepository from "./machineFundLoads.repository.js";

/* =========================================================
   HELPERS
========================================================= */

const parseJsonSafely = (value) => {
    if (value === null || value === undefined || value === "") {
        return null;
    }
    if (typeof value !== "string") {
        return value;
    }
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
};
const toMoney = (value) => {
    const amount = Number(value ?? 0);
    if (!Number.isFinite(amount)) {
        throw new Error("INVALID_MONEY_AMOUNT");
    }
    return Number(amount.toFixed(2));
};

/* =========================================================
   RESOLVE FUND SOURCE

   machine_fund_loads debe contener exactamente
   el desglose de las fuentes monetarias.
========================================================= */

const resolveFundSource = (fundLoad) => {
    const balanceAmount = toMoney(fundLoad.balance_amount);
    const promotionAmount = toMoney(fundLoad.promotion_amount);
    const promotionWithdrawableAmount = toMoney(
        fundLoad.promotion_withdrawable_amount,
    );
    const courtesyAmount = toMoney(fundLoad.courtesy_amount);
    const sources = [
        {
            source: "promotion_locked",
            amount: toMoney(fundLoad.promotion_locked_amount),
        },
        {
            source: "balance",
            amount: balanceAmount,
        },
        {
            source: "promotion",
            amount: promotionAmount,
        },
        {
            source: "promotion_withdrawable",
            amount: promotionWithdrawableAmount,
        },
        {
            source: "courtesy",
            amount: courtesyAmount,
        },
    ].filter((item) => {
        return item.amount > 0;
    });
    if (sources.length === 0) {
        throw new Error("FUND_LOAD_WITHOUT_SOURCE");
    }
    if (sources.length > 1) {
        return {
            source: "mixed",
            amount:
                sources.reduce(
                    (total, item) => total + Math.round(item.amount * 100),
                    0,
                ) / 100,
            components: sources,
        };
    }
    return { ...sources[0], components: sources };
};

/* =========================================================
   CREATE GATEWAY COMMAND
========================================================= */

const createGatewayCommand = (gatewayId, payload, userId = null) => {
    const id = Number(gatewayId);
    if (!Number.isInteger(id) || id <= 0) {
        return null;
    }
    const gateway = gatewayRepository.findById(id);
    if (!gateway) {
        return null;
    }
    if (!payload?.command || typeof payload.command !== "string") {
        throw new Error("COMMAND_REQUIRED");
    }
    const result = gatewayCommandsRepository.createCommand({
        gateway_id: id,
        command: payload.command,
        payload: payload.payload ?? null,
        status: "pending",
    });
    const createdCommand = gatewayCommandsRepository.findById(
        Number(result.lastInsertRowid),
    );
    if (!createdCommand) {
        throw new Error("COMMAND_CREATE_FAILED");
    }
    gatewayEventsService.createGatewayEvent({
        gatewayId: id,
        eventType: "command_created",
        description: `Comando ${payload.command} creado`,
        userId,
    });
    return createdCommand;
};

/* =========================================================
   GET PENDING COMMANDS
========================================================= */

const getPendingCommands = (gatewayId) => {
    const id = Number(gatewayId);
    if (!Number.isInteger(id) || id <= 0) {
        return null;
    }
    const gateway = gatewayRepository.findById(id);
    if (!gateway) {
        return null;
    }
    return gatewayCommandsRepository
        .findPendingByGatewayId(id)
        .map((command) => {
            return {
                ...command,
                payload: parseJsonSafely(command.payload),
                result: parseJsonSafely(command.result),
            };
        });
};

/* =========================================================
   COMMAND HISTORY
========================================================= */

const getCommandHistory = (gatewayId) => {
    const id = Number(gatewayId);
    if (!Number.isInteger(id) || id <= 0) {
        return null;
    }
    const gateway = gatewayRepository.findById(id);
    if (!gateway) {
        return null;
    }
    return gatewayCommandsRepository
        .findHistoryByGatewayId(id)
        .map((command) => {
            return {
                ...command,
                payload: parseJsonSafely(command.payload),
                result: parseJsonSafely(command.result),
            };
        });
};

/* =========================================================
   MARK COMMAND AS PROCESSING
========================================================= */

const markCommandAsProcessing = (commandId, gatewayId, receipt = null) => {
    assertNoAdministrativeResolution(Number(commandId));
    const id = Number(commandId);
    const gateway_id = Number(gatewayId);
    if (
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        !Number.isSafeInteger(gateway_id) ||
        gateway_id <= 0
    ) {
        return null;
    }
    // El permiso de despacho y la carga cambian en una sola transacción.
    // Un permiso anterior no es autorización para repetir una transferencia.
    return db
        .transaction(() => {
            const command = gatewayCommandsRepository.findByIdAndGatewayId(
                id,
                gateway_id,
            );
            if (!command) {
                return null;
            }
            const financial = command.command === "SAS_CREDIT_TRANSFER";
            if (command.status === "processing") {
                if (financial) {
                    throw new Error("SAS_TRANSFER_RECONCILIATION_REQUIRED");
                }
                return command;
            }
            if (command.status !== "pending") {
                return false;
            }
            if (financial) {
                const payload = parseJsonSafely(command.payload);
                if (payload?.dispatchProtocol === 3 && !receipt) {
                    throw new Error("DISPATCH_RECEIPT_REQUIRED");
                }
                if (receipt) {
                    recordDispatchGrant(command, receipt);
                }
                const load = machineFundLoadsRepository.findById(
                    Number(payload?.fundLoadId),
                );
                if (!load) {
                    throw new Error("FUND_LOAD_NOT_FOUND");
                }
                if (
                    Number(load.gateway_id) !== gateway_id ||
                    Number(load.gateway_command_id) !== id ||
                    Number(load.machine_session_id) !==
                        Number(payload.machineSessionId) ||
                    Number(load.client_id) !== Number(payload.clientId) ||
                    Number(load.machine_id) !== Number(payload.machineId)
                ) {
                    throw new Error("FUND_LOAD_COMMAND_IDENTITY_CONFLICT");
                }
                const session = machineSessionsRepository.findById(
                    load.machine_session_id,
                );
                if (
                    !session ||
                    session.status !== "active" ||
                    session.cashout_transaction_id
                ) {
                    throw new Error("SESSION_NOT_AVAILABLE_FOR_LOAD");
                }
                assertMachineNotRetained(session.machine_id);
                assertSessionNotRecovering(session.id);
                if (load.status !== "pending") {
                    throw new Error("SAS_TRANSFER_RECONCILIATION_REQUIRED");
                }
                if (
                    machineFundLoadsRepository.markProcessing(load.id)
                        .changes !== 1
                ) {
                    throw new Error("FUND_LOAD_PROCESSING_FAILED");
                }
            }
            if (
                gatewayCommandsRepository.markAsProcessing({
                    id,
                    gateway_id,
                }).changes !== 1
            ) {
                throw new Error("COMMAND_PROCESSING_FAILED");
            }
            gatewayEventsService.createGatewayEvent({
                gatewayId: gateway_id,
                eventType: "command_processing",
                description: `Comando ${command.command} en procesamiento`,
                userId: null,
            });
            return gatewayCommandsRepository.findById(id);
        })
        .immediate();
};

/* =========================================================
   COMPLETE FUND LOAD

   ESTE ES EL PUNTO CONTABLE REAL.

   Raspberry ya confirmó que AFT fue exitoso.

   En una sola transacción:

       1. validar fund load
       2. identificar UNA fuente
       3. descontar wallet
       4. actualizar machine_session
       5. registrar session_fund_activity
       6. crear wallet_transaction
       7. completar fund load
       8. completar gateway command
========================================================= */

// El llamador mantiene la transacción SQLite de toda la transferencia.
// Si una cartera no coincide, se revierte el desglose completo.
const accountFundComponent = ({
    session,
    fundLoad,
    commandPayload,
    source,
    amount,
    mixed,
}) => {
    /* =========================================
       CLIENT
    ========================================= */

    const client = db
        .prepare(
            `
        SELECT
            id,
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM
            clients
        WHERE
            id = ?
        `,
        )
        .get(fundLoad.client_id);
    if (!client) {
        throw new Error("CLIENT_NOT_FOUND");
    }
    const before = {
        balance: toMoney(client.balance),
        promotion: toMoney(client.promotion_balance),
        promotionWithdrawable: toMoney(client.promotion_withdrawable_balance),
        courtesy: toMoney(client.courtesy_balance),
    };
    const after = {
        ...before,
    };

    /* =========================================
       SESSION MULTI-WALLET
        Cada fund load sigue teniendo UNA sola fuente,
       pero una sesión puede completar cargas de
       balance, promotion y courtesy en ese orden.
    ========================================= */

    /* =========================================
       COMMAND SOURCE VALIDATION
    ========================================= */

    /* =========================================
       PROMOTION ASSOCIATION
        La promoción autoritativa es la que quedó
       vinculada a machine_sessions al abrir la
       sesión.
        NO buscamos la promoción activa actual.
    ========================================= */

    let clientPromotionId = null;
    if (source === "promotion") {
        if (
            session.client_promotion_id === null ||
            session.client_promotion_id === undefined
        ) {
            throw new Error("SESSION_PROMOTION_NOT_LINKED");
        }
        clientPromotionId = Number(session.client_promotion_id);
        if (!Number.isInteger(clientPromotionId) || clientPromotionId <= 0) {
            throw new Error("SESSION_PROMOTION_ID_INVALID");
        }
        const sessionPromotion =
            clientPromotionsRepository.findById(clientPromotionId);
        if (!sessionPromotion) {
            throw new Error("SESSION_PROMOTION_NOT_FOUND");
        }
        if (Number(sessionPromotion.client_id) !== Number(client.id)) {
            throw new Error("SESSION_PROMOTION_CLIENT_MISMATCH");
        }

        /*
         * Si venció durante la sesión debe seguir
         * ACTIVE porque la expiración está
         * deferred hasta cerrar la sesión.
         */
        if (!["active", "completed"].includes(sessionPromotion.status)) {
            throw new Error("SESSION_PROMOTION_NOT_ACTIVE");
        }
        if (
            commandPayload?.clientPromotionId !== null &&
            commandPayload?.clientPromotionId !== undefined &&
            Number(commandPayload.clientPromotionId) !== clientPromotionId
        ) {
            throw new Error("COMMAND_PROMOTION_MISMATCH");
        }
    } else {
        clientPromotionId = null;
    }

    /* =========================================
       DESCONTAR UNA SOLA WALLET
    ========================================= */

    let transactionType = null;
    let walletType = null;
    let description = null;
    let sessionFunds = {
        balance_used: 0,
        promotion_used: 0,
        promotion_withdrawable_used: 0,
        courtesy_used: 0,
    };
    switch (source) {
        case "balance":
            if (before.balance < amount) {
                throw new Error("INSUFFICIENT_BALANCE");
            }
            after.balance = toMoney(before.balance - amount);
            transactionType = "load_balance_to_machine";
            walletType = "balance";
            description = "Balance cargado a máquina";
            sessionFunds.balance_used = amount;
            break;
        case "promotion":
            if (before.promotion < amount) {
                throw new Error("INSUFFICIENT_PROMOTION");
            }
            after.promotion = toMoney(before.promotion - amount);
            transactionType = "load_promotion_to_machine";
            walletType = "promotion";
            description = "Promoción cargada a máquina";
            sessionFunds.promotion_used = amount;
            break;
        case "promotion_withdrawable":
            if (before.promotionWithdrawable < amount) {
                throw new Error("INSUFFICIENT_PROMOTION_WITHDRAWABLE");
            }
            after.promotionWithdrawable = toMoney(
                before.promotionWithdrawable - amount,
            );
            transactionType = "load_promotion_withdrawable_to_machine";
            walletType = "promotion_withdrawable";
            description = "Promotion withdrawable cargado a máquina";
            sessionFunds.promotion_withdrawable_used = amount;
            break;
        case "courtesy":
            if (before.courtesy < amount) {
                throw new Error("INSUFFICIENT_COURTESY");
            }
            after.courtesy = toMoney(before.courtesy - amount);
            transactionType = "load_courtesy_to_machine";
            walletType = "courtesy";
            description = "Cortesía cargada a máquina";
            sessionFunds.courtesy_used = amount;
            break;
        default:
            throw new Error("INVALID_FUND_SOURCE");
    }

    /* =========================================
       UPDATE CLIENT
    ========================================= */

    // Sólo cambia la cartera que financió la carga. Los cuatro valores
    // de control deben ser los originales de SQLite, sin redondear:
    // 0.1 + 0.2 no es exactamente 0.3 en almacenamiento REAL.
    updateClientWalletForFundLoad(db, client, source, after);

    /* =========================================
       SESSION USED FUNDS
    ========================================= */

    const sessionResult = machineSessionsRepository.incrementUsedFunds({
        id: session.id,
        ...sessionFunds,
    });
    if (sessionResult.changes !== 1) {
        throw new Error("SESSION_USED_FUNDS_UPDATE_FAILED");
    }

    /* =========================================
       SESSION FUND ACTIVITY
    ========================================= */

    const activityResult = sessionFundActivityRepository.addLoaded({
        machine_session_id: session.id,
        fund_type: source,
        amount,
    });
    if (activityResult?.changes !== undefined && activityResult.changes !== 1) {
        throw new Error("SESSION_FUND_ACTIVITY_CREATE_FAILED");
    }

    /* =========================================
       WALLET TRANSACTION
        Un asiento por cartera; la referencia incluye el origen en cargas mixtas.
    ========================================= */

    const walletTransaction = walletTransactionsRepository.create({
        client_id: client.id,
        machine_id: fundLoad.machine_id,
        machine_session_id: session.id,
        client_promotion_id: clientPromotionId,
        transaction_type: transactionType,
        wallet_type: walletType,
        amount,
        balance_before: before.balance,
        promotion_balance_before: before.promotion,
        promotion_withdrawable_balance_before: before.promotionWithdrawable,
        courtesy_balance_before: before.courtesy,
        balance_after: after.balance,
        promotion_balance_after: after.promotion,
        promotion_withdrawable_balance_after: after.promotionWithdrawable,
        courtesy_balance_after: after.courtesy,
        status: "completed",
        reference: mixed
            ? `FUND_LOAD:${fundLoad.id}:${source}`
            : `FUND_LOAD:${fundLoad.id}`,
        description,
    });
    if (
        walletTransaction?.changes !== undefined &&
        walletTransaction.changes !== 1
    ) {
        throw new Error("WALLET_TRANSACTION_CREATE_FAILED");
    }

    return { before, after, clientPromotionId };
};

const completeFundLoad = ({ command, gatewayId, payload = {} }) => {
    const commandPayload = parseJsonSafely(command.payload);
    const fundLoadId = Number(commandPayload?.fundLoadId);
    if (!Number.isInteger(fundLoadId) || fundLoadId <= 0) {
        throw new Error("FUND_LOAD_ID_INVALID");
    }
    const transaction = db.transaction(() => {
        /* =========================================
       FUND LOAD
    ========================================= */

        const fundLoad = machineFundLoadsRepository.findById(fundLoadId);
        if (!fundLoad) {
            throw new Error("FUND_LOAD_NOT_FOUND");
        }
        if (Number(fundLoad.gateway_id) !== Number(gatewayId)) {
            throw new Error("FUND_LOAD_GATEWAY_MISMATCH");
        }
        if (
            fundLoad.gateway_command_id !== null &&
            Number(fundLoad.gateway_command_id) !== Number(command.id)
        ) {
            throw new Error("FUND_LOAD_COMMAND_MISMATCH");
        }

        /* =========================================
       IDEMPOTENCIA
    ========================================= */

        if (fundLoad.status === "completed") {
            // Nunca dar por confirmado un comando SAS solo porque
            // la carga aparece como completada en SQLite.
            // Una discrepancia requiere conciliación explícita.
            if (command.status !== "completed") {
                throw new Error("SAS_TRANSFER_RECONCILIATION_REQUIRED");
            }
            return {
                command: gatewayCommandsRepository.findById(command.id),
                fundLoad,
                alreadyCompleted: true,
            };
        }
        if (!["pending", "processing"].includes(fundLoad.status)) {
            throw new Error("FUND_LOAD_NOT_PROCESSABLE");
        }

        /* =========================================
       DESGLOSE DE CARTERAS
    ========================================= */

        const { source, amount, components } = resolveFundSource(fundLoad);
        if (source === "mixed") {
            const keys = [
                "balance",
                "promotion",
                "promotion_locked",
                "courtesy",
                "promotion_withdrawable",
            ];
            if (
                !commandPayload.fundingBreakdown ||
                keys.some(
                    (key) =>
                        moneyToCents(
                            commandPayload.fundingBreakdown[`${key}_amount`],
                        ) !== moneyToCents(fundLoad[`${key}_amount`] || 0),
                )
            ) {
                throw new Error("COMMAND_FUND_BREAKDOWN_MISMATCH");
            }
        }
        const requestedAmount = toMoney(fundLoad.requested_amount);

        // Comparar centavos enteros, no números flotantes.
        // Rechazar también importes con fracciones de centavo.
        const amountInCents = Math.round(amount * 100);
        const requestedInCents = Math.round(requestedAmount * 100);
        if (
            !Number.isFinite(amount) ||
            !Number.isFinite(requestedAmount) ||
            amount <= 0 ||
            requestedAmount <= 0 ||
            Math.abs(amount * 100 - amountInCents) > 0.000001 ||
            Math.abs(requestedAmount * 100 - requestedInCents) > 0.000001 ||
            amountInCents !== requestedInCents
        ) {
            throw new Error("FUND_LOAD_AMOUNT_MISMATCH");
        }
        parseAftEvidence(payload?.result?.rawResponseHex, {
            transactionId:
                commandPayload?.sasTransactionId ?? `GW${command.id}`,
            direction: "to_machine",
            amountCents: moneyToCents(fundLoad.requested_amount),
        });
        if (fundLoad.gateway_command_id !== command.id) {
            throw new Error("FUND_LOAD_COMMAND_MISMATCH");
        }

        /* =========================================
       SESSION
    ========================================= */

        const session = machineSessionsRepository.findById(
            fundLoad.machine_session_id,
        );
        if (!session) {
            throw new Error("SESSION_NOT_FOUND");
        }
        if (session.status !== "active") {
            throw new Error("SESSION_NOT_ACTIVE");
        }
        if (Number(session.client_id) !== Number(fundLoad.client_id)) {
            throw new Error("FUND_LOAD_CLIENT_MISMATCH");
        }
        if (Number(session.machine_id) !== Number(fundLoad.machine_id)) {
            throw new Error("FUND_LOAD_MACHINE_MISMATCH");
        }

        if (commandPayload?.source && commandPayload.source !== source) {
            throw new Error("COMMAND_FUND_SOURCE_MISMATCH");
        }
        let firstWallet = null;
        let lastWallet = null;
        for (const component of components) {
            if (component.source === "promotion_locked") {
                accountLockedFundLoad({ session, fundLoad, commandPayload });
            } else {
                const accounted = accountFundComponent({
                    session,
                    fundLoad,
                    commandPayload,
                    source: component.source,
                    amount: component.amount,
                    mixed: source === "mixed",
                });
                if (!firstWallet) firstWallet = accounted.before;
                lastWallet = accounted.after;
            }
        }

        /* =========================================
       FUND LOAD COMPLETED
    ========================================= */

        const machineReference =
            payload.result?.machineReference ??
            payload.machineReference ??
            null;
        const fundLoadResult = machineFundLoadsRepository.markCompleted({
            id: fundLoad.id,
            machine_reference: machineReference,
        });
        if (fundLoadResult.changes !== 1) {
            throw new Error("FUND_LOAD_COMPLETE_FAILED");
        }

        /* =========================================
       COMMAND COMPLETED
    ========================================= */

        const commandResult = gatewayCommandsRepository.markAsCompleted({
            id: command.id,
            gateway_id: gatewayId,
            result: payload.result ?? null,
        });
        if (commandResult.changes !== 1) {
            throw new Error("COMMAND_COMPLETE_FAILED");
        }

        /* =========================================
       UPDATED CLIENT
    ========================================= */

        const updatedClient = db
            .prepare(
                `
        SELECT
            id,
            balance,
            promotion_balance,
            promotion_withdrawable_balance,
            courtesy_balance
        FROM
            clients
        WHERE
            id = ?
        `,
            )
            .get(fundLoad.client_id);
        return {
            command: gatewayCommandsRepository.findById(command.id),
            fundLoad: machineFundLoadsRepository.findById(fundLoad.id),
            session: machineSessionsRepository.findById(session.id),
            client: updatedClient,
            source,
            clientPromotionId: session.client_promotion_id,
            debited: {
                source,
                amount,
                total: amount,
            },
            walletBefore: firstWallet,
            walletAfter: lastWallet,
            alreadyCompleted: false,
        };
    });
    return transaction.immediate();
};

/* =========================================================
   COMPLETE COMMAND
========================================================= */

const completeCommand = (commandId, gatewayId, payload = {}) => {
    assertNoAdministrativeResolution(Number(commandId));
    const id = Number(commandId);
    const gateway_id = Number(gatewayId);
    if (
        !Number.isInteger(id) ||
        id <= 0 ||
        !Number.isInteger(gateway_id) ||
        gateway_id <= 0
    ) {
        return null;
    }
    const command = gatewayCommandsRepository.findByIdAndGatewayId(
        id,
        gateway_id,
    );
    if (!command) {
        return null;
    }
    if (command.command === "SAS_CREDIT_TRANSFER") {
        if (getDispatchReport(command.id)?.phase === "not_sent") {
            throw new Error("DISPATCH_RESULT_CONFLICT");
        }
        const data = parseJsonSafely(command.payload);
        const proof = parseAftEvidence(payload?.result?.rawResponseHex, {
            transactionId: data?.sasTransactionId ?? `GW${command.id}`,
            direction: "to_machine",
            amountCents: moneyToCents(data?.requestedAmount),
        });
        payload = {
            ...payload,
            result: {
                ...payload.result,
                ...proof,
            },
        };
    }

    /* =====================================================
     IDEMPOTENCIA
  ===================================================== */

    if (command.status === "completed") {
        if (command.command === "SAS_CREDIT_TRANSFER") {
            const saved = parseJsonSafely(command.result);
            const incoming = payload?.result;
            // Reintentos sin datos o con un resultado distinto no confirman nada.
            if (
                !incoming ||
                incoming.success !== true ||
                !saved ||
                (saved.success !== true &&
                    saved.reconciliation !== "manual_test_recovery")
            ) {
                throw new Error("SAS_COMPLETION_RESULT_CONFLICT");
            }
            const savedReference =
                saved.transactionId ?? saved.machineReference;
            const incomingReference =
                incoming.transactionId ?? incoming.machineReference;
            if (
                !savedReference ||
                !incomingReference ||
                String(savedReference) !== String(incomingReference)
            ) {
                throw new Error("SAS_COMPLETION_RESULT_CONFLICT");
            }
            if (
                saved.amountCents != null &&
                incoming.amountCents != null &&
                Number(saved.amountCents) !== Number(incoming.amountCents)
            ) {
                throw new Error("SAS_COMPLETION_RESULT_CONFLICT");
            }
        }
        return gatewayCommandsRepository.findById(command.id);
    }

    /* =====================================================
     SAS CREDIT TRANSFER
     Nunca reabrir un comando fallido ni confirmar
     una transferencia sin un resultado explícito.
  ===================================================== */

    if (command.command === "SAS_CREDIT_TRANSFER") {
        if (command.status === "failed") {
            throw new Error("SAS_TRANSFER_RECONCILIATION_REQUIRED");
        }
        if (!["pending", "processing"].includes(command.status)) {
            throw new Error("COMMAND_NOT_PROCESSABLE");
        }
        if (
            !payload.result ||
            typeof payload.result !== "object" ||
            Array.isArray(payload.result) ||
            payload.result.success !== true
        ) {
            throw new Error("SAS_TRANSFER_SUCCESS_CONFIRMATION_REQUIRED");
        }

        // La confirmación debe identificar inequívocamente la operación.
        const confirmation = payload.result;
        const expectedTransactionId =
            parseJsonSafely(command.payload)?.sasTransactionId ??
            `GW${command.id}`;
        if (
            confirmation.transactionId != null &&
            confirmation.transactionId !== expectedTransactionId
        ) {
            throw new Error("SAS_TRANSACTION_ID_CONFLICT");
        }
        if (confirmation.amountCents != null) {
            const commandData = parseJsonSafely(command.payload);
            const expectedCents = Math.round(
                Number(commandData?.requestedAmount) * 100,
            );
            if (
                !Number.isSafeInteger(expectedCents) ||
                !Number.isSafeInteger(confirmation.amountCents) ||
                expectedCents !== confirmation.amountCents
            ) {
                throw new Error("SAS_COMPLETION_AMOUNT_CONFLICT");
            }
        }
        if (!confirmation.transactionId && !confirmation.machineReference) {
            throw new Error("SAS_COMPLETION_REFERENCE_REQUIRED");
        }
        /* =========================================
       CONSERVAR RECIBO SAS ANTES DE CONTABILIZAR
        Aunque el UPDATE de clients falle y SQLite revierta
       la transacción financiera, el recibo físico sigue
       vinculado a la sesión y al comando ORIGINAL.
    ========================================= */
        const commandData = parseJsonSafely(command.payload);
        const now = new Date().toISOString();
        const audit = db
            .prepare(
                `
        INSERT INTO
            sas_fund_load_confirmation_audit (
                command_id,
                machine_session_id,
                transaction_id,
                raw_response_hex,
                state,
                error_code,
                attempts,
                first_seen_at,
                updated_at
            )
        VALUES
            (?, ?, ?, ?, 'evidence_received', NULL, 1, ?, ?)
        ON CONFLICT (command_id) DO UPDATE
        SET
            attempts = attempts + 1,
            updated_at = excluded.updated_at
        WHERE
            raw_response_hex = excluded.raw_response_hex
            AND transaction_id = excluded.transaction_id
        `,
            )
            .run(
                command.id,
                Number(commandData.machineSessionId),
                confirmation.transactionId,
                confirmation.rawResponseHex,
                now,
                now,
            );
        if (audit.changes !== 1) {
            throw new Error("SAS_AFT_PROOF_CONFLICT");
        }
        appendSessionEvent(
            Number(commandData.machineSessionId),
            "aft_load_receipt_received",
            {
                transactionId: confirmation.transactionId,
                source: "sas_aft",
                phase: "accounting_pending",
            },
        );
        let result;
        try {
            result = completeFundLoad({
                command,
                gatewayId: gateway_id,
                payload,
            });
        } catch (error) {
            // Esta escritura es independiente de la transacción financiera.
            // Nunca convierte la carga a completed ni descuenta cartera.
            db.prepare(
                `
        UPDATE sas_fund_load_confirmation_audit
        SET
            state = 'accounting_failed',
            error_code = ?,
            updated_at = ?
        WHERE
            command_id = ?
        `,
            ).run(
                String(error.message).slice(0, 150),
                new Date().toISOString(),
                command.id,
            );
            appendSessionEvent(
                Number(commandData.machineSessionId),
                "aft_load_accounting_blocked",
                {
                    transactionId: confirmation.transactionId,
                    source: "backend",
                    causeCode: error.message,
                },
            );
            throw error;
        }
        db.prepare(
            `
        UPDATE sas_fund_load_confirmation_audit
        SET
            state = 'accounted',
            error_code = NULL,
            updated_at = ?
        WHERE
            command_id = ?
        `,
        ).run(new Date().toISOString(), command.id);
        appendSessionEvent(
            Number(commandData.machineSessionId),
            "aft_load_accounted",
            {
                transactionId: confirmation.transactionId,
                source: "backend",
                phase: "completed",
            },
        );
        gatewayEventsService.createGatewayEvent({
            gatewayId: gateway_id,
            eventType: "command_completed",
            description: `Comando ${command.command} completado`,
            userId: null,
        });
        return result;
    }

    /* =====================================================
     RESTO
  ===================================================== */

    const result = gatewayCommandsRepository.markAsCompleted({
        id: command.id,
        gateway_id,
        result: payload.result ?? null,
    });
    if (result.changes === 0) {
        return false;
    }
    gatewayEventsService.createGatewayEvent({
        gatewayId: gateway_id,
        eventType: "command_completed",
        description: `Comando ${command.command} completado`,
        userId: null,
    });
    return gatewayCommandsRepository.findById(command.id);
};

/* =========================================================
   FAIL COMMAND
========================================================= */

const failCommand = (commandId, gatewayId, payload = {}) => {
    const id = Number(commandId);
    const gateway_id = Number(gatewayId);
    if (
        !Number.isInteger(id) ||
        id <= 0 ||
        !Number.isInteger(gateway_id) ||
        gateway_id <= 0
    ) {
        return null;
    }
    const command = gatewayCommandsRepository.findByIdAndGatewayId(
        id,
        gateway_id,
    );
    if (!command) {
        return null;
    }

    /*
     * Nunca convertimos un comando completado
     * en failed.
     */
    if (command.status === "completed") {
        return command;
    }
    if (command.status === "failed") {
        return command;
    }
    const errorMessage = String(
        payload.errorMessage ?? payload.error_message ?? "Error desconocido",
    ).slice(0, 1000);
    if (
        command.command === "SAS_CREDIT_TRANSFER" &&
        command.status === "processing"
    ) {
        // Tras autorizar el despacho, un error HTTP/USB no demuestra que AFT no ocurrió.
        // Conservar el bloqueo; la recuperación debe obtener evidencia de la máquina.
        return db
            .transaction(() => {
                db.prepare(
                    `
        UPDATE gateway_commands
        SET
            error_message = ?,
            updated_at = ?
        WHERE
            id = ?
            AND status = 'processing'
        `,
                ).run(
                    `SAS_TRANSFER_RECONCILIATION_REQUIRED: ${errorMessage}`,
                    new Date().toISOString(),
                    id,
                );
                db.prepare(
                    `
        UPDATE machine_fund_loads
        SET
            error_message = ?,
            updated_at = ?
        WHERE
            gateway_command_id = ?
            AND status = 'processing'
        `,
                ).run(errorMessage, new Date().toISOString(), id);
                gatewayEventsService.createGatewayEvent({
                    gatewayId: gateway_id,
                    eventType: "command_reconciliation_required",
                    description: `Comando ${id}: error después del permiso de despacho; no se asume fracaso de AFT`,
                    userId: null,
                });
                return gatewayCommandsRepository.findById(id);
            })
            .immediate();
    }
    const transaction = db.transaction(() => {
        const result = gatewayCommandsRepository.markAsFailed({
            id: command.id,
            gateway_id,
            error_message: errorMessage,
        });
        if (result.changes !== 1) {
            throw new Error("COMMAND_FAIL_UPDATE_FAILED");
        }

        /*
         * Primero sincronizamos por la relación persistida
         * gateway_command_id. Esta es la fuente más robusta
         * para evitar fund loads huérfanos.
         */
        if (command.command === "SAS_CREDIT_TRANSFER") {
            const linkedLoads = db
                .prepare(
                    "SELECT id FROM machine_fund_loads WHERE gateway_command_id = ? AND status IN ('pending', 'processing')",
                )
                .all(command.id);
            machineFundLoadsRepository.markFailedByGatewayCommandId({
                gateway_command_id: command.id,
                error_message: errorMessage,
            });
            for (const linked of linkedLoads) {
                cancelUndispatchedLockedLoad(linked.id);
            }
        }
        const commandPayload = parseJsonSafely(command.payload);

        /*
         * Compatibilidad/fallback para comandos anteriores
         * donde todavía dependíamos del fundLoadId del payload.
         */
        if (
            command.command === "SAS_CREDIT_TRANSFER" &&
            commandPayload?.fundLoadId
        ) {
            const fundLoad = machineFundLoadsRepository.findById(
                Number(commandPayload.fundLoadId),
            );
            if (
                fundLoad &&
                Number(fundLoad.gateway_id) === gateway_id &&
                ["pending", "processing"].includes(fundLoad.status)
            ) {
                const fundResult = machineFundLoadsRepository.markFailed({
                    id: fundLoad.id,
                    error_message: errorMessage,
                });
                if (fundResult.changes !== 1) {
                    throw new Error("FUND_LOAD_FAIL_UPDATE_FAILED");
                }
                cancelUndispatchedLockedLoad(fundLoad.id);
            }
        }
        return gatewayCommandsRepository.findById(command.id);
    });
    const updatedCommand = transaction.immediate();
    gatewayEventsService.createGatewayEvent({
        gatewayId: gateway_id,
        eventType: "command_failed",
        description: `Falló el comando ${command.command}: ${errorMessage}`,
        userId: null,
    });
    return updatedCommand;
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    createGatewayCommand,
    getPendingCommands,
    getCommandHistory,
    markCommandAsProcessing,
    completeCommand,
    failCommand,
};
