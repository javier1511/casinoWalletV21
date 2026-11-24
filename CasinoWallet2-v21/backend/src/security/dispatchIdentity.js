// Identidad común a backend y Raspberry. Los IDs se reutilizan al recrear SQLite;
// por eso también se comparan la instancia y la fecha original de la sesión.
export function dispatchIdentity(command) {
    const payload =
        typeof command.payload === "string"
            ? JSON.parse(command.payload)
            : command.payload;
    const identity = {
        transactionId: payload?.sasTransactionId,
        commandId: Number(command.id),
        machineId: payload?.machineId,
        sessionId: payload?.machineSessionId,
        clientId: payload?.clientId,
        sessionCreatedAt: payload?.sessionCreatedAt,
        backendInstanceId: payload?.backendInstanceId,
        direction: "to_machine",
        amountCents: Math.round(Number(payload?.requestedAmount) * 100),
    };
    validateDispatchIdentity(identity);
    if (
        Math.abs(Number(payload.requestedAmount) * 100 - identity.amountCents) >
        0.000001
    ) {
        throw new Error("FUND_LOAD_AMOUNT_INVALID");
    }
    return identity;
}
export function validateDispatchIdentity(value) {
    if (
        !value ||
        !/^[A-Z0-9]{1,20}$/.test(value.transactionId || "") ||
        ![
            "commandId",
            "machineId",
            "sessionId",
            "clientId",
            "amountCents",
        ].every((key) => {
            return Number.isSafeInteger(value[key]) && value[key] > 0;
        }) ||
        value.direction !== "to_machine" ||
        typeof value.backendInstanceId !== "string" ||
        !value.backendInstanceId ||
        typeof value.sessionCreatedAt !== "string" ||
        !Number.isFinite(Date.parse(value.sessionCreatedAt))
    ) {
        throw new Error("DISPATCH_IDENTITY_INVALID");
    }
    return value;
}
export function sameDispatchIdentity(first, second) {
    validateDispatchIdentity(first);
    validateDispatchIdentity(second);
    return [
        "transactionId",
        "commandId",
        "machineId",
        "sessionId",
        "clientId",
        "sessionCreatedAt",
        "backendInstanceId",
        "direction",
        "amountCents",
    ].every((key) => {
        return first[key] === second[key];
    });
}
