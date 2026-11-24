import { moneyToCents } from "../security/aftEvidence.js";

/*
 * Regularización estricta de sesiones anteriores a LP 1F.
 * No inventa una lectura de apertura ni modifica dinero.
 * Sólo reconoce la unidad actual si el retiro SAS, el saldo físico
 * y los medidores ofrecen evidencia independiente y consistente.
 */
export function validateHistoricalAccounting({
    session,
    accounting,
    telemetry,
    snapshot,
    cashout,
    otherSessions = 0,
    observedAccounting = [],
    now = Date.now(),
}) {
    const reject = (code) => {
        throw new Error(code);
    };
    if (
        !session ||
        session.status !== "active" ||
        !session.cashout_transaction_id
    ) {
        reject("HISTORICAL_ACCOUNTING_SESSION_INVALID");
    }
    if (
        !Number.isInteger(session.coin_in_start) ||
        !Number.isInteger(session.coin_out_start) ||
        !Number.isInteger(session.games_played_start)
    ) {
        reject("HISTORICAL_ACCOUNTING_START_METERS_MISSING");
    }

    // Nunca regularizar promociones o mezclas de carteras a partir de una cifra global.
    if (
        !(session.balance_used > 0) ||
        session.promotion_used !== 0 ||
        session.courtesy_used !== 0 ||
        session.promotion_withdrawable_used !== 0 ||
        session.client_promotion_id != null
    ) {
        reject("HISTORICAL_ACCOUNTING_MULTIPLE_WALLETS");
    }
    if (
        !accounting?.verified ||
        accounting.source !== "SAS_1F" ||
        !Number.isInteger(accounting.code) ||
        !Number.isFinite(accounting.value) ||
        accounting.value <= 0
    ) {
        reject("SESSION_ACCOUNTING_BASELINE_REQUIRED");
    }
    const age = now - Date.parse(accounting.updatedAt);
    if (!Number.isFinite(age) || age < -5000 || age > 90000) {
        reject("HISTORICAL_ACCOUNTING_READING_STALE");
    }
    if (otherSessions !== 0) {
        reject("HISTORICAL_ACCOUNTING_OTHER_SESSION_DETECTED");
    }
    if (
        observedAccounting.some((value) => {
            return (
                value?.verified &&
                (value.code !== accounting.code ||
                    value.value !== accounting.value)
            );
        })
    ) {
        reject("SESSION_ACCOUNTING_UNIT_CHANGED");
    }
    if (
        telemetry?.gameDenomination?.code != null &&
        session.sas_denomination_code != null &&
        telemetry.gameDenomination.code !== session.sas_denomination_code
    ) {
        reject("HISTORICAL_ACCOUNTING_GAME_DENOMINATION_CHANGED");
    }
    const credit = telemetry?.credit;
    const creditAge = now - Date.parse(credit?.updatedAt);
    if (
        !credit?.verified ||
        !Number.isInteger(credit.totalCents) ||
        credit.totalCents !== 0 ||
        !Number.isFinite(creditAge) ||
        creditAge > 90000 ||
        creditAge < -5000
    ) {
        reject("HISTORICAL_ACCOUNTING_CREDIT_NOT_ZERO");
    }
    if (
        !cashout ||
        cashout.transactionId !== session.cashout_transaction_id ||
        cashout.machineTransactionId !== session.cashout_transaction_id ||
        !cashout.transactionIdVerified ||
        cashout.statusUnknown !== false ||
        cashout.direction !== "from_machine" ||
        ![0, 1].includes(cashout.transferStatus) ||
        !Number.isSafeInteger(cashout.amountCents) ||
        cashout.amountCents < 0 ||
        !cashout.rawResponseHex
    ) {
        reject("HISTORICAL_ACCOUNTING_CASHOUT_PROOF_MISSING");
    }
    if (
        cashout.sasAddress != null &&
        credit.sasAddress != null &&
        cashout.sasAddress !== credit.sasAddress
    ) {
        reject("HISTORICAL_ACCOUNTING_MACHINE_MISMATCH");
    }
    if (
        cashout.assetNumber &&
        credit.assetNumber &&
        cashout.assetNumber !== credit.assetNumber
    ) {
        reject("HISTORICAL_ACCOUNTING_ASSET_MISMATCH");
    }
    const keys = ["coinIn", "coinOut", "gamesPlayed"];
    if (
        !snapshot ||
        !telemetry?.meters ||
        keys.some((key) => {
            return (
                !Number.isSafeInteger(snapshot[key]) ||
                !Number.isSafeInteger(telemetry.meters[key]) ||
                snapshot[key] !== telemetry.meters[key]
            );
        })
    ) {
        reject("HISTORICAL_ACCOUNTING_METERS_CHANGED");
    }
    if (
        snapshot.coinIn < session.coin_in_start ||
        snapshot.coinOut < session.coin_out_start ||
        snapshot.gamesPlayed < session.games_played_start
    ) {
        reject("HISTORICAL_ACCOUNTING_METERS_REGRESSED");
    }
    const inDelta = snapshot.coinIn - session.coin_in_start;
    const outDelta = snapshot.coinOut - session.coin_out_start;
    const unitCents = accounting.value * 100;
    const wageredCents = inDelta * unitCents;
    const wonCents = outDelta * unitCents;
    if (
        !Number.isSafeInteger(Math.round(wageredCents)) ||
        Math.abs(wageredCents - Math.round(wageredCents)) > 0.000001 ||
        Math.abs(wonCents - Math.round(wonCents)) > 0.000001
    ) {
        reject("HISTORICAL_ACCOUNTING_INVALID_UNIT");
    }
    const expectedCashoutCents =
        moneyToCents(session.balance_used) +
        Math.round(wonCents) -
        Math.round(wageredCents);
    if (
        expectedCashoutCents !== cashout.amountCents ||
        expectedCashoutCents < 0
    ) {
        reject("HISTORICAL_ACCOUNTING_CASHOUT_MISMATCH");
    }
    return {
        ...accounting,
        historicalReconstruction: true,
        reconstructionSource: "SAS_1F_CURRENT_AND_ORIGINAL_AFT_RECEIPT",
        wageredCents: Math.round(wageredCents),
        wonCents: Math.round(wonCents),
        returnedCents: cashout.amountCents,
    };
}
