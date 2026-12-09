import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { insert } from "./helpers.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-qa-integral-"));
process.env.CASINO_DB_PATH = path.join(dir, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_TEST_NOW = "2026-11-30T22:00:00Z";
process.env.SALES_REQUIRE_IDEMPOTENCY = "0";
process.env.JWT_SECRET = "test-secret-for-integral-qa-matrix-32ch";

const { default: db } = await import("../src/database/db.js");
const { default: app } = await import("../src/app.js");
const { saveCampaign: saveCampaignReal, listCampaigns } = await import("../src/loyalty/campaigns.service.js");
const {
    listRaffleTickets,
    getRaffleTicket,
    reverseRaffleSale,
} = await import("../src/loyalty/campaignRaffle.service.js");
const { raffleTicketPaper, streamRaffleTicketPdf } = await import("../src/loyalty/raffleTicketPdf.service.js");
const { default: rulesRepository } = await import("../src/repositories/rules.repository.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { dispatchPendingRuleEvents } = await import("../src/rules/ruleEvents.service.js");
const bcrypt = (await import("bcryptjs")).default;

const stamp = {
    created_date: "2026-11-30",
    created_time: "10:00:00",
    updated_date: "2026-11-30",
    updated_time: "10:00:00",
};
const date = "2026-11-30";
const passwordHash = bcrypt.hashSync("ClaveIntegralQA2026!", 4);
const adminId = insert(db, "users", { username: "admin-qa", password: passwordHash, role: "admin", ...stamp });
const superadminId = insert(db, "users", { username: "super-qa", password: passwordHash, role: "superadmin", ...stamp });
const dayId = insert(db, "business_days", {
    business_date: date,
    opening_time: "10:00:00",
    status: "open",
    opened_by_user_id: adminId,
    ...stamp,
});
const cashierId = insert(db, "cashier_sessions", {
    business_day_id: dayId,
    user_id: adminId,
    opening_time: "10:00:00",
    status: "open",
    ...stamp,
});
const clientId = insert(db, "clients", {
    nombre: "ANA",
    primer_apellido: "INTEGRAL",
    segundo_apellido: "QA",
    celular: "5511223344",
    curp: "ANAINTQA900101HDF01",
    nacimiento: "1990-01-01",
    genero: "F",
    registro: date,
    hora: "10:00:00",
    card_uid: "A1B2C3D4",
    ...stamp,
});

function saveCampaign(input, actor = adminId, id = null) {
    const saved = saveCampaignReal(input, actor, id);
    if (id === null) {
        db.prepare("UPDATE marketing_campaigns SET created_at=? WHERE id=?").run("2026-11-30T21:00:00Z", saved);
        db.prepare("UPDATE campaign_raffles SET configured_at=? WHERE campaign_id=?").run("2026-11-30T21:00:00Z", saved);
    }
    return saved;
}

const server = app.listen(0, "127.0.0.1");
await new Promise((resolve) => server.once("listening", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

async function login(username) {
    const response = await fetch(`${baseUrl}/api/auth/signin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password: "ClaveIntegralQA2026!" }),
    });
    assert.equal(response.status, 200);
    const cookie = response.headers
        .getSetCookie()
        .map((item) => item.split(";")[0])
        .filter((item) => item.startsWith("cw_session=") && item.length > "cw_session=".length)
        .at(-1);
    const body = await response.json();
    return { cookie, csrfToken: body.csrfToken };
}

after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

test("QA-INT-01: promocion plantilla en borrador adquiere vigencia y estado al guardar campana, bloquea cambio directo y revierte al desvincular sin uso", async () => {
    const adminSession = await login("admin-qa");
    const createRes = await fetch(`${baseUrl}/api/promotions`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: adminSession.cookie,
            "X-CSRF-Token": adminSession.csrfToken,
        },
        body: JSON.stringify({
            name: "PLANTILLA BORRADOR QA",
            amount: 100,
            description: "Promoción plantilla para campaña",
            template_only: true,
        }),
    });
    const createBody = await createRes.json();
    assert.equal(createRes.status, 201, JSON.stringify(createBody));
    const promo = createBody.data.promotion;
    assert.equal(promo.status, "draft");
    assert.equal(promo.valid_from_date, "9999-12-31");
    assert.equal(promo.valid_until_date, "9999-12-31");

    // Reautenticar para probar PATCH /catalog-status
    const reauthRes = await fetch(`${baseUrl}/api/auth/reauthenticate`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: adminSession.cookie,
            "X-CSRF-Token": adminSession.csrfToken,
        },
        body: JSON.stringify({ adminPassword: "ClaveIntegralQA2026!" }),
    });
    assert.equal(reauthRes.status, 200);

    // Cambio directo de estado en catálogo debe bloquearse para plantilla sin campaña
    const directToggle = await fetch(`${baseUrl}/api/promotions/${promo.id}/catalog-status`, {
        method: "PATCH",
        headers: {
            "Content-Type": "application/json",
            Cookie: adminSession.cookie,
            "X-CSRF-Token": adminSession.csrfToken,
        },
        body: JSON.stringify({ status: "active" }),
    });
    assert.equal(directToggle.status, 409);

    // Al vincular y guardar la campaña, adquiere vigencia, horario, modalidad y estado
    const campaignId = saveCampaign({
        name: "CAMPANA PLANTILLA QA",
        objective: "Activar plantilla desde campaña",
        starts_on: date,
        ends_on: date,
        starts_time: "17:00",
        ends_time: "18:00",
        budget_cents: null,
        status: "active",
        segments: [],
        rules: [],
        promotions: [promo.id],
        promotion_delivery_mode: "rule_automatic",
        promotion_auto_activate: 1,
        promotion_forfeit_winnings: 0,
        raffle: null,
    });
    const synced = db.prepare("SELECT * FROM promotions WHERE id=?").get(promo.id);
    assert.equal(synced.status, "active");
    assert.equal(synced.valid_from_date, date);
    assert.equal(synced.valid_until_date, date);
    assert.equal(synced.valid_from_time, "17:00:00");
    assert.equal(synced.valid_until_time, "18:00:00");
    assert.equal(synced.delivery_mode, "rule_automatic");
    assert.equal(synced.auto_activate, 1);
    assert.equal(synced.forfeit_winnings_on_expiration, 0);

    // Cambio directo desde catálogo sigue bloqueado mientras la administra una campaña
    const managedToggle = await fetch(`${baseUrl}/api/promotions/${promo.id}/catalog-status`, {
        method: "PATCH",
        headers: {
            "Content-Type": "application/json",
            Cookie: adminSession.cookie,
            "X-CSRF-Token": adminSession.csrfToken,
        },
        body: JSON.stringify({ status: "inactive" }),
    });
    assert.equal(managedToggle.status, 409);

    // Al desvincular una promoción sin entregas, vuelve a plantilla en borrador
    saveCampaign(
        {
            name: "CAMPANA PLANTILLA QA",
            objective: "Desvincular plantilla sin uso",
            starts_on: date,
            ends_on: date,
            starts_time: "17:00",
            ends_time: "18:00",
            budget_cents: null,
            status: "active",
            segments: [],
            rules: [],
            promotions: [],
            promotion_delivery_mode: "rule_automatic",
            promotion_auto_activate: 1,
            promotion_forfeit_winnings: 0,
            raffle: null,
        },
        adminId,
        campaignId,
    );
    const reverted = db.prepare("SELECT * FROM promotions WHERE id=?").get(promo.id);
    assert.equal(reverted.status, "draft");
    assert.equal(reverted.valid_from_date, "9999-12-31");
    assert.equal(reverted.valid_until_date, "9999-12-31");
});

test("QA-INT-02: mas de 1000 folios sin limite, PDF de 250 folios, anulacion parcial multi-ticket y busqueda/impresion HTTP por RFID", async () => {
    const raffleRule = rulesRepository.create(
        validateRuleInput(
            {
                name: "REGLA SIN LIMITE >1000 FOLIOS",
                rule_type: "category",
                event: "deposit_created",
                analysis_scope: "campaign",
                recurrence: "per_threshold",
                threshold_parameter: "total_deposits",
                threshold_amount: 100,
                max_grants: null,
                conditions: [{ parameter: "total_deposits", operator: ">=", value: 100 }],
                actions: [],
            },
            { allowLegacyPromotion: false },
        ),
    );
    const promo = insert(db, "promotions", {
        name: "PROMO SIMULTANEA QA",
        amount: 50,
        status: "draft",
        valid_from_date: "9999-12-31",
        valid_until_date: "9999-12-31",
        auto_activate: 0,
        ...stamp,
    });
    const campaignId = saveCampaign({
        name: "SORTEO MASIVO QA",
        objective: "Validar >1000 folios, PDF, anulacion y RFID",
        starts_on: date,
        ends_on: date,
        starts_time: "17:00",
        ends_time: "18:00",
        budget_cents: null,
        status: "active",
        segments: [],
        rules: [raffleRule.id],
        promotions: [promo],
        promotion_delivery_mode: "rule_automatic",
        promotion_auto_activate: 1,
        promotion_forfeit_winnings: 1,
        raffle: {
            rule_id: raffleRule.id,
            claim_until: "2026-12-01T23:00:00-06:00",
            draws: [{ at: "2026-11-30T18:30:00-06:00", prizeCents: 1000000 }],
            terms: "Prueba >1000 folios",
            eligibility_text: "Todos los clientes",
        },
    });

    // Depósito 1: $105,000 -> 1,050 folios (5 tickets: 250, 250, 250, 250, 50)
    const sale1 = insert(db, "sales", {
        business_day_id: dayId,
        cashier_session_id: cashierId,
        user_id: adminId,
        client_id: clientId,
        nombre: "ANA",
        card_uid: "A1B2C3D4",
        business_date: date,
        client_register_date: date,
        client_birth_date: "1990-01-01",
        client_gender: "F",
        usuario: "admin-qa",
        fecha_real: date,
        hora_real: "17:05:00",
        efectivo: 105000,
        status: "active",
        ...stamp,
    });
    // Depósito 2: $20,000 -> 200 folios adicionales (total 1,250 folios)
    const sale2 = insert(db, "sales", {
        business_day_id: dayId,
        cashier_session_id: cashierId,
        user_id: adminId,
        client_id: clientId,
        nombre: "ANA",
        card_uid: "A1B2C3D4",
        business_date: date,
        client_register_date: date,
        client_birth_date: "1990-01-01",
        client_gender: "F",
        usuario: "admin-qa",
        fecha_real: date,
        hora_real: "17:10:00",
        efectivo: 20000,
        status: "active",
        ...stamp,
    });
    db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE subject_type='sale' AND subject_id=?").run(`${date}T17:05:00-06:00`, sale1);
    db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE subject_type='sale' AND subject_id=?").run(`${date}T17:10:00-06:00`, sale2);

    // Despacho concurrente / repetido no duplica folios
    dispatchPendingRuleEvents();
    dispatchPendingRuleEvents();

    const tickets = listRaffleTickets(campaignId, clientId);
    const totalFolios = tickets.reduce((sum, t) => sum + t.folios, 0);
    assert.equal(totalFolios, 1250);
    assert.equal(tickets.length, 6); // 4*250 + 50 + 200

    // Renderizar PDF real de un ticket de 250 folios
    const fullTicketRow = tickets.find((t) => t.folios === 250);
    assert.ok(fullTicketRow);
    const fullTicket = getRaffleTicket(fullTicketRow.id);
    assert.equal(fullTicket.folios.length, 250);
    const out = new PassThrough();
    const chunks = [];
    out.on("data", (chunk) => chunks.push(chunk));
    await streamRaffleTicketPdf(fullTicket, out);
    const pdfBuf = Buffer.concat(chunks);
    assert.ok(pdfBuf.subarray(0, 5).toString("latin1") === "%PDF-");

    // Flujo HTTP: búsqueda por RFID -> cliente lealtad -> tickets de campaña -> PDF (admin 200, superadmin 403)
    const adminSession = await login("admin-qa");
    const superSession = await login("super-qa");

    const rfidRes = await fetch(`${baseUrl}/api/rfid/A1B2C3D4`, {
        headers: { Cookie: adminSession.cookie },
    });
    assert.equal(rfidRes.status, 200);
    const rfidClient = await rfidRes.json();
    const resolvedClientId = rfidClient.data?.client?.id;
    assert.equal(resolvedClientId, clientId);

    const loyaltyRes = await fetch(`${baseUrl}/api/loyalty/clients/${resolvedClientId}`, {
        headers: { Cookie: adminSession.cookie },
    });
    assert.equal(loyaltyRes.status, 200);
    const loyaltyData = (await loyaltyRes.json()).data;
    assert.ok(loyaltyData.raffleTickets.length >= 6);

    const listRes = await fetch(`${baseUrl}/api/loyalty/campaigns/${campaignId}/raffle-tickets?clientId=${clientId}`, {
        headers: { Cookie: adminSession.cookie },
    });
    assert.equal(listRes.status, 200);
    assert.equal((await listRes.json()).data.length, 6);

    const pdfRes = await fetch(`${baseUrl}/api/loyalty/raffle-tickets/${fullTicketRow.id}/pdf`, {
        headers: { Cookie: adminSession.cookie },
    });
    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers.get("content-type") || "", /application\/pdf/);
    const httpPdf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(httpPdf.subarray(0, 5).toString("latin1"), "%PDF-");

    const forbiddenPdf = await fetch(`${baseUrl}/api/loyalty/raffle-tickets/${fullTicketRow.id}/pdf`, {
        headers: { Cookie: superSession.cookie },
    });
    assert.equal(forbiddenPdf.status, 403);

    // Anulación de sale2 ($20,000 -> 200 folios) conserva números originales y marca anulados en reimpresión
    const beforeReprint = getRaffleTicket(tickets[0].id);
    db.transaction(() => {
        db.prepare("UPDATE sales SET status='cancelled' WHERE id=?").run(sale2);
        reverseRaffleSale(sale2);
    }).immediate();
    const afterCancel = listRaffleTickets(campaignId, clientId);
    assert.equal(afterCancel.reduce((sum, t) => sum + t.valid_folios, 0), 1050);
    const voidedTicket = getRaffleTicket(tickets[0].id);
    assert.deepEqual(voidedTicket.folios, beforeReprint.folios);
    assert.equal(voidedTicket.voidedFolios.length, 200);
    const voidPaper = raffleTicketPaper(voidedTicket);
    assert.match(voidPaper.statusBanner, /TICKET ANULADO/);
});

test("QA-INT-03: despacho diferido despues del primer sorteo tambien bloquea emision para sesiones SAS (coin_in)", () => {
    const savedNow = process.env.CASINO_TEST_NOW;
    try {
        const gatewayId = insert(db, "gateways", {
            device_id: "gw-qa-int-03",
            name: "GW QA INT 03",
            authorization_status: "authorized",
            connection_status: "online",
            ...stamp,
        });
        const machineId = insert(db, "machines", {
            gateway_id: gatewayId,
            machine_code: "M-QA-03",
            status: "connected",
            denomination: 0.05,
            ...stamp,
        });
        const coinRule = rulesRepository.create(
            validateRuleInput(
                {
                    name: "REGLA COIN IN DIFERIDO QA",
                    rule_type: "category",
                    event: "machine_session_completed",
                    analysis_scope: "campaign",
                    recurrence: "per_threshold",
                    threshold_parameter: "coin_in",
                    threshold_amount: 200,
                    max_grants: null,
                    conditions: [{ parameter: "coin_in", operator: ">=", value: 200 }],
                    actions: [],
                },
                { allowLegacyPromotion: false },
            ),
        );
        const campaignId = saveCampaign({
            name: "SORTEO COIN IN DIFERIDO",
            objective: "Verificar despacho diferido tras inicio de sorteo en sesiones SAS",
            starts_on: date,
            ends_on: date,
            starts_time: "17:00",
            ends_time: "18:00",
            budget_cents: null,
            status: "active",
            segments: [],
            rules: [coinRule.id],
            promotions: [],
            promotion_delivery_mode: "rule_automatic",
            promotion_auto_activate: 1,
            promotion_forfeit_winnings: 1,
            raffle: {
                rule_id: coinRule.id,
                claim_until: "2026-12-01T23:00:00-06:00",
                draws: [{ at: "2026-11-30T18:30:00-06:00", prizeCents: 300000 }],
                terms: "Prueba diferida SAS",
                eligibility_text: "Jugadores",
            },
        });
        const sessionId = insert(db, "machine_sessions", {
            machine_id: machineId,
            client_id: clientId,
            business_date: date,
            status: "active",
            denomination: 0.05,
            started_date: date,
            started_time: "17:00:00",
            coin_in_amount: 600,
            machine_win: 200,
            balance_machine_win: 200,
            balance_coin_in_amount: 600,
            ...stamp,
        });
        db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=?").run(sessionId);
        db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE subject_type='machine_session' AND subject_id=?")
            .run(`${date}T17:45:00-06:00`, sessionId);

        // Reloj de despacho ya rebasó el inicio del primer sorteo (18:35 local = 2026-12-01T00:35:00Z)
        process.env.CASINO_TEST_NOW = "2026-12-01T00:35:00Z";
        dispatchPendingRuleEvents();

        assert.equal(listRaffleTickets(campaignId).length, 0);
        const summary = listCampaigns().find((c) => c.id === campaignId);
        assert.equal(summary.results.raffle_review_events, 1);
        const action = summary.results.latest_automation.actions.find((a) => a.action_type === "raffle");
        assert.equal(action.executed, false);
        assert.equal(action.reason, "RAFFLE_DRAW_ALREADY_STARTED");
        assert.equal(action.requires_review, true);
    } finally {
        process.env.CASINO_TEST_NOW = savedNow;
    }
});
