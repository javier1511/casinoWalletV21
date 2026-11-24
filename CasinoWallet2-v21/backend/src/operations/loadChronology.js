/*
 * Fecha física de una carga AFT confirmada.
 *
 * La fecha completed_date de machine_fund_loads corresponde al asiento
 * contable. Si la cartera falló, puede haber ocurrido MUCHO después del
 * envío real a la máquina. No usar ese tiempo tardío para adjudicar apuestas.
 *
 * first_seen_at tampoco es hora exacta de despacho: es la primera vez que
 * el backend recibió el comprobante. Si no da suficiente resolución temporal,
 * el cierre conserva la sesión para revisión en vez de inventar carteras.
 */
export function localMomentFromIso(value, timeZone = "America/Mexico_City") {
    if (!Number.isFinite(Date.parse(value))) {
        return null;
    }
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
        hourCycle: "h23",
    }).formatToParts(new Date(value));
    const map = Object.fromEntries(
        parts.map((part) => {
            return [part.type, part.value];
        }),
    );
    const hour = map.hour === "24" ? "00" : map.hour;
    return `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}:${map.second}`;
}
export function effectiveLoadKey(load, evidence, sessionCreatedAt) {
    const ledgerKey =
        load.completed_date && load.completed_time
            ? `${load.completed_date} ${load.completed_time}`
            : null;
    const firstSeen =
        evidence?.state === "accounted" ? evidence.first_seen_at : null;
    const validReceiptTime =
        firstSeen &&
        Number.isFinite(Date.parse(sessionCreatedAt)) &&
        Date.parse(firstSeen) >= Date.parse(sessionCreatedAt);
    // En una carga sin confirmación SAS antigua, respetar el asiento registrado.
    if (validReceiptTime) {
        return localMomentFromIso(firstSeen);
    } else {
        return ledgerKey;
    }
}
