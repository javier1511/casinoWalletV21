import db from "../database/db.js";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { getCurrentDateTime } from "../utils/dateTime.js";
import { assertClientCardEnabled, normalizeUid } from "../security/cardSecurity.js";
import walletTransactions from "../gateway/walletTransactions.repository.js";
import { campaignEventClock } from "./campaignPolicy.service.js";
import { assertOperationReady } from "../services/operationReadiness.service.js";
export const POINT_SCALE = 10000;
export const sources = ["deposit", "coin_in", "coin_out", "win", "visit", "registration", "birthday", "event", "manual"];
const monetary = sources.slice(0, 4);
const fail = (message, status = 400) => {
    throw Object.assign(new Error(message), {
        status
    });
};
const openDate = () => db.prepare("SELECT business_date FROM business_days WHERE status='open' ORDER BY id DESC LIMIT 1").pluck().get() ?? null;
const date = () => openDate() ?? db.prepare("SELECT business_date FROM business_days ORDER BY business_date DESC LIMIT 1").pluck().get() ?? getCurrentDateTime().date;
const requiredDate = () => {
    const current = openDate();
    if (!current) fail("Abre un día operativo antes de registrar puntos o canjes.", 409);
    return current;
};
const cents = value => Math.round(Number(value ?? 0) * 100);
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const keyOk = key => typeof key === "string" && /^[A-Za-z0-9_-]{16,100}$/.test(key);
const transaction = fn => db.inTransaction ? fn() : db.transaction(fn).immediate();
const points = units => Number(units) / POINT_SCALE;
const latestSettings = () => db.prepare("SELECT * FROM loyalty_settings ORDER BY id DESC LIMIT 1").get();
export function getLoyaltySettings() {
    const current = latestSettings();
    const rules = current ? db.prepare("SELECT source,enabled,amount_cents,points FROM loyalty_accrual_rules WHERE setting_id=?").all(current.id) : [];
    return {
        allowMultiple: Boolean(current?.allow_multiple),
        expirationDays: current?.expiration_days ?? 0,
        courtesyEnabled: Boolean(current?.courtesy_enabled),
        courtesyPoints: current?.courtesy_points ?? 100,
        courtesyCents: current?.courtesy_cents ?? 5000,
        rules: sources.map(source => ({
            source,
            enabled: false,
            amount_cents: monetary.includes(source) ? 10000 : 1,
            points: 1,
            ...rules.find(rule => rule.source === source),
            enabled: Boolean(rules.find(rule => rule.source === source)?.enabled)
        }))
    };
}
export function saveLoyaltySettings(input, actorId) {
    const {
        allowMultiple,
        expirationDays,
        courtesyEnabled,
        courtesyPoints,
        courtesyCents,
        rules
    } = input;
    if (typeof allowMultiple !== "boolean" || typeof courtesyEnabled !== "boolean" || !integer(expirationDays, 0, 3650) || !integer(courtesyPoints, 1, 1000000) || !integer(courtesyCents, 1, 100000000) || !Array.isArray(rules) || rules.length !== sources.length || new Set(rules.map(r => r?.source)).size !== sources.length || rules.some(r => !sources.includes(r?.source) || typeof r.enabled !== "boolean" || !integer(r.amount_cents, 1, 100000000) || !integer(r.points, 1, 1000000))) fail("Revisa las equivalencias y la vigencia de puntos.");
    if (!allowMultiple && rules.filter(r => r.enabled && monetary.includes(r.source)).length > 1) fail("Selecciona un solo origen monetario o permite acumulación múltiple.");
    return transaction(() => {
        const id = Number(db.prepare(`INSERT INTO loyalty_settings(allow_multiple,expiration_days,courtesy_enabled,courtesy_points,courtesy_cents,created_by)
            VALUES(?,?,?,?,?,?)`).run(Number(allowMultiple), expirationDays, Number(courtesyEnabled), courtesyPoints, courtesyCents, actorId).lastInsertRowid);
        const cutoff = db.prepare("SELECT COALESCE(MAX(id),0) FROM loyalty_events").pluck().get();
        const insert = db.prepare("INSERT INTO loyalty_accrual_rules(setting_id,source,enabled,amount_cents,points,start_event_id) VALUES(?,?,?,?,?,?)");
        for (const rule of rules) insert.run(id, rule.source, Number(rule.enabled), rule.amount_cents, rule.points, cutoff);
        return getLoyaltySettings();
    });
}
function expireDate(businessDate, days) {
    return days ? db.prepare("SELECT date(?, '+' || ? || ' days')").pluck().get(businessDate, days) : null;
}
export function awardPoints({
    clientId,
    units,
    eventKey,
    source,
    amountCents = 0,
    campaignId = null,
    ruleId = null,
    actorId = null,
    sourceSaleId = null,
    businessDate = requiredDate(),
    description = source,
    expirationDays = latestSettings()?.expiration_days ?? 0
}) {
    if (units === 0) return false;
    if (!integer(units, 1, Number.MAX_SAFE_INTEGER)) fail("Cantidad de puntos fuera de rango.");
    const result = db.prepare(`INSERT INTO loyalty_movements(client_id,event_key,source,points_units,remaining_units,amount_cents,campaign_id,rule_id,actor_id,source_sale_id,business_date,expires_on,description)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(event_key) DO NOTHING`).run(clientId, eventKey, source, units, units, amountCents, campaignId, ruleId, actorId, sourceSaleId, businessDate, expireDate(businessDate, expirationDays), description);
    return result.changes === 1;
}
const earnedUnits = (amount, rule) => Number(BigInt(amount) * BigInt(rule.points) * BigInt(POINT_SCALE) / BigInt(rule.amount_cents));
function ruleForEvent(event) {
    const setting = db.prepare(`SELECT s.* FROM loyalty_settings s WHERE EXISTS(SELECT 1 FROM loyalty_accrual_rules r WHERE r.setting_id=s.id AND r.start_event_id<?) ORDER BY s.id DESC LIMIT 1`).get(event.id);
    if (!setting) return null;
    return {
        setting,
        rules: db.prepare("SELECT * FROM loyalty_accrual_rules WHERE setting_id=? AND enabled=1").all(setting.id)
    };
}
function processEvent(event) {
    const config = ruleForEvent(event);
    if (!config) return;
    const values = {};
    if (event.kind === "deposit") {
        const sale = db.prepare(`SELECT s.status, COALESCE(d.credited_cents,d.custody_cents,0)-COALESCE(d.play_only_cents,0) AS credited
            FROM sales s LEFT JOIN sale_deposit_breakdown d ON d.sale_id=s.id WHERE s.id=? AND s.client_id=?`).get(event.subject_id, event.client_id);
        if (sale?.status !== "active") return;
        values.deposit = event.deposit_gross_cents ?? sale.credited;
    } else if (event.kind === "session") {
        const session = db.prepare(`SELECT status,cashout_transaction_id,balance_coin_in_amount,balance_winnings,administrative_return_amount
            FROM machine_sessions WHERE id=? AND client_id=?`).get(event.subject_id, event.client_id);
        if (session?.status !== "completed" || !session.cashout_transaction_id || session.administrative_return_amount > 0) return;
        values.coin_in = cents(session.balance_coin_in_amount);
        values.coin_out = cents(session.balance_winnings);
        values.win = Math.max(0, values.coin_out - values.coin_in);
        values.visit = 1;
    } else if (event.kind === "registration") values.registration = 1;
    for (const rule of config.rules) {
        const amount = values[rule.source];
        if (!(amount > 0)) continue;
        const units = monetary.includes(rule.source) ? earnedUnits(amount, rule) : rule.points * POINT_SCALE;
        const eventKey = rule.source === "visit" ? `visit:${event.client_id}:${event.business_date}` : `accrual:${rule.source}:${event.event_key}`;
        awardPoints({
            clientId: event.client_id,
            units,
            eventKey,
            source: rule.source,
            amountCents: monetary.includes(rule.source) ? amount : 0,
            sourceSaleId: event.kind === "deposit" ? event.subject_id : null,
            businessDate: event.business_date,
            expirationDays: config.setting.expiration_days,
            description: rule.source === "deposit" && event.deposit_gross_cents != null ? "Acumulación por depósito recibido" : `Acumulación ${rule.source}`
        });
    }
}
export function dispatchLoyaltyEvents() {
    const pending = db.prepare("SELECT id FROM loyalty_events WHERE status='pending' AND next_attempt_ms<=? ORDER BY id LIMIT 100").all(Date.now());
    for (const {
        id
    } of pending) {
        try {
            transaction(() => {
                const event = db.prepare("SELECT * FROM loyalty_events WHERE id=? AND status='pending'").get(id);
                if (!event) return;
                processEvent(event);
                db.prepare("UPDATE loyalty_events SET status='processed',last_error=NULL,attempts=attempts+1 WHERE id=?").run(id);
            });
        } catch (error) {
            db.prepare("UPDATE loyalty_events SET last_error=?, attempts=attempts+1, next_attempt_ms=? WHERE id=?").run(error.message, Date.now() + 30000, id);
        }
    }
}
export function awardBirthdayPoints() {
    const settings = latestSettings();
    if (!settings) return;
    const rule = db.prepare("SELECT points FROM loyalty_accrual_rules WHERE setting_id=? AND source='birthday' AND enabled=1").get(settings.id);
    if (!rule) return;
    const today = openDate();
    if (!today) return;
    transaction(() => {
        const clients = db.prepare("SELECT id FROM clients WHERE substr(nacimiento,6,5)=substr(?,6,5)").all(today);
        for (const client of clients) awardPoints({
            clientId: client.id,
            units: rule.points * POINT_SCALE,
            eventKey: `birthday:${client.id}:${today.slice(0, 4)}`,
            source: "birthday",
            businessDate: today,
            description: "Cumpleaños"
        });
    });
}
let timer;
export function startLoyaltyAutomation() {
    if (timer) return;
    let birthdayDay;
    function run() {
        try {
            dispatchLoyaltyEvents();
            const businessDate = openDate();
            const birthdayKey = `${businessDate}:${latestSettings()?.id ?? 0}`;
            if (businessDate && birthdayDay !== birthdayKey) {
                awardBirthdayPoints();
                birthdayDay = birthdayKey;
            }
        } catch (error) {
            console.error("[PUNTOS]", error.message);
        }
    }
    run();
    timer = setInterval(run, 5000);
    timer.unref();
}
export function reverseDepositPoints(saleId) {
    const businessDate = db.prepare("SELECT business_date FROM sales WHERE id=?").pluck().get(saleId);
    const lots = db.prepare("SELECT * FROM loyalty_movements WHERE source_sale_id=? AND points_units>0 AND NOT EXISTS(SELECT 1 FROM loyalty_movements r WHERE r.event_key='reverse:'||loyalty_movements.id)").all(saleId);
    for (const lot of lots) {
        if (lot.remaining_units !== lot.points_units) fail("Los puntos de esta venta ya fueron canjeados; requiere conciliación.", 409);
        db.prepare("UPDATE loyalty_movements SET remaining_units=0 WHERE id=?").run(lot.id);
        db.prepare(`INSERT INTO loyalty_movements(client_id,event_key,source,points_units,source_sale_id,campaign_id,rule_id,business_date,description)
            VALUES(?,?,?,?,?,?,?,?,?)`).run(lot.client_id, `reverse:${lot.id}`, "reversal", -lot.points_units, saleId, lot.campaign_id, lot.rule_id, businessDate ?? lot.business_date, "Cancelación de depósito");
    }
}
export function pointSummary(clientId) {
    const row = db.prepare(`SELECT COALESCE(SUM(CASE WHEN expires_on IS NULL OR expires_on>=? THEN remaining_units ELSE 0 END),0) AS available,
        COALESCE(SUM(CASE WHEN points_units>0 THEN points_units ELSE 0 END),0) AS earned,
        COALESCE(SUM(CASE WHEN source='redemption' THEN -points_units ELSE 0 END),0) AS redeemed,
        COALESCE(SUM(CASE WHEN expires_on<? THEN remaining_units ELSE 0 END),0) AS expired
        FROM loyalty_movements WHERE client_id=?`).get(date(), date(), clientId);
    return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, points(v)]));
}
export function assignFreePoints({
    clientId,
    amount,
    reason,
    campaignId = null,
    kind = "manual",
    requestKey
}, actorId) {
    if (!integer(clientId, 1, Number.MAX_SAFE_INTEGER) || !keyOk(requestKey) || typeof reason !== "string" || reason.trim().length < 3 || reason.length > 250 || !["manual", "event"].includes(kind)) fail("Datos de asignación inválidos.");
    return transaction(() => {
        const eventKey = `manual:${clientId}:${requestKey}`;
        const prior = db.prepare("SELECT * FROM loyalty_movements WHERE event_key=?").get(eventKey);
        if (prior) {
            if (prior.source !== kind || kind === "manual" && prior.points_units !== amount * POINT_SCALE || prior.description !== reason.trim() || prior.campaign_id !== campaignId) fail("La solicitud ya tiene otros datos.", 409);
            return pointSummary(clientId);
        }
        const businessDate = requiredDate();
        const rule = getLoyaltySettings().rules.find(r => r.source === kind);
        if (!rule.enabled) fail("Este origen de puntos no está habilitado.", 409);
        const quantity = kind === "event" ? rule.points : amount;
        if (!integer(quantity, 1, 1000000)) fail("Indica una cantidad válida de puntos.");
        if (campaignId && !db.prepare("SELECT 1 FROM marketing_campaigns WHERE id=?").get(campaignId)) fail("Campaña no encontrada.");
        awardPoints({
            clientId,
            units: quantity * POINT_SCALE,
            eventKey,
            source: kind,
            campaignId,
            actorId,
            businessDate,
            description: reason.trim()
        });
        return pointSummary(clientId);
    });
}
export function rewardCatalog({
    includeInactive = false
} = {}) {
    const list = db.prepare(`SELECT * FROM loyalty_rewards ${includeInactive ? "" : "WHERE active=1 AND stock>0 AND (starts_on IS NULL OR starts_on<=?) AND (ends_on IS NULL OR ends_on>=?)"} ORDER BY name,id`);
    const rows = includeInactive ? list.all() : list.all(date(), date());
    const settings = latestSettings();
    if (!includeInactive && settings?.courtesy_enabled) rows.unshift({
        id: "courtesy",
        name: "CORTESÍA",
        description: "CRÉDITO A TU CARPETA DE CORTESÍA",
        kind: "courtesy",
        points: settings.courtesy_points,
        courtesy_cents: settings.courtesy_cents,
        stock: null,
        image_data: null
    });
    return rows;
}
export function saveReward(input, actorId, id = null) {
    const {
        name,
        description,
        kind,
        points: price,
        stock,
        starts_on,
        ends_on,
        active,
        image_data
    } = input;
    const image = typeof image_data === "string" && /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image_data);
    const imageBytes = image ? Buffer.from(image[2], "base64") : null;
    const magic = imageBytes && (image[1] === "png" && imageBytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" || image[1] === "jpeg" && imageBytes.subarray(0, 3).toString("hex") === "ffd8ff" || image[1] === "webp" && imageBytes.toString("ascii", 0, 4) === "RIFF" && imageBytes.toString("ascii", 8, 12) === "WEBP");
    const validDate = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
    if (typeof name !== "string" || !name.trim() || name.length > 100 || typeof description !== "string" || !description.trim() || description.length > 500 || !["product", "service"].includes(kind) || !integer(price, 1, 1000000) || !integer(stock, 0, 1000000) || typeof active !== "boolean" || !magic || imageBytes.length > 500000 || [starts_on, ends_on].some(v => v != null && !validDate(v)) || starts_on && ends_on && starts_on > ends_on) fail("Revisa nombre, descripción, imagen, puntos, existencias y vigencia.");
    const values = [name.trim().toLocaleUpperCase("es-MX"), description.trim().toLocaleUpperCase("es-MX"), image_data, kind, price, stock, starts_on || null, ends_on || null, Number(active)];
    if (id) {
        if (!integer(input.expectedStock, 0, 1000000) || !db.prepare("UPDATE loyalty_rewards SET name=?,description=?,image_data=?,kind=?,points=?,stock=?,starts_on=?,ends_on=?,active=? WHERE id=? AND stock=?").run(...values, id, input.expectedStock).changes) fail("Las existencias cambiaron. Actualiza el catálogo antes de editar.", 409);
        return id;
    }
    return Number(db.prepare("INSERT INTO loyalty_rewards(name,description,image_data,kind,points,stock,starts_on,ends_on,active,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)").run(...values, actorId).lastInsertRowid);
}
const accessHash = token => createHash("sha256").update(token).digest("hex");
export function openPlayerAccess(gatewayId, uid) {
    return transaction(() => {
        const card = normalizeUid(uid);
        const client = db.prepare("SELECT id FROM clients WHERE UPPER(TRIM(card_uid))=?").get(card);
        if (!client) fail("Tarjeta no disponible.", 404);
        assertClientCardEnabled(client.id, card);
        const machine = db.prepare("SELECT id FROM machines WHERE gateway_id=? AND status='connected'").get(gatewayId);
        if (!machine) fail("Máquina no disponible.", 409);
        if (db.prepare("SELECT 1 FROM machine_sessions WHERE machine_id=? AND status='active'").get(machine.id)) fail("Finaliza la sesión antes de consultar puntos.", 409);
        if (db.prepare("SELECT 1 FROM machine_sessions WHERE client_id=? AND status='active'").get(client.id)) fail("Finaliza tu sesión antes de consultar puntos.", 409);
        const token = randomBytes(32).toString("hex");
        db.prepare("DELETE FROM loyalty_player_access WHERE gateway_id=? OR expires_ms<?").run(gatewayId, Date.now());
        db.prepare("INSERT INTO loyalty_player_access(token_hash,gateway_id,client_id,card_uid,expires_ms) VALUES(?,?,?,?,?)").run(accessHash(token), gatewayId, client.id, card, Date.now() + 120000);
        return {
            token,
            ...playerLoyalty(gatewayId, token)
        };
    });
}
function playerClient(gatewayId, token) {
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) fail("Acerca tu tarjeta nuevamente.", 403);
    const access = db.prepare("SELECT * FROM loyalty_player_access WHERE gateway_id=? AND token_hash=? AND expires_ms>=?").get(gatewayId, accessHash(token), Date.now());
    if (!access) fail("Sesión de puntos vencida.", 403);
    assertClientCardEnabled(access.client_id, access.card_uid);
    const machine = db.prepare("SELECT id FROM machines WHERE gateway_id=? AND status='connected'").get(gatewayId);
    if (!machine || db.prepare("SELECT 1 FROM machine_sessions WHERE machine_id=? AND status='active'").get(machine.id)) fail("Máquina en uso.", 409);
    if (db.prepare("SELECT 1 FROM machine_sessions WHERE client_id=? AND status='active'").get(access.client_id)) fail("Finaliza tu sesión para continuar.", 409);
    return access.client_id;
}
export function playerLoyalty(gatewayId, token) {
    const clientId = playerClient(gatewayId, token);
    return {
        summary: pointSummary(clientId),
        catalog: rewardCatalog().map(({
            id,
            name,
            description,
            kind,
            points,
            stock,
            image_data,
            courtesy_cents
        }) => ({
            id,
            name,
            description,
            kind,
            points,
            stock,
            image_data,
            courtesy_cents
        })),
        messages: (() => {
            const today = openDate();
            if (!today) return [];
            return db.prepare(`SELECT m.subject,m.body,c.starts_on,c.ends_on,c.starts_time,c.ends_time FROM marketing_messages m JOIN marketing_campaigns c ON c.id=m.campaign_id
                WHERE m.channel='internal' AND m.status='ready' AND c.status='active' AND ? BETWEEN c.starts_on AND c.ends_on
                AND (NOT EXISTS(SELECT 1 FROM marketing_campaign_segments s WHERE s.campaign_id=c.id) OR EXISTS(SELECT 1 FROM marketing_campaign_segments s JOIN crm_segment_members a ON a.segment_id=s.segment_id WHERE s.campaign_id=c.id AND a.client_id=?))
                AND (m.rule_id IS NULL OR (EXISTS(SELECT 1 FROM marketing_campaign_rules r WHERE r.campaign_id=c.id AND r.rule_id=m.rule_id) AND EXISTS(SELECT 1 FROM rule_evaluation_audit a WHERE a.rule_id=m.rule_id AND a.client_id=? AND a.business_date BETWEEN c.starts_on AND c.ends_on AND json_extract(a.result_json,'$.matched')=1
                    AND (json_type(a.result_json,'$.marketing_campaign_ids') IS NULL OR EXISTS(SELECT 1 FROM json_each(a.result_json,'$.marketing_campaign_ids') WHERE value=c.id))))) ORDER BY m.id DESC LIMIT 10`)
                .all(today, clientId, clientId)
                .filter(row => campaignEventClock(row, today))
                .map(({ subject, body }) => ({ subject, body }));
        })(),
        history: db.prepare("SELECT folio,reward_name,kind,points_units, status,business_date FROM loyalty_redemptions WHERE client_id=? ORDER BY id DESC LIMIT 20").all(clientId).map(row => ({
            ...row,
            points: points(row.points_units)
        }))
    };
}
export function redeemPoints({
    clientId,
    rewardId,
    expectedPoints,
    expectedCourtesyCents = 0,
    requestKey,
    gatewayId = null
}) {
    if (!keyOk(requestKey)) fail("Solicitud de canje inválida.");
    return transaction(() => {
        const prior = db.prepare("SELECT * FROM loyalty_redemptions WHERE client_id=? AND request_key=?").get(clientId, requestKey);
        if (prior) {
            if ((prior.reward_id ?? "courtesy") !== rewardId || points(prior.points_units) !== expectedPoints || prior.courtesy_cents !== expectedCourtesyCents) fail("La solicitud corresponde a otro canje.", 409);
            return prior;
        }
        const businessDate = requiredDate();
        if (db.prepare("SELECT 1 FROM machine_sessions WHERE client_id=? AND status='active'").get(clientId)) fail("Finaliza tu sesión antes de canjear puntos.", 409);
        if (db.prepare("SELECT 1 FROM financial_recoveries WHERE client_id=? AND status<>'completed'").get(clientId)) fail("Hay fondos pendientes de conciliación.", 409);
        const reward = rewardCatalog().find(item => item.id === rewardId);
        if (!reward || reward.points !== expectedPoints || (reward.courtesy_cents ?? 0) !== expectedCourtesyCents) fail("La recompensa cambió o se agotó. Consulta nuevamente.", 409);
        const required = reward.points * POINT_SCALE;
        const lots = db.prepare("SELECT * FROM loyalty_movements WHERE client_id=? AND remaining_units>0 AND (expires_on IS NULL OR expires_on>=?) ORDER BY expires_on IS NULL,expires_on,id").all(clientId, businessDate);
        if (lots.reduce((sum, lot) => sum + lot.remaining_units, 0) < required) fail("Puntos insuficientes.", 409);
        const courtesy = reward.kind === "courtesy" ? reward.courtesy_cents : 0;
        if (courtesy) assertOperationReady(businessDate);
        const id = Number(db.prepare(`INSERT INTO loyalty_redemptions(folio,client_id,request_key,reward_id,reward_name,kind,points_units,courtesy_cents,status,business_date,gateway_id,delivered_at)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(`CANJE-${randomUUID().toUpperCase()}`, clientId, requestKey, rewardId === "courtesy" ? null : rewardId, reward.name, reward.kind, required, courtesy, courtesy ? "delivered" : "pending", businessDate, gatewayId, courtesy ? new Date().toISOString() : null).lastInsertRowid);
        let remaining = required;
        for (const lot of lots) {
            const used = Math.min(remaining, lot.remaining_units);
            db.prepare("UPDATE loyalty_movements SET remaining_units=remaining_units-? WHERE id=?").run(used, lot.id);
            db.prepare("INSERT INTO loyalty_redemption_allocations VALUES(?,?,?)").run(id, lot.id, used);
            remaining -= used;
            if (!remaining) break;
        }
        db.prepare("INSERT INTO loyalty_movements(client_id,event_key,source,points_units,business_date,description) VALUES(?,?,?,?,?,?)").run(clientId, `redemption:${id}`, "redemption", -required, businessDate, reward.name);
        if (courtesy) {
            const client = db.prepare("SELECT * FROM clients WHERE id=?").get(clientId);
            const after = (cents(client.courtesy_balance) + courtesy) / 100;
            const stamp = getCurrentDateTime();
            db.prepare("UPDATE clients SET courtesy_balance=?,updated_date=?,updated_time=?,updated_at=? WHERE id=?").run(after, stamp.date, stamp.time, stamp.timestamp, clientId);
            walletTransactions.create({
                client_id: clientId,
                transaction_type: "adjustment_credit",
                wallet_type: "courtesy",
                amount: courtesy / 100,
                balance_before: client.balance,
                balance_after: client.balance,
                promotion_balance_before: client.promotion_balance,
                promotion_balance_after: client.promotion_balance,
                promotion_withdrawable_balance_before: client.promotion_withdrawable_balance,
                promotion_withdrawable_balance_after: client.promotion_withdrawable_balance,
                courtesy_balance_before: client.courtesy_balance,
                courtesy_balance_after: after,
                status: "completed",
                reference: `LOYALTY_REDEMPTION:${id}`,
                description: "Canje de puntos por cortesía"
            });
        } else if (!db.prepare("UPDATE loyalty_rewards SET stock=stock-1 WHERE id=? AND stock>0").run(rewardId).changes) fail("Recompensa agotada.", 409);
        return db.prepare("SELECT * FROM loyalty_redemptions WHERE id=?").get(id);
    });
}
export function redeemPlayerPoints(gatewayId, token, input) {
    return transaction(() => redeemPoints({
        ...input,
        clientId: playerClient(gatewayId, token),
        gatewayId
    }));
}
export function fulfillRedemption(id, actorId) {
    const result = db.prepare("UPDATE loyalty_redemptions SET status='delivered', delivered_by=?, delivered_at=? WHERE id=? AND status='pending'").run(actorId, new Date().toISOString(), id);
    if (!result.changes) fail("Canje no disponible para entrega.", 409);
}
