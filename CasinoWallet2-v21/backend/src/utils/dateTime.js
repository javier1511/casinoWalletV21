export const getCurrentDateTime = () => {
    // Reloj controlado únicamente con una base aislada en pruebas financieras.
    const now =
        process.env.CASINO_FINANCIAL_TEST === "1" && process.env.CASINO_TEST_NOW
            ? new Date(process.env.CASINO_TEST_NOW)
            : new Date();
    if (Number.isNaN(now.getTime())) {
        throw new Error("INVALID_CASINO_TEST_NOW");
    }
    const date = now.toLocaleDateString("sv-SE", {
        timeZone: "America/Mexico_City",
    });
    const time = now.toLocaleTimeString("sv-SE", {
        hour12: false,
        timeZone: "America/Mexico_City",
    });
    return {
        date,
        time,
        timestamp: now.toISOString(),
    };
};
