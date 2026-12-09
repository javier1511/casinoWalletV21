import { openingMeters, assertNoUnknownLoads } from "./sessionCredit.service.js";
import { campaignAllowsExistingFunds } from "../promotions/promotionCampaign.service.js";
import {
    getReplayBalance,
    reserveLockedLoad,
} from "../promotions/replay/promotionReplay.service.js";
import { assertMachineNotRetained } from "../recovery/sessionResolution.context.js";
import { callMachineGateway } from "../security/gatewayAuth.js";
import { assertSessionNotRecovering } from "../recovery/context.js";
import { secureGatewayFetch } from "../security/gatewayAuth.js";
import db from "../database/db.js";
import { assertOperationReady } from "../services/operationReadiness.service.js";
import machineSessionsRepository from "./machineSessions.repository.js";
import machineFundLoadsRepository from "./machineFundLoads.repository.js";
import clientPromotionsRepository from "../promotions/clientPromotions.repository.js";
import gatewayCommandsRepository from "./gatewayCommands.repository.js";

/* =========================================================
   CONSTANTS
========================================================= */

const FUND_SOURCES = {
    PROMOTION: "promotion",
    PROMOTION_LOCKED: "promotion_locked",
    PROMOTION_WITHDRAWABLE: "promotion_withdrawable",
    COURTESY: "courtesy",
    BALANCE: "balance",
};

/* =========================================================
   HELPERS
========================================================= */

const toMoney = (value) => {
    const number = Number(value ?? 0);
    if (!Number.isFinite(number)) {
        throw new Error("INVALID_MONEY_AMOUNT");
    }
    return Number(number.toFixed(2));
};
const quantizeToDenomination = (value, denomination, mode = "floor") => {
    const amount = toMoney(value);
    const unit = Number(denomination);
    if (!Number.isFinite(unit) || unit <= 0) {
        return amount;
    }
    const units = amount / unit;
    const quantizedUnits =
        mode === "round" ? Math.round(units) : Math.floor(units + 1e-9);
    return toMoney(quantizedUnits * unit);
};
const normalizeRequestedAmount = (value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("INVALID_AMOUNT");
    }
    return Number(amount.toFixed(2));
};
const getClientById = (clientId) => {
    return db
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
        .get(clientId);
};
const getMachineById = (machineId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            machines
        WHERE
            id = ?
        `,
        )
        .get(machineId);
};
const getGatewayById = (gatewayId) => {
    return db
        .prepare(
            `
        SELECT
            *
        FROM
            gateways
        WHERE
            id = ?
        `,
        )
        .get(gatewayId);
};

/* =========================================================
   VALIDATE SESSION PROMOTION

   La promoción de una sesión es autoritativa por
   machine_sessions.client_promotion_id.

   La validamos ANTES de crear el comando AFT para evitar
   que el crédito llegue físicamente a la máquina y después
   falle la contabilidad central.
========================================================= */

const validateSessionPromotion = ({ session, clientId }) => {
    if (!session.client_promotion_id) {
        throw new Error("SESSION_PROMOTION_NOT_LINKED");
    }
    const clientPromotionId = Number(session.client_promotion_id);
    if (!Number.isInteger(clientPromotionId) || clientPromotionId <= 0) {
        throw new Error("SESSION_PROMOTION_ID_INVALID");
    }
    const clientPromotion =
        clientPromotionsRepository.findById(clientPromotionId);
    if (!clientPromotion) {
        throw new Error("SESSION_PROMOTION_NOT_FOUND");
    }
    if (Number(clientPromotion.client_id) !== Number(clientId)) {
        throw new Error("SESSION_PROMOTION_CLIENT_MISMATCH");
    }

    /*
     * Si venció durante una sesión activa, el servicio de
     * expiración debe dejarla ACTIVE y diferir la expiración
     * hasta el cierre de sesión.
     */
    if (!["active", "completed"].includes(clientPromotion.status)) {
        throw new Error("SESSION_PROMOTION_NOT_PLAYABLE");
    }
    return clientPromotion;
};

/* =========================================================
   RESERVED FUNDS

   Pending / processing siguen estando físicamente en
   clients.*, pero ya están comprometidos para AFT.
========================================================= */

const getReservedFunds = (clientId) => {
    const pendingLoads =
        machineFundLoadsRepository.findPendingByClientId(clientId);
    return pendingLoads.reduce(
        (totals, load) => {
            totals.balance = toMoney(
                totals.balance + Number(load.balance_amount ?? 0),
            );
            totals.promotion = toMoney(
                totals.promotion + Number(load.promotion_amount ?? 0),
            );
            totals.promotionWithdrawable = toMoney(
                totals.promotionWithdrawable +
                    Number(load.promotion_withdrawable_amount ?? 0),
            );
            totals.courtesy = toMoney(
                totals.courtesy + Number(load.courtesy_amount ?? 0),
            );
            return totals;
        },
        {
            balance: 0,
            promotion: 0,
            promotionWithdrawable: 0,
            courtesy: 0,
        },
    );
};

/* =========================================================
   SELECT FUNDING SOURCE

   Prioridad por cada nueva carga:

       1. balance
       2. promotion (capital)
       3. promotion_locked (ganancias jugables, sólo política v1)
       4. courtesy
       5. promotion_withdrawable

   Las reservas pending/processing hacen que, al preparar
   una cola, la siguiente carga avance a la siguiente wallet.
========================================================= */

const selectFundingSource = ({
    requestedAmount,
    availablePromotion,
    availableLocked = 0,
    availableCourtesy,
    availableBalance,
    availablePromotionWithdrawable,
}) => {
    /* =====================================================
     NEXT SOURCE BY PRIORITY
     balance -> promotion -> ganancias bloqueadas -> courtesy -> promotion_withdrawable
  ===================================================== */

    if (availableBalance > 0) {
        return {
            source: FUND_SOURCES.BALANCE,
            amount: toMoney(Math.min(requestedAmount, availableBalance)),
        };
    }
    if (availablePromotion > 0) {
        return {
            source: FUND_SOURCES.PROMOTION,
            amount: toMoney(Math.min(requestedAmount, availablePromotion)),
        };
    }
    if (availableLocked > 0) {
        return {
            source: FUND_SOURCES.PROMOTION_LOCKED,
            amount: toMoney(Math.min(requestedAmount, availableLocked)),
        };
    }
    if (availableCourtesy > 0) {
        return {
            source: FUND_SOURCES.COURTESY,
            amount: toMoney(Math.min(requestedAmount, availableCourtesy)),
        };
    }
    if (availablePromotionWithdrawable > 0) {
        return {
            source: FUND_SOURCES.PROMOTION_WITHDRAWABLE,
            amount: toMoney(
                Math.min(requestedAmount, availablePromotionWithdrawable),
            ),
        };
    }
    throw new Error("INSUFFICIENT_FUNDS");
};

/* =========================================================
   BUILD FUND LOAD AMOUNTS
========================================================= */

const buildFundAmounts = ({ source, amount }) => {
    const result = {
        balance_amount: 0,
        promotion_amount: 0,
        promotion_locked_amount: 0,
        promotion_withdrawable_amount: 0,
        courtesy_amount: 0,
    };
    switch (source) {
        case FUND_SOURCES.PROMOTION_LOCKED:
            result.promotion_locked_amount = amount;
            break;
        case FUND_SOURCES.PROMOTION:
            result.promotion_amount = amount;
            break;
        case FUND_SOURCES.COURTESY:
            result.courtesy_amount = amount;
            break;
        case FUND_SOURCES.PROMOTION_WITHDRAWABLE:
            result.promotion_withdrawable_amount = amount;
            break;
        case FUND_SOURCES.BALANCE:
            result.balance_amount = amount;
            break;
        default:
            throw new Error("INVALID_FUND_SOURCE");
    }
    return result;
};

/* =========================================================
   TRIGGER GATEWAY COMMANDS
========================================================= */

const triggerGatewayCommands = async (machineId) => {
    try {
        const data = await callMachineGateway(
            machineId,
            "/api/commands/process",
            {},
        );
        return {
            triggered: true,
            body: data,
        };
    } catch (error) {
        // La carga ya existe. El heartbeat autenticado la consultará después.
        // Un error HTTP no se transforma en una transferencia fallida.
        console.warn("[GATEWAY TRIGGER]", error.message);
        return {
            triggered: false,
            reason: error.message,
        };
    }
};

/* La apertura reserva el total jugable de todas las carteras en un COMMIT.
   Las cargas manuales conservan la selección de una sola fuente.
   El débito definitivo ocurre únicamente con evidencia SAS confirmada. */

const requestLoadFunds = async ({
    machineSessionId,
    amount,
    allowQueued = false,
    combineWallets = false,
}) => {
    assertSessionNotRecovering(Number(machineSessionId));
    if (
        db
            .prepare(
                `
        SELECT
            cashout_transaction_id
        FROM
            machine_sessions
        WHERE
            id = ?
        `,
            )
            .get(Number(machineSessionId))?.cashout_transaction_id
    ) {
        throw new Error("SESSION_CLOSING_FUNDS_BLOCKED");
    }
    const sessionId = Number(machineSessionId);
    const requestedAmount = normalizeRequestedAmount(amount);

    /* =====================================================
     SESSION ID
  ===================================================== */

    if (!Number.isInteger(sessionId) || sessionId <= 0) {
        throw new Error("INVALID_SESSION_ID");
    }

    /* =====================================================
     SQLITE TRANSACTION
  ===================================================== */

    const transaction = db.transaction(() => {
        assertSessionNotRecovering(machineSessionId);

        /* =========================================
       SESSION
    ========================================= */

        const session = machineSessionsRepository.findById(sessionId);
        if (!session) {
            throw new Error("SESSION_NOT_FOUND");
        }
        assertMachineNotRetained(session.machine_id);
        assertNoUnknownLoads(session.id);
        if (session.status !== "active") {
            throw new Error("SESSION_NOT_ACTIVE");
        }
        const readiness = assertOperationReady();
        if (session.business_date !== readiness.businessDate) {
            assertOperationReady(session.business_date);
        }
        if (db.prepare("SELECT 1 FROM session_closing_leases WHERE session_id = ? AND expires_at > ?").get(sessionId, Date.now())
            || ["SESSION_PHYSICAL_CREDIT_MISMATCH","SESSION_RECEIPT_AMOUNT_REVIEW","SESSION_CREDIT_METERS_CHANGED"].includes(session.last_incident_code))
            throw new Error("SESSION_CLOSING_FUNDS_BLOCKED");
        if (session.cashout_transaction_id) {
            throw new Error("SESSION_CASHOUT_ALREADY_RESERVED");
        }

        /* =========================================
       NO PARALLEL AFT
    ========================================= */

        const activeFundLoad =
            machineFundLoadsRepository.findActiveBySessionId(sessionId);
        if (activeFundLoad && !allowQueued) {
            throw new Error("SESSION_HAS_PENDING_FUND_LOAD");
        }

        /* =========================================
       MACHINE
    ========================================= */

        const machine = getMachineById(session.machine_id);
        if (!machine) {
            throw new Error("MACHINE_NOT_FOUND");
        }
        if (Number(machine.sas_online) !== 1) {
            throw new Error("MACHINE_OFFLINE");
        }
        if (["maintenance", "disabled", "error"].includes(machine.status)) {
            throw new Error("MACHINE_NOT_AVAILABLE");
        }
        if (!machine.gateway_id) {
            throw new Error("MACHINE_WITHOUT_GATEWAY");
        }

        /* =========================================
       DENOMINATION
    ========================================= */

        const denomination = Number(session.denomination);
        if (!Number.isFinite(denomination) || denomination <= 0) {
            throw new Error("INVALID_DENOMINATION");
        }

        /* =========================================
       GATEWAY
    ========================================= */

        const gateway = getGatewayById(machine.gateway_id);
        if (!gateway) {
            throw new Error("GATEWAY_NOT_FOUND");
        }
        if (gateway.authorization_status !== "authorized") {
            throw new Error("GATEWAY_NOT_AUTHORIZED");
        }
        if (gateway.connection_status !== "online") {
            throw new Error("GATEWAY_OFFLINE");
        }
        const gatewayIp = gateway.last_ip ?? gateway.ip ?? null;

        /* =========================================
       CLIENT
    ========================================= */

        const client = getClientById(session.client_id);
        if (!client) {
            throw new Error("CLIENT_NOT_FOUND");
        }

        /* =========================================
       RESERVATIONS
    ========================================= */

        const reserved = getReservedFunds(client.id);

        /* =========================================
       AVAILABLE WALLETS
    ========================================= */

        const availableBalance = Math.max(
            0,
            toMoney(Number(client.balance ?? 0) - reserved.balance),
        );
        // Permite recargar el capital existente durante la vigencia general.
        // Restar reservas evita cargar de nuevo los 35 si su AFT sigue pendiente.
        const promotionCanLoad =
            session.client_promotion_id &&
            campaignAllowsExistingFunds(
                clientPromotionsRepository.findById(
                    session.client_promotion_id,
                ),
            );
        const availablePromotion = promotionCanLoad
            ? Math.max(
                  0,
                  toMoney(
                      Number(client.promotion_balance ?? 0) -
                          reserved.promotion,
                  ),
              )
            : 0;
        const availableCourtesy = Math.max(
            0,
            toMoney(Number(client.courtesy_balance ?? 0) - reserved.courtesy),
        );
        const availablePromotionWithdrawable = Math.max(
            0,
            toMoney(
                Number(client.promotion_withdrawable_balance ?? 0) -
                    reserved.promotionWithdrawable,
            ),
        );

        /*
         * Las cuatro carteras son jugables.
         * promotion_withdrawable se consume al final de la prioridad
         * para preservar primero el dinero ya liberado.
         */
        const locked =
            session.promotion_replay_version === 1
                ? getReplayBalance(session.client_promotion_id)
                : null;
        const availableLocked = locked?.eligible
            ? locked.availableCents / 100
            : 0;
        const totalPlayableAvailable = toMoney(
            availablePromotion +
                availableLocked +
                availableCourtesy +
                availableBalance +
                availablePromotionWithdrawable,
        );
        if (totalPlayableAvailable <= 0) {
            throw new Error("INSUFFICIENT_FUNDS");
        }

        /* =========================================
       SELECT SOURCE
    ========================================= */

        /*
         * IMPORTANTE:
         *
         * selectFundingSource() no debe elegir una wallet que tenga
         * saldo positivo pero menor a una denominación SAS.
         *
         * Ejemplo:
         *   balance = 0.02
         *   denomination = 0.05
         *
         * Antes se elegía balance porque 0.02 > 0 y después
         * quantizeToDenomination(0.02, 0.05) devolvía 0,
         * provocando INSUFFICIENT_FUNDS sin permitir avanzar a
         * promotion/courtesy.
         *
         * Para seleccionar la fuente usamos solamente la parte
         * físicamente transferible de cada wallet. El residuo
         * permanece intacto en clients.*.
         */
        const transferableBalance = quantizeToDenomination(
            availableBalance,
            denomination,
            "floor",
        );
        const transferablePromotion = quantizeToDenomination(
            availablePromotion,
            denomination,
            "floor",
        );
        const transferableCourtesy = quantizeToDenomination(
            availableCourtesy,
            denomination,
            "floor",
        );
        const transferablePromotionWithdrawable = quantizeToDenomination(
            availablePromotionWithdrawable,
            denomination,
            "floor",
        );
        const transferableLocked = quantizeToDenomination(
            availableLocked,
            denomination,
            "floor",
        );
        const totalTransferableAvailable = toMoney(
            transferableBalance +
                transferablePromotion +
                transferableLocked +
                transferableCourtesy +
                transferablePromotionWithdrawable,
        );
        if (totalTransferableAvailable <= 0) {
            throw new Error("INSUFFICIENT_TRANSFERABLE_FUNDS");
        }
        const funding = combineWallets
            ? { source: "mixed", amount: totalTransferableAvailable }
            : selectFundingSource({
                  requestedAmount,
                  availablePromotion: transferablePromotion,
                  availableLocked: transferableLocked,
                  availableCourtesy: transferableCourtesy,
                  availableBalance: transferableBalance,
                  availablePromotionWithdrawable:
                      transferablePromotionWithdrawable,
              });
        let source = funding.source;
        const loadAmount = quantizeToDenomination(
            funding.amount,
            denomination,
            "floor",
        );
        if (loadAmount <= 0) {
            throw new Error("INSUFFICIENT_FUNDS");
        }

        /*
         * Antes de crear el comando SAS validamos
         * completamente la promoción ligada a la
         * sesión. Esto evita enviar crédito a la
         * máquina si la asociación promocional ya
         * no es válida.
         */
        if (
            [FUND_SOURCES.PROMOTION, FUND_SOURCES.PROMOTION_LOCKED].includes(
                source,
            ) ||
            (combineWallets &&
                (transferablePromotion > 0 || transferableLocked > 0))
        ) {
            validateSessionPromotion({
                session,
                clientId: client.id,
            });
        }
        const fundAmounts = combineWallets
            ? {
                  balance_amount: transferableBalance,
                  promotion_amount: transferablePromotion,
                  promotion_locked_amount: transferableLocked,
                  courtesy_amount: transferableCourtesy,
                  promotion_withdrawable_amount:
                      transferablePromotionWithdrawable,
              }
            : buildFundAmounts({
                  source,
                  amount: loadAmount,
              });
        if (combineWallets) {
            const origins = Object.entries(fundAmounts).filter(
                ([, value]) => value > 0,
            );
            if (origins.length === 1)
                source = origins[0][0].replace(/_amount$/, "");
        }
        console.log("[MACHINE FUNDING]", {
            sessionId: session.id,
            clientId: client.id,
            clientPromotionId: session.client_promotion_id ?? null,
            requestedAmount,
            actualLoadAmount: loadAmount,
            source,
            totalPlayableAvailable,
            totalTransferableAvailable,
            transferable: {
                balance: transferableBalance,
                promotion: transferablePromotion,
                courtesy: transferableCourtesy,
                promotionWithdrawable: transferablePromotionWithdrawable,
            },
            available: {
                promotion: availablePromotion,
                courtesy: availableCourtesy,
                balance: availableBalance,
                promotionWithdrawable: availablePromotionWithdrawable,
            },
            reserved,
            distribution: fundAmounts,
        });

        /* =========================================
       CREATE FUND LOAD
    ========================================= */

        const fundLoadResult = machineFundLoadsRepository.create({
            machine_session_id: session.id,
            machine_id: machine.id,
            gateway_id: gateway.id,
            client_id: client.id,
            requested_amount: loadAmount,
            balance_amount: fundAmounts.balance_amount,
            promotion_amount: fundAmounts.promotion_amount,
            promotion_locked_amount: fundAmounts.promotion_locked_amount,
            promotion_withdrawable_amount:
                fundAmounts.promotion_withdrawable_amount,
            courtesy_amount: fundAmounts.courtesy_amount,
        });
        if (!fundLoadResult?.lastInsertRowid) {
            throw new Error("FUND_LOAD_CREATE_FAILED");
        }
        const fundLoadId = Number(fundLoadResult.lastInsertRowid);
        if (fundAmounts.promotion_locked_amount > 0) {
            reserveLockedLoad({
                session,
                loadId: fundLoadId,
                amount: fundAmounts.promotion_locked_amount,
            });
        }

        /* =========================================
       COMMAND PAYLOAD
    ========================================= */

        const loadedCents = db.prepare(`SELECT COALESCE(SUM(CAST(ROUND(requested_amount * 100) AS INTEGER)), 0) AS total
            FROM machine_fund_loads WHERE machine_session_id = ? AND status = 'completed'`).get(session.id).total;
        const baseline = db.prepare("SELECT accounting_json FROM session_operating_context WHERE session_id = ? AND session_created_at = ?")
            .get(session.id, session.created_at);
        const opening = db.prepare("SELECT detail_json FROM machine_session_events WHERE session_id=? AND event_type='opening_credit_verified' ORDER BY id LIMIT 1").get(session.id);
        const expectedAsset = JSON.parse(opening?.detail_json || "null")?.accounting?.assetNumber;
        const commandPayload = {
            creditGuard: { loadedCents, expectedAsset, openingMeters: openingMeters(session), unit: JSON.parse(baseline?.accounting_json || "null")?.value ?? null },
            fundLoadId,
            machineSessionId: session.id,
            machineId: machine.id,
            clientId: client.id,
            clientPromotionId:
                fundAmounts.promotion_amount > 0 ||
                fundAmounts.promotion_locked_amount > 0
                    ? session.client_promotion_id
                    : null,
            source,
            fundingBreakdown: fundAmounts,
            requestedAmount: loadAmount,
            originalRequestedAmount: combineWallets
                ? loadAmount
                : requestedAmount,
            denomination,
        };

        /* =========================================
       CREATE GATEWAY COMMAND
    ========================================= */

        const commandResult = gatewayCommandsRepository.createCommand({
            gateway_id: gateway.id,
            command: "SAS_CREDIT_TRANSFER",
            payload: commandPayload,
            status: "pending",
        });
        if (!commandResult?.lastInsertRowid) {
            throw new Error("GATEWAY_COMMAND_CREATE_FAILED");
        }
        const gatewayCommandId = Number(commandResult.lastInsertRowid);

        /* =========================================
       LINK FUND LOAD -> COMMAND
    ========================================= */

        const linkResult = machineFundLoadsRepository.assignGatewayCommand({
            id: fundLoadId,
            gateway_command_id: gatewayCommandId,
        });
        if (linkResult.changes !== 1) {
            throw new Error("FUND_LOAD_COMMAND_LINK_FAILED");
        }
        const fundLoad = machineFundLoadsRepository.findById(fundLoadId);
        if (!fundLoad) {
            throw new Error("FUND_LOAD_CREATE_FAILED");
        }

        /* =========================================
       ORIGINAL REQUEST REMAINING
        Esto NO significa que automáticamente
       debamos cargar otra fuente.
        Solo informa cuánto de la petición
       original no se atendió.
    ========================================= */

        const remainingRequestedAmount = Math.max(
            0,
            toMoney(requestedAmount - loadAmount),
        );
        return {
            fundLoad,
            source,
            sessionSourceAfterCompletion: source,
            gateway: {
                id: gateway.id,
                ip: gatewayIp,
            },
            machineCredit: {
                denomination,
                amountMxn: loadAmount,
            },
            command: {
                id: gatewayCommandId,
                command: "SAS_CREDIT_TRANSFER",
                payload: commandPayload,
            },
            requestedAmount,
            loadedAmount: loadAmount,
            remainingRequestedAmount,
            requestFullySatisfied: remainingRequestedAmount === 0,
            canAutomaticallyLoadRemaining: remainingRequestedAmount > 0,
            totalPlayableAvailableBeforeRequest: totalPlayableAvailable,
            availableBeforeRequest: {
                promotion: availablePromotion,
                promotionLocked: availableLocked,
                courtesy: availableCourtesy,
                balance: availableBalance,
                promotionWithdrawable: availablePromotionWithdrawable,
            },
            reservedBeforeRequest: reserved,
            reservedByThisRequest: {
                source,
                amount: loadAmount,
                balance: fundAmounts.balance_amount,
                promotion: fundAmounts.promotion_amount,
                promotionLocked: fundAmounts.promotion_locked_amount,
                promotionWithdrawable:
                    fundAmounts.promotion_withdrawable_amount,
                courtesy: fundAmounts.courtesy_amount,
            },
            availableAfterRequest: {
                promotion: toMoney(
                    availablePromotion - fundAmounts.promotion_amount,
                ),
                promotionLocked: toMoney(
                    availableLocked - fundAmounts.promotion_locked_amount,
                ),
                courtesy: toMoney(
                    availableCourtesy - fundAmounts.courtesy_amount,
                ),
                balance: toMoney(availableBalance - fundAmounts.balance_amount),
                promotionWithdrawable: toMoney(
                    availablePromotionWithdrawable -
                        fundAmounts.promotion_withdrawable_amount,
                ),
            },
        };
    });

    /* =====================================================
     COMMIT SQLITE
  ===================================================== */

    const result = transaction.immediate();

    /* =====================================================
     TRIGGER RASPBERRY
  ===================================================== */

    const gatewayTrigger = await triggerGatewayCommands(
        machineSessionsRepository.findById(machineSessionId).machine_id,
    );
    return {
        ...result,
        gatewayTrigger,
    };
};

/* =========================================================
   EXPORT
========================================================= */

export default {
    requestLoadFunds,
};
