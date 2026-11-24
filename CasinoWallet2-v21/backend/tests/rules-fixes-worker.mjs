/* Trabajador aislado: simula reinicio/concurrencia del despachador.
   Nunca admite una base operativa ni ejecuta SAS. */
if (process.env.CASINO_FINANCIAL_TEST !== "1") throw new Error("TEST_DATABASE_REQUIRED");
const { default: db } = await import("../src/database/db.js");
const { dispatchPendingRuleEvents } = await import("../src/rules/ruleEvents.service.js");
try {
    if (process.argv[2] === "commit_and_exit") {
        db.transaction(() => {
            db.prepare("UPDATE machine_sessions SET status='completed',coin_in_amount=20 WHERE id=9").run();
        }).immediate();
        // Salida tras COMMIT, antes de publicar: el evento debe sobrevivir.
        db.close();
        process.exit(23);
    }
    const result = dispatchPendingRuleEvents();
    console.log("FIX_RESULT:" + JSON.stringify(result));
} finally {
    if (db.open) db.close();
}
