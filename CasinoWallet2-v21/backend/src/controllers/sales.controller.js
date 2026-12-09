import { reverseRaffleSale } from "../loyalty/campaignRaffle.service.js";
import { businessWeekday } from "../utils/businessDate.js";
import { autoAssignPromotions } from "../promotions/promotionAssignment.service.js";
import {
    createReceipt,
    saleRequestIdentity,
    replaySale,
    persistSaleRequest,
} from "../services/digitalReceipts.service.js";
import { assertClientCardEnabled } from "../security/cardSecurity.js";
import {
    acquireClientOperationLock,
    getSecurityPolicy,
} from "../security/securityCoordination.service.js";
import { moneyToCents } from "../security/aftEvidence.js";
import db from "../database/db.js";
import reportDatabase from "../audit/auditReportContext.js";
import { getCurrentDateTime } from "../utils/dateTime.js";
import walletTransactionsRepository from "../gateway/walletTransactions.repository.js";
import { dispatchPendingRuleEvents } from "../rules/ruleEvents.service.js";
import { calculateSaleDeposit } from "../services/saleDeposit.service.js";
import {
    calculateFullDepositBreakdown,
    depositPreviewFingerprint,
} from "../fiscal/fiscalCalculation.engine.js";
import {
    getActiveCommercialDepositPolicyForDate,
    getActiveFiscalProfileForDate,
    previewAuthorizedDeposit,
} from "../fiscal/fiscalConfig.service.js";
import {
    formatPaymentMethodSummary,
    reverseSaleFiscalAssessments,
    saveSaleFiscalAssessment,
} from "../fiscal/fiscalLedger.service.js";
import { getBalanceWageringProgress, saveBalanceWageringDeposit } from "../services/balanceWagering.service.js";
import { assertOperationReady, sendOperationConfigurationError } from "../services/operationReadiness.service.js";
import { assessWithdrawal, formatWithdrawal, saveWithdrawal, withdrawalFingerprint } from "../services/withdrawalAccounting.service.js";
import { dispatchLoyaltyEvents, reverseDepositPoints } from "../loyalty/loyalty.service.js";
import {
    cardReplacementErrors,
    replaceClientCard,
    replacementUid,
} from "../services/cardReplacement.service.js";
import { hasRole, ROLES } from "../config/roles.js";
import { roleHasAnyPermission } from "../security/rolePermissions.service.js";
import {
    getSaleDeposit,
    getDepositPlayOnlyBalance,
    saveSaleDeposit,
} from "../repositories/saleDeposit.repository.js";

/* =========================================================
   HELPERS
========================================================= */

const toAmount = (value) => {
    if (value == null || value === "") {
        return 0;
    }
    try {
        const cents = moneyToCents(value);
        const amount = cents / 100;
        return amountCents(amount) === cents && moneyToCents(amount) === cents ? amount : null;
    } catch {
        return null;
    }
};
const amountCents = (amount) => {
    const cents = Math.round(Number(amount) * 100);
    if (!Number.isSafeInteger(cents)) {
        throw new Error("SALE_AMOUNT_OUT_OF_RANGE");
    }
    return cents;
};
const moneySum = (...amounts) => {
    const totalCents = amounts.reduce((total, amount) => total + BigInt(amountCents(amount)), 0n);
    const cents = Number(totalCents);
    const amount = cents / 100;
    if (!Number.isSafeInteger(cents) || amountCents(amount) !== cents) {
        throw new Error("SALE_AMOUNT_OUT_OF_RANGE");
    }
    return amount;
};
const moneyEquals = (first, second) => {
    return amountCents(first) === amountCents(second);
};
const isReplacementOnly = (receipt) => {
    const amounts = receipt?.amounts;
    return amounts?.reposicion_tarjeta > 0 &&
        Object.entries(amounts).every(([key, amount]) => {
            return key === "reposicion_tarjeta" || Number(amount) === 0;
        });
};
const getClientWallets = (clientId) => {
    const client = db
        .prepare(
            `
        SELECT
            id,
            nombre,
            primer_apellido,
            segundo_apellido,
            card_uid,
            registro,
            nacimiento,
            genero,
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
    return client && { ...client, deposit_play_only_balance: getDepositPlayOnlyBalance(client.id),
        balance_wagering: getBalanceWageringProgress(client.id) };
};

const hasUnresolvedMachineFunds = clientId => Boolean(db.prepare(`SELECT 1 FROM financial_recoveries
    WHERE client_id=? AND status<>'completed' UNION ALL SELECT 1 FROM machine_fund_loads
    WHERE client_id=? AND status IN ('pending','processing') LIMIT 1`).get(clientId,clientId));

// Una salida fiscal ya liquidada no puede reabrir el ciclo si desde entonces
// el cliente recibió otro abono, jugó o movió su cartera. El corte por folio
// del evento de cierre evita depender de la hora de una edición posterior.
function hasLaterFiscalActivity(sale) {
    const laterSale = db.prepare(`SELECT 1 FROM sales WHERE client_id=? AND id>? AND status='active'
        AND efectivo+tarjeta+dolares+pago+jackpot+cortesia+fondo>0 LIMIT 1`).get(sale.client_id,sale.id);
    const laterSession = db.prepare(`SELECT 1 FROM machine_sessions m WHERE m.client_id=? AND
        (m.status='active' OR EXISTS(SELECT 1 FROM rule_event_outbox e
            WHERE e.event_key='machine_session_completed:'||m.id||':'||m.created_at
            AND CAST(json_extract(e.context_json,'$.sales_cutoff_id') AS INTEGER)>=?)) LIMIT 1`).get(sale.client_id,sale.id);
    const ledgerEnd = db.prepare("SELECT MAX(id) FROM wallet_transactions WHERE client_id=? AND reference=? AND status='completed'")
        .pluck().get(sale.client_id,`SALE:${sale.id}`);
    const laterMovement = ledgerEnd && db.prepare("SELECT 1 FROM wallet_transactions WHERE client_id=? AND id>? AND status='completed' LIMIT 1")
        .get(sale.client_id,ledgerEnd);
    return Boolean(laterSale || laterSession || laterMovement);
}

/* Vista previa autorizada del depósito: consulta política comercial y perfil fiscal
   vigentes sin crear ventas ni movimientos. La venta vuelve a calcular y valida la huella. */
export const previewDeposit = (req, res) => {
    const keys = ["efectivo", "tarjeta", "dolares"];
    const amounts = Object.fromEntries(keys.map((key) => [key, toAmount(req.body?.[key])]));
    if (Object.values(amounts).some((amount) => amount === null || amount < 0)) {
        return res.status(400).json({ ok: false, message: "Los montos del depósito deben ser válidos y no negativos" });
    }
    try {
        const operation = db.prepare(`
            SELECT d.business_date
            FROM cashier_sessions c JOIN business_days d ON d.id = c.business_day_id
            WHERE c.user_id = ? AND c.status = 'open' AND d.status = 'open'
            ORDER BY c.id DESC LIMIT 1
        `).get(req.user.id);
        const requestedDate = typeof req.body?.business_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.business_date)
            ? req.body.business_date
            : null;
        const businessDate = operation?.business_date || requestedDate || null;
        assertOperationReady(businessDate);
        const preview = previewAuthorizedDeposit({
            cash: amounts.efectivo,
            card: amounts.tarjeta,
            dollars: amounts.dolares,
            businessDate,
        });
        return res.status(200).json({ ok: true, ...preview });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        if (error.message === "SALE_DEPOSIT_OUT_OF_RANGE") {
            return res.status(400).json({ ok: false, message: "El depósito excede el límite admitido" });
        }
        if (error.code === "FISCAL_MULTIPLE_ACTIVE_PROFILES" || error.code === "COMMERCIAL_POLICY_OVERLAP_ACTIVE" || error.message === "DEPOSIT_DEDUCTIONS_EXCEED_GROSS") {
            return res.status(409).json({ ok: false, code: error.code || error.message, message: error.message });
        }
        console.error("Error al calcular vista previa de depósito:", error);
        return res.status(500).json({ ok: false, message: "No se pudo calcular el desglose del depósito" });
    }
};

/* El anticipo no crea ventas ni movimientos. El registro repite la evaluación
   bajo su propia transacción y puede verificar la huella presentada por caja. */
export const previewWithdrawal = (req, res) => {
    const clientId = Number(req.params.clientId);
    if (!Number.isSafeInteger(clientId) || clientId <= 0) return res.status(400).json({ok:false,message:"Cliente inválido"});
    const kind=req.body?.withdrawal_kind ?? "full";
    if (!["full","prize_only"].includes(kind)) return res.status(400).json({ok:false,message:"Tipo de retiro inválido"});
    const keys = ["efectivo","tarjeta","dolares","cortesia","pago","pago_balance","pago_promotion_withdrawable","pago_courtesy","jackpot"];
    const amounts = Object.fromEntries(keys.map(key=>[key,toAmount(req.body?.[key])]));
    if (Object.values(amounts).some(amount=>amount===null || amount<0)) return res.status(400).json({ok:false,message:"Los montos deben ser válidos"});
    const { efectivo,tarjeta,dolares,cortesia,pago,pago_balance,pago_promotion_withdrawable,pago_courtesy,jackpot } = amounts;
    try {
        if (!moneyEquals(pago,moneySum(pago_balance,pago_promotion_withdrawable,pago_courtesy))) return res.status(400).json({ok:false,message:"La distribución del pago no coincide con el pago total"});
        const result = db.transaction(()=>{
            const blocked = code => ({eligible:false,code,withdrawal:null,fingerprint:null,pendingWagering:0,activeSession:false});
            const client=getClientWallets(clientId);
            if (!client) return blocked("CLIENT_NOT_FOUND");
            if (pago+jackpot<=0) return blocked("WITHDRAWAL_AMOUNT_REQUIRED");
            const operation=db.prepare(`SELECT d.business_date FROM cashier_sessions c JOIN business_days d ON d.id=c.business_day_id
                WHERE c.user_id=? AND c.status='open' AND d.status='open' ORDER BY c.id DESC LIMIT 1`).get(req.user.id);
            if (!operation) return blocked("CASHIER_SESSION_CLOSED");
            assertOperationReady(operation.business_date);
            try { assertClientCardEnabled(clientId,client.card_uid); }
            catch(error) { return blocked(error.message); }
            if (hasUnresolvedMachineFunds(clientId)) return blocked("CLIENT_HAS_UNRESOLVED_MACHINE_FUNDS");
            const activeCommercialPolicy = getActiveCommercialDepositPolicyForDate(operation.business_date);
            const activeFiscalProfile = getActiveFiscalProfileForDate(operation.business_date);
            const deposit = calculateFullDepositBreakdown({
                cash: efectivo,
                card: tarjeta,
                dollars: dolares,
                commercialPolicy: activeCommercialPolicy,
                fiscalProfile: activeFiscalProfile,
            });
            const redeemableDepositCents=deposit.creditedCents-(deposit.playOnlyCents||0);
            const balanceBefore=Number(client.balance||0);
            const promotionWithdrawableBefore=Number(client.promotion_withdrawable_balance||0);
            const courtesyBefore=Number(client.courtesy_balance||0);
            const balanceAfter=moneySum(balanceBefore,redeemableDepositCents/100,-pago_balance,-jackpot);
            const promotionWithdrawableAfter=moneySum(promotionWithdrawableBefore,-pago_promotion_withdrawable);
            const courtesyAfter=moneySum(courtesyBefore,cortesia,-pago_courtesy);
            if (balanceAfter<0) return blocked("INSUFFICIENT_BALANCE");
            if (promotionWithdrawableAfter<0) return blocked("INSUFFICIENT_PROMOTION_WITHDRAWABLE");
            if (courtesyAfter<0) return blocked("INSUFFICIENT_COURTESY");
            const assessment=assessWithdrawal({clientId,grossAmount:moneySum(pago,jackpot),balancePayment:moneySum(pago_balance,jackpot),deposit,redeemableDepositCents,
                businessDate:operation.business_date,balanceBefore,balanceAfter,promotionWithdrawableAfter,courtesyAfter,kind,fiscalProfile:activeFiscalProfile});
            return {eligible:!assessment.code,code:assessment.code,withdrawal:formatWithdrawal(assessment.withdrawal),
                fingerprint:assessment.code ? null : withdrawalFingerprint(assessment.withdrawal,clientId),pendingWagering:assessment.pendingWagering,activeSession:assessment.activeSession};
        })();
        return res.status(result.code==="CLIENT_NOT_FOUND" ? 404 : 200).json({ok:true,...result});
    } catch(error) {
        if (sendOperationConfigurationError(error, res)) return;
        if (error.message==="SALE_DEPOSIT_OUT_OF_RANGE") return res.status(400).json({ok:false,message:"El depósito excede el límite admitido"});
        if (error.message==="SALE_AMOUNT_OUT_OF_RANGE") return res.status(400).json({ok:false,message:"El importe total excede el límite admitido"});
        console.error("Error al calcular retiro:",error);
        return res.status(500).json({ok:false,message:"No se pudo calcular el retiro"});
    }
};

/* =========================================================
   CREAR VENTA
========================================================= */

export const createSale = (req, res) => {
    try {
        const requestIdentity = saleRequestIdentity(req);
        const prior = replaySale(requestIdentity);
        if (prior) {
            // También este retorno temprano recupera el evento persistente.
            // El comprobante y el depósito originales nunca vuelven a crearse.
            const rules = isReplacementOnly(prior.receipt) ? null :
                dispatchPendingRuleEvents({ clientId: Number(req.body.client_id) });
            return res.status(200).json({
                ok: true,
                message: "Venta ya registrada",
                id: prior.saleId,
                ...prior,
                client: getClientWallets(Number(req.body.client_id)),
                rules,
                idempotentReplay: true,
            });
        }
        const guardedClientId = Number(req.body?.client_id);
        if (Number(req.body?.user_id) !== req.user?.id) {
            return res.status(403).json({
                ok: false,
                message: "SALE_USER_MUST_MATCH_SESSION",
            });
        }
        if (
            (Number(req.body?.pago) > 0 || Number(req.body?.jackpot) > 0) && hasUnresolvedMachineFunds(guardedClientId)
        ) {
            return res.status(409).json({
                ok: false,
                message: "CLIENT_HAS_UNRESOLVED_MACHINE_FUNDS",
            });
        }
        const {
            business_day_id,
            cashier_session_id,
            user_id,
            client_id,
            nombre,
            primer_apellido,
            segundo_apellido,
            card_uid,
            business_date,
            client_register_date,
            client_birth_date,
            client_gender,
            usuario,
            fecha_real,
            hora_real,
            fondo,
            efectivo,
            tarjeta,
            dolares,
            reposicion_tarjeta,
            replacement_card_uid,
            promocion,
            cortesia,
            pago,
            pago_balance,
            pago_promotion_withdrawable,
            pago_courtesy,
            jackpot,
        } = req.body ?? {};

        /* =================================================
    NORMALIZAR MONTOS
    ================================================= */

        const fondoNumber = toAmount(fondo);
        const efectivoNumber = toAmount(efectivo);
        const tarjetaNumber = toAmount(tarjeta);
        const dolaresNumber = toAmount(dolares);
        const replacementAmount = toAmount(reposicion_tarjeta);
        const promocionNumber = toAmount(promocion);
        const cortesiaNumber = toAmount(cortesia);
        const pagoNumber = toAmount(pago);
        const pagoBalanceNumber = toAmount(pago_balance);
        const pagoPromotionWithdrawableNumber = toAmount(
            pago_promotion_withdrawable,
        );
        const pagoCourtesyNumber = toAmount(pago_courtesy);
        const jackpotNumber = toAmount(jackpot);
        const withdrawalKind=req.body?.withdrawal_kind ?? "full";
        if (!["full","prize_only"].includes(withdrawalKind)) return res.status(400).json({ok:false,message:"Tipo de retiro inválido"});

        if (fondoNumber > 0) {
            return res.status(400).json({ ok: false, saleCommitted: false, message: "El fondo de caja se registra por separado, sin cliente, en Registrar fondo." });
        }

        /* =================================================
    CAMPOS REQUERIDOS
    ================================================= */

        if (
            business_day_id == null ||
            cashier_session_id == null ||
            user_id == null ||
            client_id == null ||
            !nombre ||
            !card_uid ||
            !business_date ||
            !client_register_date ||
            !client_birth_date ||
            !client_gender ||
            !usuario ||
            !fecha_real ||
            !hora_real
        ) {
            return res.status(400).json({
                ok: false,
                message: "Todos los campos son requeridos",
            });
        }

        /* =================================================
    VALIDAR MONTOS
    ================================================= */

        const amounts = [
            fondoNumber,
            efectivoNumber,
            tarjetaNumber,
            dolaresNumber,
            replacementAmount,
            promocionNumber,
            cortesiaNumber,
            pagoNumber,
            pagoBalanceNumber,
            pagoPromotionWithdrawableNumber,
            pagoCourtesyNumber,
            jackpotNumber,
        ];
        if (
            amounts.some((amount) => {
                return amount === null;
            })
        ) {
            return res.status(400).json({
                ok: false,
                message: "Los montos deben ser números válidos",
            });
        }
        if (
            amounts.some((amount) => {
                return amount < 0;
            })
        ) {
            return res.status(400).json({
                ok: false,
                message: "Los montos no pueden ser negativos",
            });
        }

        if (
            (replacementAmount > 0) !== Boolean(replacement_card_uid) ||
            (req.route?.path === "/card-replacement" && replacementAmount === 0)
        ) {
            return res.status(400).json({
                ok: false,
                saleCommitted: false,
                message: "Indica el importe de reposición y escanea la tarjeta nueva.",
            });
        }
        let newCardUid;
        if (replacementAmount > 0) {
            if (!roleHasAnyPermission(req.user.role, ["cards_security"])) {
                return res.status(403).json({
                    ok: false,
                    saleCommitted: false,
                    message: "La reposición requiere permiso de control de tarjetas.",
                });
            }
            const authorizationTime = req.browserSession?.reauthenticatedAt;
            if (!authorizationTime || Date.now() - authorizationTime >= 300000) {
                return res.status(403).json({
                    ok: false,
                    code: "REAUTH_REQUIRED",
                    saleCommitted: false,
                    message: "Confirma tu contraseña antes de reemplazar la tarjeta.",
                });
            }
            newCardUid = replacementUid(replacement_card_uid);
        }

        /* =================================================
    VALIDAR DISTRIBUCIÓN DEL PAGO
    pago debe ser exactamente:
    pago_balance
    +
    pago_promotion_withdrawable
    +
    pago_courtesy
    ================================================= */

        const paymentDistribution = moneySum(
            pagoBalanceNumber,
            pagoPromotionWithdrawableNumber,
            pagoCourtesyNumber,
        );
        if (!moneyEquals(pagoNumber, paymentDistribution)) {
            return res.status(400).json({
                ok: false,
                message:
                    "La distribución del pago no coincide con el pago total",
                pago: pagoNumber,
                paymentDistribution: {
                    balance: pagoBalanceNumber,
                    promotion_withdrawable: pagoPromotionWithdrawableNumber,
                    courtesy: pagoCourtesyNumber,
                    total: paymentDistribution,
                },
            });
        }

        // Validar rango del depósito antes de abrir la transacción.
        // El cálculo comercial y fiscal definitivo se recalcula y valida dentro de la transacción.
        calculateSaleDeposit({
            cash: efectivoNumber,
            card: tarjetaNumber,
            dollars: dolaresNumber,
        });

        /* =================================================
    TRANSACCIÓN SQLITE
    ================================================= */

        const createSaleTransaction = db.transaction(() => {
            const raced = replaySale(requestIdentity);
            if (raced) {
                return {
                    ...raced,
                    idempotentReplay: true,
                };
            }
            const owner = db
                .prepare(
                    `
        SELECT
            user_id,
            business_day_id
        FROM
            cashier_sessions
        WHERE
            id = ?
        `,
                )
                .get(cashier_session_id);
            if (
                !owner ||
                owner.user_id !== req.user.id ||
                owner.business_day_id !== Number(business_day_id)
            ) {
                throw new Error("CASHIER_SESSION_IDENTITY_CONFLICT");
            }
            const operation = db
                .prepare(
                    `
        SELECT
            business_date
        FROM
            business_days
        WHERE
            id = ?
        `,
                )
                .get(business_day_id);
            if (!operation || operation.business_date !== business_date) {
                throw new Error("BUSINESS_DATE_CONFLICT");
            }
            assertOperationReady(operation.business_date);
            const activeCommercialPolicy = getActiveCommercialDepositPolicyForDate(operation.business_date);
            const activeFiscalProfile = getActiveFiscalProfileForDate(operation.business_date);
            const deposit = calculateFullDepositBreakdown({
                cash: efectivoNumber,
                card: tarjetaNumber,
                dollars: dolaresNumber,
                commercialPolicy: activeCommercialPolicy,
                fiscalProfile: activeFiscalProfile,
            });
            if (
                req.body.deposit_expected != null
                && req.body.deposit_expected !== depositPreviewFingerprint(deposit, operation.business_date)
            ) {
                throw new Error("DEPOSIT_PREVIEW_CHANGED");
            }
            if (
                req.body.commercial_policy_version != null
                && Number(req.body.commercial_policy_version) !== Number(deposit.commercialPolicyVersion ?? 0)
            ) {
                throw new Error("DEPOSIT_PREVIEW_CHANGED");
            }
            if (
                req.body.fiscal_profile_version != null
                && Number(req.body.fiscal_profile_version) !== Number(activeFiscalProfile?.version ?? 0)
            ) {
                throw new Error("DEPOSIT_PREVIEW_CHANGED");
            }
            const redeemableDepositCents = deposit.creditedCents - (deposit.playOnlyCents || 0);
            const withdrawableDeposit = redeemableDepositCents / 100;
            if (
                (pagoNumber > 0 || jackpotNumber > 0) && hasUnresolvedMachineFunds(client_id)
            ) {
                throw new Error("CLIENT_HAS_UNRESOLVED_MACHINE_FUNDS");
            }

            /* =====================================
      DÍA OPERATIVO
      ===================================== */

            const businessDay = db
                .prepare(
                    `
        SELECT
            id,
            status
        FROM
            business_days
        WHERE
            id = ?
        `,
                )
                .get(business_day_id);
            if (!businessDay) {
                throw new Error("BUSINESS_DAY_NOT_FOUND");
            }
            if (businessDay.status !== "open") {
                throw new Error("BUSINESS_DAY_CLOSED");
            }

            /* =====================================
      SESIÓN DE CAJA
      ===================================== */

            const cashierSession = db
                .prepare(
                    `
        SELECT
            id,
            user_id,
            business_day_id,
            status
        FROM
            cashier_sessions
        WHERE
            id = ?
        `,
                )
                .get(cashier_session_id);
            if (!cashierSession) {
                throw new Error("CASHIER_SESSION_NOT_FOUND");
            }
            if (cashierSession.status !== "open") {
                throw new Error("CASHIER_SESSION_CLOSED");
            }
            if (Number(cashierSession.user_id) !== Number(user_id)) {
                throw new Error("INVALID_CASHIER_SESSION");
            }
            if (
                Number(cashierSession.business_day_id) !==
                Number(business_day_id)
            ) {
                throw new Error("INVALID_BUSINESS_DAY_SESSION");
            }

            /* =====================================
      CLIENTE
      ===================================== */

            // Pagos y abonos autorizados por la sesión del cajero, sin PIN del jugador.
            // Las tarjetas revocadas o que no corresponden al cliente siguen bloqueadas (salvo reemplazo de tarjeta).
            // La reposición ya fue validada arriba (monto, autorización y UID).
            // Las ventas normales nunca deben intentar convertir el formulario a UID.
            const isCardReplacement = replacementAmount > 0 && Boolean(newCardUid);
            if (
                pagoNumber > 0 ||
                jackpotNumber > 0 ||
                (!isCardReplacement &&
                    (efectivoNumber > 0 ||
                        tarjetaNumber > 0 ||
                        dolaresNumber > 0 ||
                        cortesiaNumber > 0))
            ) {
                assertClientCardEnabled(client_id, card_uid);
            }
            if (
                !isCardReplacement &&
                (efectivoNumber > 0 ||
                    tarjetaNumber > 0 ||
                    dolaresNumber > 0 ||
                    cortesiaNumber > 0) &&
                getSecurityPolicy().block_cashier_deposits_during_active_session
            ) {
                const playingNow = db
                    .prepare(
                        "SELECT id FROM machine_sessions WHERE client_id = ? AND status = 'active' LIMIT 1",
                    )
                    .get(client_id);
                if (playingNow) {
                    throw new Error("CLIENT_ACTIVE_MACHINE_SESSION");
                }
            }
            const client = getClientWallets(client_id);
            if (!client) {
                throw new Error("CLIENT_NOT_FOUND");
            }
            if (String(client.card_uid) !== String(card_uid)) {
                throw new Error("INVALID_CARD_UID");
            }

            /* =====================================
      CARTERAS ANTES
      ===================================== */

            const balanceBefore = Number(client.balance ?? 0);
            const promotionBefore = Number(client.promotion_balance ?? 0);
            const promotionWithdrawableBefore = Number(
                client.promotion_withdrawable_balance ?? 0,
            );
            const courtesyBefore = Number(client.courtesy_balance ?? 0);

            /* =====================================
      VALIDAR PAGOS CONTRA CARTERAS
      ===================================== */

            /*
             * Jackpot sigue afectando balance real.
             */

            if (
                amountCents(moneySum(pagoBalanceNumber, jackpotNumber)) >
                amountCents(moneySum(balanceBefore, fondoNumber, withdrawableDeposit))
            ) {
                throw new Error("INSUFFICIENT_BALANCE");
            }
            if (amountCents(pagoPromotionWithdrawableNumber) > amountCents(promotionWithdrawableBefore)) {
                throw new Error("INSUFFICIENT_PROMOTION_WITHDRAWABLE");
            }
            if (amountCents(pagoCourtesyNumber) > amountCents(moneySum(courtesyBefore, cortesiaNumber))) {
                throw new Error("INSUFFICIENT_COURTESY");
            }

            /* =====================================
      CAMBIOS POR VENTA
      ===================================== */

            const balanceChange = moneySum(
                fondoNumber,
                withdrawableDeposit,
                -pagoBalanceNumber,
                -jackpotNumber,
            );

            /*
             * sales.promocion se conserva como dato de la venta,
             * pero NO modifica clients.promotion_balance.
             * Las promociones formales se administran fuera de caja.
             */
            const promotionChange = 0;
            const promotionWithdrawableChange =
                -pagoPromotionWithdrawableNumber;
            const courtesyChange = moneySum(cortesiaNumber, -pagoCourtesyNumber);

            /* =====================================
      CARTERAS DESPUÉS
      ===================================== */

            const balanceAfter = moneySum(balanceBefore, balanceChange);
            const promotionAfter = promotionBefore;
            const promotionWithdrawableAfter =
                moneySum(promotionWithdrawableBefore, promotionWithdrawableChange);
            const courtesyAfter = moneySum(courtesyBefore, courtesyChange);
            const assessment = assessWithdrawal({
                clientId: client_id,
                grossAmount: moneySum(pagoNumber, jackpotNumber),
                balancePayment:moneySum(pagoBalanceNumber, jackpotNumber),
                deposit,redeemableDepositCents,businessDate:operation.business_date,
                balanceBefore,balanceAfter,promotionWithdrawableAfter,courtesyAfter,
                otherCredit: fondoNumber > 0,
                kind:withdrawalKind,
                fiscalProfile: activeFiscalProfile,
            });
            if (assessment.code) throw new Error(assessment.code);
            const withdrawal=assessment.withdrawal;
            if (req.body.withdrawal_expected != null && req.body.withdrawal_expected !== withdrawalFingerprint(withdrawal,client_id)) throw new Error("WITHDRAWAL_PREVIEW_CHANGED");
            if (balanceAfter < 0) {
                throw new Error("INSUFFICIENT_BALANCE");
            }
            if (promotionWithdrawableAfter < 0) {
                throw new Error("INSUFFICIENT_PROMOTION_WITHDRAWABLE");
            }
            if (courtesyAfter < 0) {
                throw new Error("INSUFFICIENT_COURTESY");
            }

            /* =====================================
      FECHA / HORA INTERNA
      ===================================== */

            const { date, time, timestamp } = getCurrentDateTime();

            /* =====================================
      CREAR SALE
      ===================================== */

            const saleResult = db
                .prepare(
                    `
        INSERT INTO
            sales (
                business_day_id,
                cashier_session_id,
                user_id,
                client_id,
                nombre,
                primer_apellido,
                segundo_apellido,
                card_uid,
                business_date,
                client_register_date,
                client_birth_date,
                client_gender,
                usuario,
                fecha_real,
                hora_real,
                fondo,
                efectivo,
                tarjeta,
                dolares,
                reposicion_tarjeta,
                promocion,
                cortesia,
                pago,
                pago_balance,
                pago_promotion_withdrawable,
                pago_courtesy,
                jackpot,
                status,
                created_date,
                created_time,
                updated_date,
                updated_time,
                created_at,
                updated_at
            )
        VALUES
            (
                @business_day_id,
                @cashier_session_id,
                @user_id,
                @client_id,
                @nombre,
                @primer_apellido,
                @segundo_apellido,
                @card_uid,
                @business_date,
                @client_register_date,
                @client_birth_date,
                @client_gender,
                @usuario,
                @fecha_real,
                @hora_real,
                @fondo,
                @efectivo,
                @tarjeta,
                @dolares,
                @reposicion_tarjeta,
                @promocion,
                @cortesia,
                @pago,
                @pago_balance,
                @pago_promotion_withdrawable,
                @pago_courtesy,
                @jackpot,
                'active',
                @created_date,
                @created_time,
                @updated_date,
                @updated_time,
                @created_at,
                @updated_at
            )
        `,
                )
                .run({
                    business_day_id,
                    cashier_session_id,
                    user_id,
                    client_id,
                    nombre: client.nombre,
                    primer_apellido: client.primer_apellido ?? "",
                    segundo_apellido: client.segundo_apellido ?? "",
                    card_uid: newCardUid ?? client.card_uid,
                    business_date: operation.business_date,
                    client_register_date: client.registro,
                    client_birth_date: client.nacimiento,
                    client_gender: client.genero,
                    usuario: db
                        .prepare(
                            `
        SELECT
            username
        FROM
            users
        WHERE
            id = ?
        `,
                        )
                        .get(req.user.id).username,
                    fecha_real: date,
                    hora_real: time,
                    fondo: fondoNumber,
                    efectivo: efectivoNumber,
                    tarjeta: tarjetaNumber,
                    dolares: dolaresNumber,
                    reposicion_tarjeta: replacementAmount,
                    promocion: promocionNumber,
                    cortesia: cortesiaNumber,
                    pago: pagoNumber,
                    pago_balance: pagoBalanceNumber,
                    pago_promotion_withdrawable:
                        pagoPromotionWithdrawableNumber,
                    pago_courtesy: pagoCourtesyNumber,
                    jackpot: jackpotNumber,
                    created_date: date,
                    created_time: time,
                    updated_date: date,
                    updated_time: time,
                    created_at: timestamp,
                    updated_at: timestamp,
                });
            const saleId = Number(saleResult.lastInsertRowid);
            const cashierActor = db.prepare("SELECT id, username FROM users WHERE id = ?").get(req.user.id);
            if (newCardUid) {
                replaceClientCard({ clientId: Number(client_id), newUid: newCardUid, actorId: req.user.id, saleId });
            }
            if (deposit.grossCents > 0) {
                saveSaleDeposit(saleId, deposit);
                if (deposit.fiscal) {
                    saveSaleFiscalAssessment({
                        saleId,
                        operationType: "deposit",
                        businessDate: operation.business_date,
                        calculation: deposit.fiscal,
                        actor: cashierActor,
                        paymentMethodSummary: formatPaymentMethodSummary(
                            { efectivo: efectivoNumber, tarjeta: tarjetaNumber, dolares: dolaresNumber },
                            "deposit",
                        ),
                    });
                }
                saveBalanceWageringDeposit(saleId, deposit.grossCents, moneyEquals(balanceBefore, 0) &&
                    !db.prepare("SELECT 1 FROM machine_sessions WHERE client_id = ? AND status = 'active'").get(client_id));
            }
            saveWithdrawal(saleId, withdrawal);
            if (withdrawal?.fiscal) {
                saveSaleFiscalAssessment({
                    saleId,
                    operationType: "withdrawal",
                    businessDate: operation.business_date,
                    calculation: withdrawal.fiscal,
                    actor: cashierActor,
                    paymentMethodSummary: formatPaymentMethodSummary(
                        { pago: pagoNumber, jackpot: jackpotNumber },
                        "withdrawal",
                    ),
                });
            }

            /* =====================================
      ACTUALIZAR CLIENTE
      ===================================== */

            const clientResult = db
                .prepare(
                    `
        UPDATE clients
        SET
            balance = @balance,
            promotion_balance = @promotion_balance,
            promotion_withdrawable_balance = @promotion_withdrawable_balance,
            courtesy_balance = @courtesy_balance,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @client_id
        `,
                )
                .run({
                    client_id,
                    balance: balanceAfter,
                    promotion_balance: promotionAfter,
                    promotion_withdrawable_balance: promotionWithdrawableAfter,
                    courtesy_balance: courtesyAfter,
                    updated_date: date,
                    updated_time: time,
                    updated_at: timestamp,
                });
            if (clientResult.changes !== 1) {
                throw new Error("CLIENT_NOT_FOUND");
            }

            /* =================================================
      LEDGER
      Cada movimiento se registra secuencialmente
      para conservar una fotografía coherente
      antes y después.
      ================================================= */

            let ledgerBalance = balanceBefore;
            let ledgerPromotion = promotionBefore;
            let ledgerPromotionWithdrawable = promotionWithdrawableBefore;
            let ledgerCourtesy = courtesyBefore;

            /* =================================================
      BALANCE
      Puede existir depósito neto o retiro neto.
      ================================================= */

            if (balanceChange !== 0) {
                const nextBalance = moneySum(ledgerBalance, balanceChange);
                walletTransactionsRepository.create({
                    client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type:
                        balanceChange > 0 ? "deposit" : "withdrawal",
                    wallet_type: "balance",
                    amount: Math.abs(balanceChange),
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: nextBalance,
                    promotion_balance_after: ledgerPromotion,
                    promotion_withdrawable_balance_after:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_after: ledgerCourtesy,
                    status: "completed",
                    reference: `SALE:${saleId}`,
                    description: "Movimiento de balance generado por venta",
                });
                ledgerBalance = nextBalance;
            }

            /* =================================================
      PROMOCIÓN
      IMPORTANTE:
      Esto solamente registra promoción directa
      proveniente de la venta.
      Las campañas formales se administran desde
      client_promotions.
      ================================================= */

            if (promotionChange > 0) {
                const nextPromotion = moneySum(ledgerPromotion, promotionChange);
                walletTransactionsRepository.create({
                    client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type: "deposit",
                    wallet_type: "promotion",
                    amount: promotionChange,
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: ledgerBalance,
                    promotion_balance_after: nextPromotion,
                    promotion_withdrawable_balance_after:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_after: ledgerCourtesy,
                    status: "completed",
                    reference: `SALE:${saleId}`,
                    description: "Promoción agregada por venta",
                });
                ledgerPromotion = nextPromotion;
            }

            /* =================================================
      PROMOTION WITHDRAWABLE
      Pago al cliente utilizando ganancias
      promocionales.
      ================================================= */

            if (pagoPromotionWithdrawableNumber > 0) {
                const nextPromotionWithdrawable = moneySum(
                    ledgerPromotionWithdrawable,
                    -pagoPromotionWithdrawableNumber,
                );
                walletTransactionsRepository.create({
                    client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type: "withdrawal",
                    wallet_type: "promotion_withdrawable",
                    amount: pagoPromotionWithdrawableNumber,
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: ledgerBalance,
                    promotion_balance_after: ledgerPromotion,
                    promotion_withdrawable_balance_after:
                        nextPromotionWithdrawable,
                    courtesy_balance_after: ledgerCourtesy,
                    status: "completed",
                    reference: `SALE:${saleId}`,
                    description: "Pago de ganancias promocionales",
                });
                ledgerPromotionWithdrawable = nextPromotionWithdrawable;
            }

            /* =================================================
      COURTESY
      Puede existir depósito y retiro en la misma
      venta.
      Los registramos por separado para que el ledger
      indique cuánto se otorgó y cuánto se pagó.
      ================================================= */

            if (cortesiaNumber > 0) {
                const nextCourtesy = moneySum(ledgerCourtesy, cortesiaNumber);
                walletTransactionsRepository.create({
                    client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type: "deposit",
                    wallet_type: "courtesy",
                    amount: cortesiaNumber,
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: ledgerBalance,
                    promotion_balance_after: ledgerPromotion,
                    promotion_withdrawable_balance_after:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_after: nextCourtesy,
                    status: "completed",
                    reference: `SALE:${saleId}`,
                    description: "Cortesía agregada por venta",
                });
                ledgerCourtesy = nextCourtesy;
            }
            if (pagoCourtesyNumber > 0) {
                const nextCourtesy = moneySum(ledgerCourtesy, -pagoCourtesyNumber);
                walletTransactionsRepository.create({
                    client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type: "withdrawal",
                    wallet_type: "courtesy",
                    amount: pagoCourtesyNumber,
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: ledgerBalance,
                    promotion_balance_after: ledgerPromotion,
                    promotion_withdrawable_balance_after:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_after: nextCourtesy,
                    status: "completed",
                    reference: `SALE:${saleId}`,
                    description: "Pago utilizando saldo de cortesía",
                });
                ledgerCourtesy = nextCourtesy;
            }

            /* =====================================
      VERIFICACIÓN INTERNA DEL LEDGER
      ===================================== */

            if (
                !moneyEquals(ledgerBalance, balanceAfter) ||
                !moneyEquals(ledgerPromotion, promotionAfter) ||
                !moneyEquals(
                    ledgerPromotionWithdrawable,
                    promotionWithdrawableAfter,
                ) ||
                !moneyEquals(ledgerCourtesy, courtesyAfter)
            ) {
                throw new Error("WALLET_LEDGER_MISMATCH");
            }

            /* =====================================
      CLIENTE FINAL
      ===================================== */

            const updatedClient = getClientWallets(client_id);
            const result = {
                saleId,
                balanceChange,
                promotionChange,
                promotionWithdrawableChange,
                courtesyChange,
                client: updatedClient,
                receipt: createReceipt(saleId, { capturePresentation: true }),
            };
            persistSaleRequest(requestIdentity, result);
            return result;
        });
        const releaseCashierLock = acquireClientOperationLock({
            clientId: Number(client_id),
            cardUid: card_uid,
            source: `cashier:${req.user?.id || user_id || "caja"}`,
            kind: "cashier",
        });
        let result;
        try {
            result = createSaleTransaction.immediate();
        } finally {
            releaseCashierLock();
        }
        try { dispatchLoyaltyEvents(); } catch (error) { console.warn("[PUNTOS]",error.message); }
        /* El disparador guardó el depósito dentro del commit financiero.
    Se despacha incluso al consultar un reintento idempotente: un error
    de reglas jamás vuelve a registrar la venta ni pierde el evento. */
        const replacementOnly = isReplacementOnly(result.receipt);
        const rulesResult = replacementOnly ? null :
            dispatchPendingRuleEvents({ clientId: Number(client_id) });
        if (result.idempotentReplay) {
            return res.status(200).json({
                ok: true,
                message: "Venta ya registrada",
                id: result.saleId,
                ...result,
                client: getClientWallets(Number(client_id)),
                rules: rulesResult,
            });
        }
        let automaticPromotions = null;
        if (!replacementOnly) {
            try {
                automaticPromotions = autoAssignPromotions(Number(client_id));
            } catch (promotionError) {
                console.error(
                    "Error evaluando promociones automáticas después de la venta:",
                    promotionError.message,
                );
            }
        }
        return res.status(201).json({
            ok: true,
            message: "Venta registrada exitosamente",
            id: result.saleId,
            receipt: { ...result.receipt, cardUid: result.client.card_uid },
            walletChanges: {
                balance: result.balanceChange,
                promotion: result.promotionChange,
                promotion_withdrawable: result.promotionWithdrawableChange,
                courtesy: result.courtesyChange,
            },
            client: getClientWallets(Number(client_id)),
            rules: rulesResult,
            automaticPromotions,
        });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        const replacementError = cardReplacementErrors[error.message];
        if (replacementError) {
            return res.status(replacementError[0]).json({
                ok: false,
                code: error.message,
                saleCommitted: false,
                message: replacementError[1],
            });
        }
        console.error("Error creando venta:", error);
        const errorMap = {
            BALANCE_WAGERING_PENDING: [409, "El saldo de Balance tiene apuestas pendientes de conciliar para cumplir el wagering configurado"],
            WITHDRAWAL_MUST_BE_TOTAL: [409, "El retiro debe liquidar los saldos retirables y las sesiones abiertas del cliente"],
            WITHDRAWAL_PRIZE_EXCEEDS_AVAILABLE: [409, "El importe supera el premio disponible para retirar conservando el capital del cliente"],
            WITHDRAWAL_PRIZE_ONLY_DISABLED_BY_FISCAL_PROFILE: [409, "El perfil fiscal vigente exige retiro total para esta plaza"],
            WITHDRAWAL_FISCAL_HISTORY_PENDING: [409, "El historial de abonos requiere conciliación fiscal antes de registrar el retiro"],
            WITHDRAWAL_PREVIEW_CHANGED: [409, "Los importes o el historial del retiro cambiaron. Revisa el cálculo y vuelve a confirmar."],
            DEPOSIT_PREVIEW_CHANGED: [409, "La política comercial o fiscal de acreditación cambió. Revisa el desglose actualizado y vuelve a confirmar."],
            DEPOSIT_DEDUCTIONS_EXCEED_GROSS: [409, "La suma de reserva comercial y retenciones fiscales excede el importe bruto recibido"],
            FISCAL_MULTIPLE_ACTIVE_PROFILES: [409, "Existen múltiples perfiles fiscales activos para esta fecha operativa; requiere conciliación antes de registrar"],
            FISCAL_WITHHOLDING_EXCEEDS_BASE: [409, "Las retenciones fiscales configuradas exceden la base gravable"],
            SALE_DEPOSIT_OUT_OF_RANGE: [
                400,
                "El importe total del depósito excede el límite admitido",
            ],
            SALE_AMOUNT_OUT_OF_RANGE: [400, "El importe total excede el límite admitido"],
            SALE_REQUEST_KEY_REQUIRED: [
                400,
                "Falta el identificador único de la venta",
            ],
            SALE_REQUEST_CONTENT_CONFLICT: [
                409,
                "Esta solicitud ya se utilizó con otros importes. Consulta el comprobante antes de crear otra venta",
            ],
            CARD_REVOKED: [409, "La tarjeta del cliente está bloqueada"],
            CARD_STATE_CHANGED: [
                409,
                "El estado de la tarjeta requiere revisión",
            ],
            CLIENT_CARD_INVALID: [
                409,
                "El cliente no tiene una tarjeta válida",
            ],
            CARD_UID_DUPLICATED_REQUIRES_REVIEW: [
                409,
                "La tarjeta está duplicada y requiere revisión",
            ],
            CLIENT_HAS_UNRESOLVED_MACHINE_FUNDS: [
                409,
                "El cliente tiene fondos de máquina pendientes de conciliación",
            ],
            CLIENT_ACTIVE_MACHINE_SESSION: [
                409,
                "El cliente tiene una sesión de máquina activa; requiere cierre conciliado antes de esta operación en caja",
            ],
            CLIENT_CASHIER_OPERATION_IN_PROGRESS: [
                409,
                "Ya hay una operación monetaria en caja en curso para este cliente",
            ],
            RFID_SIMULTANEOUS_PRESENTATION: [
                409,
                "Se detectó presentación simultánea de tarjeta RFID en otro punto; operación bloqueada y registrada",
            ],
            BUSINESS_DAY_NOT_FOUND: [404, "El día operativo no existe"],
            BUSINESS_DAY_CLOSED: [409, "El día operativo está cerrado"],
            CASHIER_SESSION_NOT_FOUND: [404, "La sesión de caja no existe"],
            CASHIER_SESSION_CLOSED: [409, "La sesión de caja está cerrada"],
            INVALID_CASHIER_SESSION: [
                403,
                "La sesión de caja no pertenece al usuario",
            ],
            INVALID_BUSINESS_DAY_SESSION: [
                409,
                "La sesión de caja no pertenece al día operativo",
            ],
            CLIENT_NOT_FOUND: [404, "Cliente no encontrado"],
            INVALID_CARD_UID: [400, "La tarjeta no pertenece al cliente"],
            INSUFFICIENT_BALANCE: [
                409,
                "El cliente no tiene balance suficiente",
            ],
            INSUFFICIENT_PROMOTION_WITHDRAWABLE: [
                409,
                "El cliente no tiene ganancias promocionales suficientes",
            ],
            INSUFFICIENT_COURTESY: [
                409,
                "El cliente no tiene saldo de cortesía suficiente",
            ],
            WALLET_LEDGER_MISMATCH: [
                500,
                "El movimiento de carteras no coincide con el libro mayor",
            ],
        };
        const mapped = errorMap[error.code || error.message];
        if (mapped) {
            const errorCode = error.code || error.message;
            return res.status(mapped[0]).json({
                ok: false,
                ...([
                    "BALANCE_WAGERING_PENDING",
                    "WITHDRAWAL_MUST_BE_TOTAL",
                    "WITHDRAWAL_FISCAL_HISTORY_PENDING",
                    "WITHDRAWAL_PREVIEW_CHANGED",
                    "WITHDRAWAL_PRIZE_EXCEEDS_AVAILABLE",
                    "WITHDRAWAL_PRIZE_ONLY_DISABLED_BY_FISCAL_PROFILE",
                    "DEPOSIT_PREVIEW_CHANGED",
                    "DEPOSIT_DEDUCTIONS_EXCEED_GROSS",
                    "FISCAL_MULTIPLE_ACTIVE_PROFILES",
                    "FISCAL_WITHHOLDING_EXCEEDS_BASE",
                ].includes(errorCode)
                    ? { code: errorCode, saleCommitted: false } : {}),
                message: mapped[1],
            });
        }
        return res.status(500).json({
            ok: false,
            message: error.message ?? "No se pudo registrar la venta",
        });
    }
};

/* =========================================================
   CANCELAR VENTA
========================================================= */

export const cancelSaleById = (req, res) => {
    try {
        const { id } = req.params;
        const { cancelled_date, cancelled_time, cancellation_reason } =
            req.body ?? {};
        const cancelledByUserId = req.user?.id;

        /* =================================================
    VALIDACIONES
    ================================================= */

        const saleId = Number(id);
        if (!Number.isInteger(saleId) || saleId <= 0) {
            return res.status(400).json({
                ok: false,
                message: "El id de la transacción es inválido",
            });
        }
        if (!cancelledByUserId) {
            return res.status(401).json({
                ok: false,
                message: "Usuario no autenticado",
            });
        }
        if (
            !cancelled_date ||
            !cancelled_time ||
            !cancellation_reason?.trim()
        ) {
            return res.status(400).json({
                ok: false,
                message:
                    "La fecha, hora y motivo de cancelación son requeridos",
            });
        }
        const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
        const timeRegex = /^\d{2}:\d{2}:\d{2}$/;
        if (!dateRegex.test(cancelled_date)) {
            return res.status(400).json({
                ok: false,
                message:
                    "La fecha de cancelación debe usar el formato YYYY-MM-DD",
            });
        }
        if (!timeRegex.test(cancelled_time)) {
            return res.status(400).json({
                ok: false,
                message: "La hora de cancelación debe usar el formato HH:mm:ss",
            });
        }

        /* =================================================
    TRANSACCIÓN SQLITE
    ================================================= */

        const cancelSaleTransaction = db.transaction(() => {
            /* =====================================
      SALE
      ===================================== */

            const sale = db
                .prepare(
                    `
        SELECT
            *
        FROM
            sales
        WHERE
            id = ?
        `,
                )
                .get(saleId);
            if (!sale) {
                throw new Error("SALE_NOT_FOUND");
            }
            if (sale.status === "cancelled") {
                throw new Error("SALE_ALREADY_CANCELLED");
            }
            const actor = db.prepare("SELECT id, role FROM users WHERE id=?").get(cancelledByUserId);
            if (!actor || !roleHasAnyPermission(actor.role, ["cashier_sales", "cashier_transactions"]) ||
                (actor.role !== ROLES.ADMIN && Number(sale.user_id) !== actor.id)) {
                throw new Error("SALE_CANCELLATION_FORBIDDEN");
            }
            const openShift = db.prepare(`SELECT 1 FROM cashier_sessions c JOIN business_days d ON d.id=c.business_day_id
                WHERE c.id=? AND c.business_day_id=? AND c.status='open' AND d.status='open'`).get(sale.cashier_session_id, sale.business_day_id);
            if (!openShift) throw new Error("SALE_CANCELLATION_CLOSED_SHIFT");
            const affectsClientWallets =
                Number(sale.efectivo || 0) +
                Number(sale.tarjeta || 0) +
                Number(sale.dolares || 0) +
                Number(sale.cortesia || 0) +
                Number(sale.pago || 0) +
                Number(sale.jackpot || 0) >
                0;
            if (affectsClientWallets && sale.client_id) {
                const activeSession = db
                    .prepare("SELECT id FROM machine_sessions WHERE client_id = ? AND status = 'active' LIMIT 1")
                    .get(sale.client_id);
                const pendingLoad = db
                    .prepare("SELECT id FROM machine_fund_loads WHERE client_id = ? AND status IN ('pending', 'processing') LIMIT 1")
                    .get(sale.client_id);
                const openRecovery = db
                    .prepare("SELECT id FROM financial_recoveries WHERE client_id = ? AND status <> 'completed' LIMIT 1")
                    .get(sale.client_id);
                const openResolution = db
                    .prepare("SELECT id FROM session_resolutions WHERE client_id = ? AND status <> 'settled' LIMIT 1")
                    .get(sale.client_id);
                if (activeSession || pendingLoad || openRecovery || openResolution) {
                    throw new Error("SALE_CANCELLATION_ACTIVE_SESSION_OR_PENDING_FUNDS");
                }
            }
            reverseDepositPoints(saleId);
            if (sale.efectivo + sale.tarjeta + sale.dolares + sale.pago + sale.jackpot > 0 &&
                db.prepare(`SELECT 1 FROM sale_withdrawal_breakdown w JOIN sales s ON s.id = w.sale_id
                    WHERE s.client_id = ? AND s.id > ? AND s.status = 'active'
                    AND w.unclassified_cents = 0 LIMIT 1`).get(sale.client_id, saleId)) {
                throw new Error("SALE_FISCAL_HISTORY_REQUIRES_REVIEW");
            }
            if (sale.pago+sale.jackpot>0 && db.prepare("SELECT 1 FROM sale_withdrawal_breakdown WHERE sale_id=? AND unclassified_cents=0").get(saleId) &&
                hasLaterFiscalActivity(sale)) {
                throw new Error("SALE_FISCAL_HISTORY_REQUIRES_REVIEW");
            }

            /* =================================================
      BENEFICIOS ORIGINADOS POR ESTE DEPÓSITO
      La nueva acción de reglas identifica su venta de origen.
      No se puede devolver el depósito dejando su bono acreditado,
      jugable o cobrado. Primero debe cancelarse la asignación por
      su flujo auditado y no deben quedar ganancias asociadas.
      No se aplica a ventas antiguas sin vínculo promocional.
      Se consulta dentro de la transacción de cancelación para que
      un despacho concurrente no deje una devolución con otro bono.
      ================================================= */
            const grantedBenefit = db
                .prepare(
                    `
        SELECT
            client_promotions.id
        FROM
            client_promotions
            INNER JOIN rule_event_outbox ON rule_event_outbox.event_key = COALESCE(
                client_promotions.grant_origin_event_key,
                client_promotions.grant_event_key
            )
        WHERE
            rule_event_outbox.subject_type = 'sale'
            AND rule_event_outbox.subject_id = ?
            AND client_promotions.client_id = ?
            AND (
                client_promotions.status <> 'cancelled'
                OR client_promotions.locked_winnings_amount > 0
                OR client_promotions.released_winnings_amount > 0
                OR client_promotions.withdrawable_amount > 0
            )
        LIMIT
            1
        `,
                )
                .get(saleId, sale.client_id);
            if (grantedBenefit) {
                throw new Error("SALE_PROMOTION_REQUIRES_RECONCILIATION");
            }

            /* =====================================
      USUARIO CANCELADOR
      ===================================== */

            const cancellingUser = db
                .prepare(
                    `
        SELECT
            id,
            username
        FROM
            users
        WHERE
            id = ?
        `,
                )
                .get(cancelledByUserId);
            if (!cancellingUser) {
                throw new Error("CANCELLING_USER_NOT_FOUND");
            }

            /* =====================================
      CLIENTE
      ===================================== */

            const client = getClientWallets(sale.client_id);
            if (!client) {
                throw new Error("CLIENT_NOT_FOUND");
            }

            /* =====================================
      CAMBIOS ORIGINALES
      ===================================== */

            const deposit = getSaleDeposit(saleId);
            const originalDeposit = deposit
                ? (deposit.creditedCents - (deposit.playOnlyCents ?? 0)) / 100
                : moneySum(sale.efectivo ?? 0, sale.tarjeta ?? 0, sale.dolares ?? 0);
            const balanceChange = moneySum(
                sale.fondo ?? 0,
                originalDeposit,
                -Number(sale.pago_balance ?? 0),
                -Number(sale.jackpot ?? 0),
            );

            /*
             * Cancelar una venta NO modifica promotion_balance.
             * sales.promocion es informativo para la venta y las
             * promociones formales tienen su propio flujo.
             */
            const promotionChange = 0;
            const promotionWithdrawableChange = -Number(
                sale.pago_promotion_withdrawable ?? 0,
            );
            const courtesyChange = moneySum(sale.cortesia ?? 0, -Number(sale.pago_courtesy ?? 0));

            /* =====================================
      CARTERAS ACTUALES
      ===================================== */

            const balanceBefore = Number(client.balance ?? 0);
            const promotionBefore = Number(client.promotion_balance ?? 0);
            const promotionWithdrawableBefore = Number(
                client.promotion_withdrawable_balance ?? 0,
            );
            const courtesyBefore = Number(client.courtesy_balance ?? 0);

            /* =====================================
      REVERTIR CAMBIOS
      ===================================== */

            const balanceAfter = moneySum(balanceBefore, -balanceChange);
            const promotionAfter = promotionBefore;
            const promotionWithdrawableAfter =
                moneySum(promotionWithdrawableBefore, -promotionWithdrawableChange);
            const courtesyAfter = moneySum(courtesyBefore, -courtesyChange);

            /*
             * Si el dinero agregado por la venta ya
             * fue utilizado, no permitimos dejar
             * una cartera negativa.
             */

            if (
                balanceAfter < 0 ||
                promotionAfter < 0 ||
                promotionWithdrawableAfter < 0 ||
                courtesyAfter < 0
            ) {
                throw new Error("SALE_FUNDS_ALREADY_USED");
            }
            const { date, time, timestamp } = getCurrentDateTime();

            /* =====================================
      CANCELAR SALE
      ===================================== */

            const cancellationResult = db
                .prepare(
                    `
        UPDATE sales
        SET
            status = 'cancelled',
            cancelled_date = @cancelled_date,
            cancelled_time = @cancelled_time,
            cancelled_by_user_id = @cancelled_by_user_id,
            cancellation_reason = @cancellation_reason,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @id
            AND status = 'active'
        `,
                )
                .run({
                    id: saleId,
                    cancelled_date,
                    cancelled_time,
                    cancelled_by_user_id: cancelledByUserId,
                    cancellation_reason: cancellation_reason.trim(),
                    updated_date: date,
                    updated_time: time,
                    updated_at: timestamp,
                });
            if (cancellationResult.changes !== 1) {
                throw new Error("SALE_COULD_NOT_BE_CANCELLED");
            }

            /* =====================================
      ACTUALIZAR CLIENTE
      ===================================== */

            const clientResult = db
                .prepare(
                    `
        UPDATE clients
        SET
            balance = @balance,
            promotion_balance = @promotion_balance,
            promotion_withdrawable_balance = @promotion_withdrawable_balance,
            courtesy_balance = @courtesy_balance,
            updated_date = @updated_date,
            updated_time = @updated_time,
            updated_at = @updated_at
        WHERE
            id = @client_id
        `,
                )
                .run({
                    client_id: sale.client_id,
                    balance: balanceAfter,
                    promotion_balance: promotionAfter,
                    promotion_withdrawable_balance: promotionWithdrawableAfter,
                    courtesy_balance: courtesyAfter,
                    updated_date: date,
                    updated_time: time,
                    updated_at: timestamp,
                });
            if (clientResult.changes !== 1) {
                throw new Error("CLIENT_NOT_FOUND");
            }

            /* =================================================
      LEDGER COMPENSATORIO
      NO borramos los movimientos originales.
      Generamos los inversos.
      ================================================= */

            let ledgerBalance = balanceBefore;
            let ledgerPromotion = promotionBefore;
            let ledgerPromotionWithdrawable = promotionWithdrawableBefore;
            let ledgerCourtesy = courtesyBefore;

            /* =================================================
      REVERSIÓN BALANCE
      ================================================= */

            if (balanceChange !== 0) {
                const reverseChange = -balanceChange;
                const nextBalance = moneySum(ledgerBalance, reverseChange);
                walletTransactionsRepository.create({
                    client_id: sale.client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type:
                        reverseChange > 0 ? "deposit" : "withdrawal",
                    wallet_type: "balance",
                    amount: Math.abs(reverseChange),
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: nextBalance,
                    promotion_balance_after: ledgerPromotion,
                    promotion_withdrawable_balance_after:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_after: ledgerCourtesy,
                    status: "completed",
                    reference: `SALE_CANCEL:${sale.id}`,
                    description:
                        "Reversión de balance por cancelación de venta",
                });
                ledgerBalance = nextBalance;
            }

            /* =================================================
      REVERSIÓN PROMOTION
      ================================================= */

            if (promotionChange > 0) {
                const nextPromotion = moneySum(ledgerPromotion, -promotionChange);
                walletTransactionsRepository.create({
                    client_id: sale.client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type: "withdrawal",
                    wallet_type: "promotion",
                    amount: promotionChange,
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: ledgerBalance,
                    promotion_balance_after: nextPromotion,
                    promotion_withdrawable_balance_after:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_after: ledgerCourtesy,
                    status: "completed",
                    reference: `SALE_CANCEL:${sale.id}`,
                    description:
                        "Reversión de promoción por cancelación de venta",
                });
                ledgerPromotion = nextPromotion;
            }

            /* =================================================
      REVERSIÓN PROMOTION WITHDRAWABLE
      El pago original quitó dinero.
      Cancelar la venta lo devuelve.
      ================================================= */

            const paidPromotionWithdrawable = Number(
                sale.pago_promotion_withdrawable ?? 0,
            );
            if (paidPromotionWithdrawable > 0) {
                const nextPromotionWithdrawable = moneySum(ledgerPromotionWithdrawable, paidPromotionWithdrawable);
                walletTransactionsRepository.create({
                    client_id: sale.client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type: "deposit",
                    wallet_type: "promotion_withdrawable",
                    amount: paidPromotionWithdrawable,
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: ledgerBalance,
                    promotion_balance_after: ledgerPromotion,
                    promotion_withdrawable_balance_after:
                        nextPromotionWithdrawable,
                    courtesy_balance_after: ledgerCourtesy,
                    status: "completed",
                    reference: `SALE_CANCEL:${sale.id}`,
                    description:
                        "Reversión de pago de ganancias promocionales por cancelación de venta",
                });
                ledgerPromotionWithdrawable = nextPromotionWithdrawable;
            }

            /* =================================================
      REVERSIÓN COURTESY OTORGADA
      ================================================= */

            const courtesyGranted = Number(sale.cortesia ?? 0);
            if (courtesyGranted > 0) {
                const nextCourtesy = moneySum(ledgerCourtesy, -courtesyGranted);
                walletTransactionsRepository.create({
                    client_id: sale.client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type: "withdrawal",
                    wallet_type: "courtesy",
                    amount: courtesyGranted,
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: ledgerBalance,
                    promotion_balance_after: ledgerPromotion,
                    promotion_withdrawable_balance_after:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_after: nextCourtesy,
                    status: "completed",
                    reference: `SALE_CANCEL:${sale.id}`,
                    description:
                        "Reversión de cortesía otorgada por cancelación de venta",
                });
                ledgerCourtesy = nextCourtesy;
            }

            /* =================================================
      REVERSIÓN PAGO COURTESY
      El pago original quitó cortesía.
      Cancelar devuelve ese saldo.
      ================================================= */

            const paidCourtesy = Number(sale.pago_courtesy ?? 0);
            if (paidCourtesy > 0) {
                const nextCourtesy = moneySum(ledgerCourtesy, paidCourtesy);
                walletTransactionsRepository.create({
                    client_id: sale.client_id,
                    machine_id: null,
                    machine_session_id: null,
                    client_promotion_id: null,
                    transaction_type: "deposit",
                    wallet_type: "courtesy",
                    amount: paidCourtesy,
                    balance_before: ledgerBalance,
                    promotion_balance_before: ledgerPromotion,
                    promotion_withdrawable_balance_before:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_before: ledgerCourtesy,
                    balance_after: ledgerBalance,
                    promotion_balance_after: ledgerPromotion,
                    promotion_withdrawable_balance_after:
                        ledgerPromotionWithdrawable,
                    courtesy_balance_after: nextCourtesy,
                    status: "completed",
                    reference: `SALE_CANCEL:${sale.id}`,
                    description:
                        "Reversión de pago de cortesía por cancelación de venta",
                });
                ledgerCourtesy = nextCourtesy;
            }

            /* =====================================
      VERIFICAR LEDGER
      ===================================== */

            if (
                !moneyEquals(ledgerBalance, balanceAfter) ||
                !moneyEquals(ledgerPromotion, promotionAfter) ||
                !moneyEquals(
                    ledgerPromotionWithdrawable,
                    promotionWithdrawableAfter,
                ) ||
                !moneyEquals(ledgerCourtesy, courtesyAfter)
            ) {
                throw new Error("WALLET_LEDGER_MISMATCH");
            }

            /* =====================================
      CLIENTE FINAL
      ===================================== */

            const updatedClient = getClientWallets(sale.client_id);

            /* =====================================
      SALE CANCELADA
      ===================================== */

            reverseRaffleSale(saleId);
            reverseSaleFiscalAssessments({
                saleId,
                actor: cancellingUser,
                reason: cancellation_reason.trim(),
            });
            const cancelledSale = db
                .prepare(
                    `
        SELECT
            sales.*,
            cancellingUser.username AS cancelled_by
        FROM
            sales
            LEFT JOIN users AS cancellingUser ON sales.cancelled_by_user_id = cancellingUser.id
        WHERE
            sales.id = ?
        `,
                )
                .get(saleId);
            return {
                cancelledSale,
                walletChanges: {
                    balance: -balanceChange,
                    promotion: -promotionChange,
                    promotion_withdrawable: -promotionWithdrawableChange,
                    courtesy: -courtesyChange,
                },
                updatedClient,
            };
        });
        const result = cancelSaleTransaction.immediate();
        return res.status(200).json({
            ok: true,
            message:
                "Transacción cancelada y carteras revertidas correctamente",
            reversedWalletChanges: result.walletChanges,
            client: result.updatedClient,
            sale: result.cancelledSale,
        });
    } catch (error) {
        console.error("Error cancelando venta:", error);
        const errorMap = {
            SALE_NOT_FOUND: [404, "Transacción no encontrada"],
            SALE_ALREADY_CANCELLED: [409, "La transacción ya fue cancelada"],
            SALE_CANCELLATION_FORBIDDEN: [403, "No tienes autorización para cancelar esta transacción"],
            SALE_CANCELLATION_CLOSED_SHIFT: [409, "No se puede cancelar una transacción de un turno o día operativo cerrado"],
            SALE_FISCAL_HISTORY_REQUIRES_REVIEW: [409, "Existen operaciones fiscales, saldos o juego posteriores; requiere conciliación antes de cancelar esta venta"],
            SALE_PROMOTION_REQUIRES_RECONCILIATION: [
                409,
                "El depósito generó una promoción. Cancela primero su asignación mediante el flujo auditado; si tiene ganancias o juego liquidado, requiere conciliación antes de devolver el depósito.",
            ],
            CANCELLING_USER_NOT_FOUND: [
                404,
                "El usuario que intenta cancelar no existe",
            ],
            CLIENT_NOT_FOUND: [
                404,
                "El cliente relacionado con la transacción no existe",
            ],
            SALE_FUNDS_ALREADY_USED: [
                409,
                "La venta no puede cancelarse porque parte de sus fondos ya fueron utilizados",
            ],
            SALE_CARD_REPLACEMENT_NOT_CANCELLABLE: [
                409,
                "La reposición de tarjeta no puede cancelarse directamente desde ventas",
            ],
            SALE_CANCELLATION_ACTIVE_SESSION_OR_PENDING_FUNDS: [
                409,
                "El cliente tiene una sesión activa, transferencia AFT en curso o recuperación pendiente",
            ],
            SALE_AMOUNT_OUT_OF_RANGE: [400, "El importe total excede el límite admitido"],
            SALE_COULD_NOT_BE_CANCELLED: [
                409,
                "La transacción no pudo ser cancelada",
            ],
            WALLET_LEDGER_MISMATCH: [
                500,
                "La reversión de carteras no coincide con el libro mayor",
            ],
        };
        const mapped = errorMap[error.message];
        if (mapped) {
            return res.status(mapped[0]).json({
                ok: false,
                ...(error.message==="SALE_FISCAL_HISTORY_REQUIRES_REVIEW" ? {code:error.message} : {}),
                message: mapped[1],
            });
        }
        return res.status(error.status || 500).json({
            ok: false,
            message: error.message ?? "No se pudo cancelar la venta",
        });
    }
};

/* =========================================================
   AUDITORÍA POR FECHA
========================================================= */

export const getSalesAuditByDate = (req, res) => {
    try {
        const { business_date } = req.query;

        /* =====================================================
    VALIDATE DATE
    ===================================================== */

        if (!business_date) {
            return res.status(400).json({
                ok: false,
                message: "La fecha es requerida",
            });
        }

        /* =====================================================
    GET CANCELED SALES
    ===================================================== */

        const sales = reportDatabase
            .prepare(
                `
        SELECT
            sales.*,
            creatorUser.username AS created_by,
            cancellationUser.username AS cancelled_by
        FROM
            sales
            LEFT JOIN users AS creatorUser ON sales.user_id = creatorUser.id
            LEFT JOIN users AS cancellationUser ON sales.cancelled_by_user_id = cancellationUser.id
        WHERE
            sales.business_date = ?
            AND sales.status = ?
        ORDER BY
            sales.hora_real ASC,
            sales.id ASC
        `,
            )
            .all(business_date, "cancelled");

        /* =====================================================
    RESPONSE
    ===================================================== */

        return res.status(200).json({
            ok: true,
            data: {
                total: sales.length,
                sales: sales,
            },
        });
    } catch (error) {
        console.error("Error consultando transacciones canceladas:", error);
        return res.status(500).json({
            ok: false,
            message:
                error.message ??
                "No se pudieron consultar las transacciones canceladas",
        });
    }
};
