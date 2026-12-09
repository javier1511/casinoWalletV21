import {
    parseMachineInformation,
    parseAftStatusCredit,
} from "../security/sasTelemetry.js";
const isStamp = (value) => {
    return typeof value === "string" && Number.isFinite(Date.parse(value));
};
function newerRecord(previous, candidate, observedAt) {
    if (!candidate) {
        return previous ?? null;
    }
    if (!previous) {
        return candidate;
    }
    const currentTime = Date.parse(previous.updatedAt);
    const nextTime = Date.parse(candidate.updatedAt ?? observedAt);
    if (
        Number.isFinite(currentTime) &&
        Number.isFinite(nextTime) &&
        nextTime < currentTime
    ) {
        return previous;
    }
    return candidate;
}

/*
 * Los heartbeats y la consulta puntual de medidores no siempre contienen
 * LP1F o LP74. Nunca sustituir una trama verificada con null sólo porque
 * esa respuesta parcial no pidió la misma lectura SAS.
 *
 * Conservar != declarar actual: cada prueba mantiene updatedAt original.
 * La interfaz y la conciliación deben evaluar esa antigüedad por separado.
 */
export function mergeSasTelemetry(
    previous = {},
    sas = {},
    receivedAt = new Date().toISOString(),
) {
    previous = previous ?? {};
    sas = sas ?? {};
    const errors = [];
    const previousAddress = previous.sasAddress;
    const nextAddress = sas.sasAddress ?? previousAddress ?? null;
    const sameMachineAddress =
        previousAddress == null ||
        Number(previousAddress) === Number(nextAddress);
    const prior = sameMachineAddress ? previous : {};
    const parseEvidence = (raw, parser, timestamp, previousEvidence) => {
        if (!raw) {
            return previousEvidence ?? null;
        }
        try {
            const proof = parser(raw, nextAddress);
            return newerRecord(
                previousEvidence,
                {
                    ...proof,
                    updatedAt: isStamp(timestamp) ? timestamp : receivedAt,
                },
                receivedAt,
            );
        } catch (error) {
            errors.push(error.message);
            return previousEvidence ?? null;
        }
    };
    const accounting = parseEvidence(
        sas.accounting?.rawResponseHex,
        parseMachineInformation,
        sas.accounting?.updatedAt,
        prior.accounting,
    );
    const credit = parseEvidence(
        sas.aftStatus?.rawResponseHex,
        parseAftStatusCredit,
        sas.aftStatus?.updatedAt,
        prior.credit,
    );
    const meters = newerRecord(prior.meters, sas.meters, receivedAt);
    const gameDenomination = newerRecord(
        prior.gameDenomination,
        sas.denomination,
        receivedAt,
    );
    return {
        online:
            typeof sas.online === "boolean"
                ? sas.online
                : (prior.online ?? false),
        sasAddress: nextAddress,
        doorOpen: sas.doorOpen ?? prior.doorOpen ?? null,
        // El valor histórico puede conservarse para la interfaz. Una
        // respuesta explícitamente desconocida invalida su observación actual.
        doorObservedAt: typeof sas.doorOpen === "boolean" ? receivedAt :
            sas.doorOpen === null ? null : prior.doorObservedAt ?? null,
        lastSeenAt: sas.lastSeenAt ?? prior.lastSeenAt ?? null,
        meters,
        gameDenomination,
        meterDelivery: sas.meterDelivery ?? prior.meterDelivery ?? null,
        accounting,
        credit,
        errors,
    };
}

/*
 * Indicadores de juego, NUNCA liquidación de cartera.
 * Permite utilizar la unidad LP1F verificada al abrir la sesión cuando
 * el refresco de medidores no incluye otra consulta LP1F. La interfaz debe
 * informar que la lectura monetaria actual está pendiente de actualización.
 */
export function observedMeterMetrics({
    session,
    meters,
    openingAccounting,
    currentAccounting,
    currentFresh = true,
}) {
    const keys = [
        ["coinIn", "coin_in_start"],
        ["coinOut", "coin_out_start"],
        ["gamesPlayed", "games_played_start"],
    ];
    const deltas = {};
    for (const [key, column] of keys) {
        const initial = session?.[column];
        const current = meters?.[key];
        deltas[key] =
            Number.isSafeInteger(initial) &&
            Number.isSafeInteger(current) &&
            current >= initial
                ? current - initial
                : null;
    }
    const complete = Object.values(deltas).every((value) => {
        return Number.isSafeInteger(value);
    });
    const openingVerified =
        openingAccounting?.verified === true &&
        openingAccounting?.source === "SAS_1F" &&
        Number.isFinite(openingAccounting.value) &&
        openingAccounting.value > 0;
    const currentVerified =
        currentAccounting?.verified === true &&
        currentAccounting?.source === "SAS_1F" &&
        Number.isFinite(currentAccounting.value) &&
        currentAccounting.value > 0;
    const mismatch =
        openingVerified &&
        currentVerified &&
        (openingAccounting.code !== currentAccounting.code ||
            openingAccounting.value !== currentAccounting.value);
    const unit = mismatch
        ? null
        : currentVerified
          ? currentAccounting.value
          : openingVerified
            ? openingAccounting.value
            : null;
    const money = (amount) => {
        return Math.round((amount + Number.EPSILON) * 100) / 100;
    };
    const calculable = complete && unit != null;
    const status = !complete
        ? "meters_only"
        : mismatch
          ? "unit_changed"
          : !calculable
            ? "meters_only"
            : openingVerified && currentVerified && currentFresh
              ? "provisional"
              : openingVerified
                ? "provisional_opening_unit"
                : "observed_unattributed";
    return {
        deltas,
        unit,
        status,
        amountWagered: calculable ? money(deltas.coinIn * unit) : null,
        amountWon: calculable ? money(deltas.coinOut * unit) : null,
        machineWin: calculable
            ? money((deltas.coinIn - deltas.coinOut) * unit)
            : null,
    };
}
