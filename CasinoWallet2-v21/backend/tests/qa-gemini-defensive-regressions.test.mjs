import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { insert } from "./helpers.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-qa-defensive-"));
process.env.CASINO_DB_PATH = path.join(dir, "test.sqlite");
process.env.CASINO_FINANCIAL_TEST = "1";
process.env.CASINO_TEST_NOW = "2026-11-30T18:00:00Z";
process.env.SALES_REQUIRE_IDEMPOTENCY = "0";
process.env.JWT_SECRET = "test-secret-for-defensive-regressions-32chars";

const { default: db } = await import("../src/database/db.js");
const { calculateCampaignDeadline, calculateCampaignStart } = await import("../src/promotions/promotionValidity.service.js");
const { campaignHasStarted, campaignAllowsNewFunds } = await import("../src/promotions/promotionCampaign.service.js");
const { campaignEventClock } = await import("../src/loyalty/campaignPolicy.service.js");
const { saveCampaign, listCampaigns, awardRulePoints } = await import("../src/loyalty/campaigns.service.js");
const {
    raffleResults,
    reverseRaffleSale,
    saveRaffleConfig,
    getRaffleConfig,
    listRaffleTickets,
    getRaffleTicket,
    resolveRaffleWindow,
    evaluateRaffleSchedule,
} = await import("../src/loyalty/campaignRaffle.service.js");
const { raffleTicketPaper } = await import("../src/loyalty/raffleTicketPdf.service.js");
const { cancelPromotionAssignment } = await import("../src/promotions/promotionCancellation.service.js");
const { cancelSaleById } = await import("../src/controllers/sales.controller.js");
const { checkRolesExisted } = await import("../src/middlewares/verifySignup.js");
const { updateRuleStatus, deleteRule } = await import("../src/controllers/rules.controller.js");
const { default: gatewayService } = await import("../src/gateway/gateway.service.js");
const { default: gatewayCommandsService } = await import("../src/gateway/gatewayCommands.service.js");
const { default: machineSessionsRepository } = await import("../src/gateway/machineSessions.repository.js");
const { default: rulesRepository } = await import("../src/repositories/rules.repository.js");
const { validateRuleInput } = await import("../src/rules/ruleInput.js");
const { extractReportProjection } = await import("../src/audit/auditReportProjection.js");
const { getClientPromotions } = await import("../src/promotions/clientPromotions.controller.js");
const { dispatchPendingRuleEvents } = await import("../src/rules/ruleEvents.service.js");

const stamp = {
    created_date: "2026-11-30",
    created_time: "10:00:00",
    updated_date: "2026-11-30",
    updated_time: "10:00:00",
};
const admin = insert(db, "users", { username: "admin-def", password: "fixture", role: "admin", ...stamp });
const dayId = insert(db, "business_days", {
    business_date: "2026-11-30",
    opening_time: "10:00:00",
    status: "open",
    opened_by_user_id: admin,
    ...stamp,
});
const cashierId = insert(db, "cashier_sessions", {
    business_day_id: dayId,
    user_id: admin,
    opening_time: "10:00:00",
    status: "open",
    ...stamp,
});

let seq = 0;
const makeClient = () => {
    seq += 1;
    return insert(db, "clients", {
        nombre: "CLIENTE",
        primer_apellido: `DEF${seq}`,
        celular: `5500000${seq}`,
        curp: `DEFENSE00000${seq}`,
        nacimiento: "1991-04-12",
        genero: "M",
        registro: "2026-11-30",
        hora: "10:00:00",
        card_uid: `AA0000${String(seq).padStart(2, "0")}`,
        balance: 500,
        promotion_balance: 0,
        promotion_withdrawable_balance: 0,
        courtesy_balance: 0,
        ...stamp,
    });
};

const mockRes = () => {
    const out = { statusCode: 200, body: null };
    return {
        out,
        status(code) { out.statusCode = code; return this; },
        json(payload) { out.body = payload; return this; },
    };
};

after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

test("CRITICO-1 / ALTO-1: calculateCampaignDeadline y campaignEventClock respetan ventanas diurnas, madrugada y campanas multidia", () => {
    // Ventana diurna 10:00-18:00 abierta tarde a las 19:00 NO se extiende +24h
    assert.deepEqual(
        calculateCampaignDeadline({
            campaign: { valid_from_time: "10:00:00", valid_until_time: "18:00:00" },
            businessDay: { business_date: "2026-05-01", created_date: "2026-05-01", created_time: "19:00:00" },
        }),
        { date: "2026-05-01", time: "18:00:00" },
    );

    // Ventana nocturna 22:00-03:00 abierta temprano 00:30 mismo dia NO vence a las 03:00 del mismo dia
    assert.deepEqual(
        calculateCampaignDeadline({
            campaign: { valid_from_time: "22:00:00", valid_until_time: "03:00:00" },
            businessDay: { business_date: "2026-05-01", created_date: "2026-05-01", created_time: "00:30:00" },
        }),
        { date: "2026-05-02", time: "03:00:00" },
    );

    // Ventana nocturna 22:00-03:00 abierta ya en madrugada del dia siguiente (created_date > business_date)
    assert.deepEqual(
        calculateCampaignDeadline({
            campaign: { valid_from_time: "22:00:00", valid_until_time: "03:00:00" },
            businessDay: { business_date: "2026-05-01", created_date: "2026-05-02", created_time: "01:00:00" },
        }),
        { date: "2026-05-02", time: "03:00:00" },
    );

    // campaignHasStarted no bloquea jornada abierta pasada la medianoche en ventana nocturna
    db.prepare("UPDATE business_days SET status='closed'").run();
    const overnightDayId = insert(db, "business_days", {
        business_date: "2026-12-01",
        opening_time: "01:00:00",
        status: "open",
        opened_by_user_id: admin,
        created_date: "2026-12-02",
        created_time: "01:00:00",
        updated_date: "2026-12-02",
        updated_time: "01:00:00",
    });
    assert.equal(
        campaignHasStarted(
            { valid_from_date: "2026-12-01", valid_from_time: "22:00:00", valid_until_time: "03:00:00" },
            { date: "2026-12-02", time: "01:30:00" },
        ),
        true,
    );

    // Campana multidia: dia intermedio acepta evento a las 12:00 (extremos continuos coherentes con PDF y promociones)
    const nov2DayId = insert(db, "business_days", {
        business_date: "2026-11-02",
        opening_time: "10:00:00",
        status: "closed",
        opened_by_user_id: admin,
        created_date: "2026-11-02",
        created_time: "10:00:00",
        updated_date: "2026-11-02",
        updated_time: "10:00:00",
    });
    const multiDay = {
        starts_on: "2026-11-01",
        ends_on: "2026-11-05",
        starts_time: "18:00:00",
        ends_time: "03:00:00",
    };
    assert.equal(campaignEventClock(multiDay, "2026-11-02", "2026-11-02T12:00:00-06:00"), true);

    // Restaurar jornada abierta original sin dejar dias futuros que afecten pruebas posteriores
    db.prepare("DELETE FROM business_days WHERE id IN (?, ?)").run(overnightDayId, nov2DayId);
    db.prepare("UPDATE business_days SET status='open' WHERE id=?").run(dayId);
});

test("CRITICO-4: awardRulePoints respeta once_per_period en campanas multidia sin re-otorgar cada dia", () => {
    const cid = makeClient();
    const rule = rulesRepository.create(
        validateRuleInput({
            name: "PUNTOS UNICOS CAMPANA",
            rule_type: "category",
            event: "deposit_created",
            analysis_scope: "campaign",
            recurrence: "once_per_period",
            conditions: [{ parameter: "deposit_amount", operator: ">=", value: 50 }],
            actions: [{ action_type: "award_points", action_value: "25" }],
        }),
    );
    const campaignId = saveCampaign(
        {
            name: "CAMPANA PUNTOS MULTIDIA",
            objective: "Entrega unica en todo el periodo",
            starts_on: "2026-11-28",
            ends_on: "2026-12-05",
            budget_cents: null,
            status: "active",
            segments: [],
            rules: [rule.id],
            promotions: [],
        },
        admin,
    );
    const action = rule.actions[0];
    const day1 = awardRulePoints({
        rule,
        action,
        clientId: cid,
        sourceEvent: { event_key: "sale:day1", business_date: "2026-11-30", occurred_at: "2026-11-30T12:00:00-06:00" },
        window: { scope: "campaign", startDate: "2026-11-28", endDate: "2026-11-30", creationCutoff: null },
        context: { root_event_key: "sale:day1" },
        campaignId,
    });
    assert.equal(day1.executed, true);
    assert.equal(day1.points, 25);

    // Dia siguiente dentro de la misma campana: window.endDate avanza pero NO debe otorgar nuevamente
    const day2 = awardRulePoints({
        rule,
        action,
        clientId: cid,
        sourceEvent: { event_key: "sale:day2", business_date: "2026-12-01", occurred_at: "2026-12-01T12:00:00-06:00" },
        window: { scope: "campaign", startDate: "2026-11-28", endDate: "2026-12-01", creationCutoff: null },
        context: { root_event_key: "sale:day2" },
        campaignId,
    });
    assert.equal(day2.executed, false);
    assert.equal(day2.reason, "ALREADY_GRANTED");
});

test("ALTO-4 / MEDIO-1: initializeDatabase no abre escritura ni DDL en base vigente y auditStore no importa migraciones", async () => {
    const { needsV20Migration } = await import("../src/database/migrations/v20.js");
    assert.equal(needsV20Migration(db), false);
    const auditStoreSource = fs.readFileSync(new URL("../src/audit/auditStore.service.js", import.meta.url), "utf8");
    assert.doesNotMatch(auditStoreSource, /migrateAuditPublicationQueue/);
});

test("ALTO-3: cancelSaleById bloquea cancelacion con sesion activa o carga AFT pendiente", () => {
    const cid = makeClient();
    const gw = insert(db, "gateways", {
        device_id: "gw-cancel-test",
        name: "GW CANCEL",
        authorization_status: "authorized",
        connection_status: "online",
        ...stamp,
    });
    const machine = insert(db, "machines", {
        gateway_id: gw,
        machine_code: "M-CANCEL",
        status: "connected",
        denomination: 0.05,
        ...stamp,
    });
    const saleId = insert(db, "sales", {
        business_day_id: dayId,
        cashier_session_id: cashierId,
        user_id: admin,
        client_id: cid,
        nombre: "CLIENTE",
        card_uid: "AA000001",
        business_date: "2026-11-30",
        client_register_date: "2026-11-30",
        client_birth_date: "1991-04-12",
        client_gender: "M",
        usuario: "admin-def",
        fecha_real: "2026-11-30",
        hora_real: "12:00:00",
        efectivo: 100,
        status: "active",
        ...stamp,
    });
    const activeSessionId = insert(db, "machine_sessions", {
        machine_id: machine,
        client_id: cid,
        business_date: "2026-11-30",
        status: "active",
        denomination: 0.05,
        started_date: "2026-11-30",
        started_time: "12:05:00",
        ...stamp,
    });

    const res1 = mockRes();
    cancelSaleById(
        {
            params: { id: String(saleId) },
            body: {
                cancelled_date: "2026-11-30",
                cancelled_time: "12:06:00",
                cancellation_reason: "Prueba sesion activa",
            },
            user: { id: admin, role: "admin" },
        },
        res1,
    );
    assert.equal(res1.out.statusCode, 409);

    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=?").run(activeSessionId);
    insert(db, "machine_fund_loads", {
        machine_session_id: activeSessionId,
        client_id: cid,
        machine_id: machine,
        gateway_id: gw,
        requested_amount: 50,
        balance_amount: 50,
        status: "pending",
        requested_date: "2026-11-30",
        requested_time: "12:07:00",
        ...stamp,
    });
    const res2 = mockRes();
    cancelSaleById(
        {
            params: { id: String(saleId) },
            body: {
                cancelled_date: "2026-11-30",
                cancelled_time: "12:08:00",
                cancellation_reason: "Prueba carga pendiente",
            },
            user: { id: admin, role: "admin" },
        },
        res2,
    );
    assert.equal(res2.out.statusCode, 409);
});

test("ALTO-6a / ALTO-8b / MEDIO-3: updateGatewayMachineStatus actualiza machines.status, redondeo *_used y failCommand libera promotion_locked_loads", () => {
    const gw = insert(db, "gateways", {
        device_id: "gw-status-test",
        name: "GW STATUS",
        authorization_status: "authorized",
        connection_status: "online",
        ...stamp,
    });
    const machine = insert(db, "machines", {
        gateway_id: gw,
        machine_code: "M-STAT",
        status: "connected",
        denomination: 0.05,
        ...stamp,
    });
    const updated = gatewayService.updateGatewayMachineStatus(gw, { status: "maintenance" }, admin);
    assert.equal(updated.status, "maintenance");
    assert.equal(db.prepare("SELECT status FROM machines WHERE id=?").pluck().get(machine), "maintenance");

    // Redondeo sin deriva flotante IEEE-754 en machine_sessions.*_used
    const cid = makeClient();
    const session = insert(db, "machine_sessions", {
        machine_id: machine,
        client_id: cid,
        business_date: "2026-11-30",
        status: "active",
        denomination: 0.05,
        started_date: "2026-11-30",
        started_time: "12:00:00",
        balance_used: 0.1,
        ...stamp,
    });
    machineSessionsRepository.incrementUsedFunds({ id: session, balance_used: 0.2 });
    assert.equal(db.prepare("SELECT balance_used FROM machine_sessions WHERE id=?").pluck().get(session), 0.3);

    // failCommand sobre SAS_CREDIT_TRANSFER pendiente libera promotion_locked_loads reservado
    const promo = insert(db, "promotions", {
        name: "PROMO LOCKED FAIL",
        amount: 50,
        status: "active",
        auto_activate: 0,
        valid_from_date: "2026-11-30",
        valid_until_date: "2026-11-30",
        ...stamp,
    });
    const cp = insert(db, "client_promotions", {
        client_id: cid,
        promotion_id: promo,
        granted_amount: 50,
        remaining_amount: 0,
        locked_winnings_amount: 40,
        winnings_status: "locked",
        replay_policy_version: 1,
        status: "active",
        assigned_date: "2026-11-30",
        assigned_time: "10:00:00",
        valid_from_date: "2026-11-30",
        valid_from_time: "00:00:00",
        ...stamp,
    });
    const cmdId = insert(db, "gateway_commands", {
        gateway_id: gw,
        command: "SAS_CREDIT_TRANSFER",
        payload: JSON.stringify({ machineSessionId: session }),
        status: "pending",
        ...stamp,
    });
    const loadId = insert(db, "machine_fund_loads", {
        machine_session_id: session,
        client_id: cid,
        machine_id: machine,
        gateway_id: gw,
        gateway_command_id: cmdId,
        requested_amount: 40,
        promotion_locked_amount: 40,
        status: "pending",
        requested_date: "2026-11-30",
        requested_time: "12:00:00",
        ...stamp,
    });
    insert(db, "promotion_locked_loads", {
        fund_load_id: loadId,
        session_id: session,
        client_promotion_id: cp,
        amount_cents: 4000,
        state: "reserved",
        created_at: "2026-11-30T18:00:00Z",
        updated_at: "2026-11-30T18:00:00Z",
    });
    gatewayCommandsService.failCommand(cmdId, gw, { errorMessage: "No despachado" });
    assert.equal(
        db.prepare("SELECT state FROM promotion_locked_loads WHERE fund_load_id=?").pluck().get(loadId),
        "cancelled",
    );
});

test("MEDIO-10: ordenamiento y fuente en reportes/sesiones rechazan claves de prototipo sin SQL 500", async () => {
    const { clientMachineReport } = await import("../src/operations/reports.service.js");
    const report = clientMachineReport({ sort: "toString", page: 1, pageSize: 5 });
    assert.ok(Array.isArray(report.rows));
});

test("ALTO-10: reglas vinculadas a campana activa no se desactivan ni archivan desde /rules y GET promociones es solo lectura", () => {
    const rule = rulesRepository.create(
        validateRuleInput({
            name: "REGLA PROTEGIDA",
            rule_type: "category",
            event: "deposit_created",
            analysis_scope: "campaign",
            recurrence: "per_event",
            conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }],
            actions: [],
        }),
    );
    saveCampaign(
        {
            name: "CAMPANA ACTIVA PROTEGE REGLA",
            objective: "Proteccion defensiva",
            starts_on: "2026-11-30",
            ends_on: "2026-11-30",
            budget_cents: null,
            status: "active",
            segments: [],
            rules: [rule.id],
            promotions: [],
        },
        admin,
    );

    const resDeactivate = mockRes();
    updateRuleStatus({ params: { ruleId: String(rule.id) }, body: { status: "inactive" } }, resDeactivate);
    assert.equal(resDeactivate.out.statusCode, 409);

    const resDelete = mockRes();
    deleteRule({ params: { ruleId: String(rule.id) } }, resDelete);
    assert.equal(resDelete.out.statusCode, 409);

    // GET /promotions/clients/:clientId no debe autoactivar ni modificar carteras
    const cid = makeClient();
    const promo = insert(db, "promotions", {
        name: "PROMO AUTOACTIVA GET",
        amount: 75,
        status: "active",
        valid_from_date: "2026-11-30",
        valid_until_date: "2026-11-30",
        auto_activate: 1,
        ...stamp,
    });
    insert(db, "client_promotions", {
        client_id: cid,
        promotion_id: promo,
        granted_amount: 75,
        remaining_amount: 75,
        status: "available",
        assigned_date: "2026-11-30",
        assigned_time: "10:00:00",
        valid_from_date: "2026-11-30",
        valid_from_time: "00:00:00",
        ...stamp,
    });
    const resGet = mockRes();
    getClientPromotions({ params: { clientId: String(cid) } }, resGet);
    assert.equal(resGet.out.statusCode, 200);
    assert.equal(db.prepare("SELECT promotion_balance FROM clients WHERE id=?").pluck().get(cid), 0);
});

test("MEDIO-7a / MEDIO-8: proyeccion B redacta birth_date en rule_evaluation_audit y boletos anulados se marcan en PDF y conteos", () => {
    const cid = makeClient();
    const rule = rulesRepository.create(
        validateRuleInput({
            name: "REGLA NACIMIENTO",
            rule_type: "category",
            event: "deposit_created",
            analysis_scope: "business_day",
            recurrence: "per_event",
            conditions: [{ parameter: "birth_date", operator: "=", value: "1991-04-12" }],
            actions: [],
        }),
    );
    insert(db, "rule_evaluation_audit", {
        rule_id: rule.id,
        client_id: cid,
        event_key: "birth-audit-test",
        business_date: "2026-11-30",
        created_at: "2026-11-30T18:00:00Z",
        result_json: JSON.stringify({
            rule_id: rule.id,
            rule_name: rule.name,
            matched: true,
            conditions: [{ parameter: "birth_date", actual: "1991-04-12", expected: "1991-04-12", matched: true }],
        }),
    });
    const projection = extractReportProjection(db);
    const auditRows = projection.tables.find((t) => t.table === "rule_evaluation_audit").rows.map(JSON.parse);
    const row = auditRows.find((r) => r.event_key === "birth-audit-test");
    const parsed = JSON.parse(row.result_json);
    assert.equal(parsed.conditions[0].actual, null);
    assert.equal(parsed.conditions[0].expected, null);

    // Ticket PDF y raffleResults con folios anulados
    const paper = raffleTicketPaper({
        id: 42,
        name: "SORTEO PRUEBA",
        clientId: cid,
        customer: "CLIENTE PRUEBA",
        basis: "total_deposits",
        thresholdCents: 20000,
        startsAt: "2026-11-30T17:00:00-06:00",
        endsAt: "2026-11-30T18:00:00-06:00",
        claimUntil: "2026-12-01T23:00:00-06:00",
        issuedAt: "2026-11-30T17:30:00-06:00",
        draws: [{ at: "2026-11-30T19:00:00-06:00", prizeCents: 100000 }],
        folios: [1, 2],
        voidedFolios: [2],
    });
    assert.match(paper.statusBanner, /1 FOLIO\(S\) ANULADO\(S\)/);
    assert.match(paper.total, /Folios válidos: 1 de 2/);
    assert.equal(paper.rows[0][1], "000002 (ANULADO)");
});

test("QA-CW-01: paridad exacta entre campaignEventClock y campaignAllowsNewFunds en apertura civil tardia, madrugada y multidia", () => {
    const savedNow = process.env.CASINO_TEST_NOW;
    try {
        // Escenario exacto de Codex: jornada operativa 30/11/2026 abierta civilmente el 01/12/2026 a las 01:00
        db.prepare("UPDATE business_days SET status='closed'").run();
        db.prepare("UPDATE business_days SET status='open', opening_time='01:00:00', created_date='2026-12-01', created_time='01:00:00' WHERE id=?").run(dayId);

        const daytimePromo = {
            status: "active",
            valid_from_date: "2026-11-30",
            valid_until_date: "2026-11-30",
            valid_from_time: "17:00:00",
            valid_until_time: "18:00:00",
        };
        const daytimeCampaign = {
            starts_on: "2026-11-30",
            ends_on: "2026-11-30",
            starts_time: "17:00:00",
            ends_time: "18:00:00",
        };

        // 01:30 civil del 01/12 (UTC 07:30): ventana diurna 17:00-18:00 aun NO inicia -> ambos false
        process.env.CASINO_TEST_NOW = "2026-12-01T07:30:00.000Z";
        assert.equal(campaignEventClock(daytimeCampaign, "2026-11-30", "2026-12-01T01:30:00-06:00"), false);
        assert.equal(campaignAllowsNewFunds(daytimePromo), false);

        // 17:30 civil del 01/12 (UTC 23:30): dentro de 17:00-18:00 -> ambos true
        process.env.CASINO_TEST_NOW = "2026-12-01T23:30:00.000Z";
        assert.equal(campaignEventClock(daytimeCampaign, "2026-11-30", "2026-12-01T17:30:00-06:00"), true);
        assert.equal(campaignAllowsNewFunds(daytimePromo), true);

        // 18:00:01 civil del 01/12 (UTC 2026-12-02 00:00:01): vencida -> ambos false
        process.env.CASINO_TEST_NOW = "2026-12-02T00:00:01.000Z";
        assert.equal(campaignEventClock(daytimeCampaign, "2026-11-30", "2026-12-01T18:00:01-06:00"), false);
        assert.equal(campaignAllowsNewFunds(daytimePromo), false);

        // Ventana nocturna 22:00-03:00 en la misma jornada 30/11 abierta civilmente el 01/12 a las 01:00
        const overnightPromo = {
            status: "active",
            valid_from_date: "2026-11-30",
            valid_until_date: "2026-11-30",
            valid_from_time: "22:00:00",
            valid_until_time: "03:00:00",
        };
        const overnightCampaign = {
            starts_on: "2026-11-30",
            ends_on: "2026-11-30",
            starts_time: "22:00:00",
            ends_time: "03:00:00",
        };
        assert.deepEqual(
            calculateCampaignStart({
                campaign: overnightPromo,
                businessDay: { business_date: "2026-11-30", created_date: "2026-12-01", created_time: "01:00:00" },
            }),
            { date: "2026-11-30", time: "22:00:00" },
        );
        // 01:30 civil del 01/12 -> dentro de madrugada vigente -> ambos true
        process.env.CASINO_TEST_NOW = "2026-12-01T07:30:00.000Z";
        assert.equal(campaignEventClock(overnightCampaign, "2026-11-30", "2026-12-01T01:30:00-06:00"), true);
        assert.equal(campaignAllowsNewFunds(overnightPromo), true);
        // 03:00:01 civil del 01/12 -> vencida -> ambos false
        process.env.CASINO_TEST_NOW = "2026-12-01T09:00:01.000Z";
        assert.equal(campaignEventClock(overnightCampaign, "2026-11-30", "2026-12-01T03:00:01-06:00"), false);
        assert.equal(campaignAllowsNewFunds(overnightPromo), false);

        // Campana multidia 2026-12-10 18:00 a 2026-12-12 03:00: paridad en dia 1, dia intermedio y dia final
        const multiPromo = {
            status: "active",
            valid_from_date: "2026-12-10",
            valid_until_date: "2026-12-12",
            valid_from_time: "18:00:00",
            valid_until_time: "03:00:00",
        };
        const multiCampaign = {
            starts_on: "2026-12-10",
            ends_on: "2026-12-12",
            starts_time: "18:00:00",
            ends_time: "03:00:00",
        };
        db.prepare("UPDATE business_days SET status='closed'").run();
        const firstDayId = insert(db, "business_days", {
            business_date: "2026-12-10",
            opening_time: "10:00:00",
            status: "open",
            opened_by_user_id: admin,
            created_date: "2026-12-10",
            created_time: "10:00:00",
            updated_date: "2026-12-10",
            updated_time: "10:00:00",
        });
        process.env.CASINO_TEST_NOW = "2026-12-10T23:59:59.000Z"; // 17:59:59 local del 10/12
        assert.equal(campaignEventClock(multiCampaign, "2026-12-10", "2026-12-10T17:59:59-06:00"), false);
        assert.equal(campaignAllowsNewFunds(multiPromo), false);
        process.env.CASINO_TEST_NOW = "2026-12-11T00:00:00.000Z"; // 18:00:00 local del 10/12
        assert.equal(campaignEventClock(multiCampaign, "2026-12-10", "2026-12-10T18:00:00-06:00"), true);
        assert.equal(campaignAllowsNewFunds(multiPromo), true);

        db.prepare("UPDATE business_days SET status='closed' WHERE id=?").run(firstDayId);
        const midDayId = insert(db, "business_days", {
            business_date: "2026-12-11",
            opening_time: "10:00:00",
            status: "open",
            opened_by_user_id: admin,
            created_date: "2026-12-11",
            created_time: "10:00:00",
            updated_date: "2026-12-11",
            updated_time: "10:00:00",
        });
        process.env.CASINO_TEST_NOW = "2026-12-11T18:00:00.000Z"; // 12:00 local en dia intermedio
        assert.equal(campaignEventClock(multiCampaign, "2026-12-11", "2026-12-11T12:00:00-06:00"), true);
        assert.equal(campaignAllowsNewFunds(multiPromo), true);

        db.prepare("UPDATE business_days SET status='closed' WHERE id=?").run(midDayId);
        const lastDayId = insert(db, "business_days", {
            business_date: "2026-12-12",
            opening_time: "10:00:00",
            status: "open",
            opened_by_user_id: admin,
            created_date: "2026-12-12",
            created_time: "10:00:00",
            updated_date: "2026-12-12",
            updated_time: "10:00:00",
        });
        process.env.CASINO_TEST_NOW = "2026-12-13T08:59:59.000Z"; // 02:59:59 local del 13/12
        assert.equal(campaignEventClock(multiCampaign, "2026-12-12", "2026-12-13T02:59:59-06:00"), true);
        assert.equal(campaignAllowsNewFunds(multiPromo), true);
        process.env.CASINO_TEST_NOW = "2026-12-13T09:00:01.000Z"; // 03:00:01 local del 13/12
        assert.equal(campaignEventClock(multiCampaign, "2026-12-12", "2026-12-13T03:00:01-06:00"), false);
        assert.equal(campaignAllowsNewFunds(multiPromo), false);
        db.prepare("DELETE FROM business_days WHERE id IN (?, ?, ?)").run(firstDayId, midDayId, lastDayId);
    } finally {
        process.env.CASINO_TEST_NOW = savedNow;
        db.prepare("UPDATE business_days SET status='closed'").run();
        db.prepare("UPDATE business_days SET status='open', opening_time='10:00:00', created_date='2026-11-30', created_time='10:00:00' WHERE id=?").run(dayId);
    }
});

test("QA-CW-02: sorteos y reclamacion rechazan fechas inexistentes de calendario (31/11/2026, 29/02 no bisiesto) y zonas invalidas", () => {
    const raffleRule = rulesRepository.create(
        validateRuleInput(
            {
                name: "REGLA SORTEO CALENDARIO",
                rule_type: "category",
                event: "deposit_created",
                analysis_scope: "campaign",
                recurrence: "per_threshold",
                threshold_parameter: "total_deposits",
                threshold_amount: 100,
                max_grants: 50,
                conditions: [{ parameter: "total_deposits", operator: ">=", value: 100 }],
                actions: [],
            },
            { allowLegacyPromotion: false },
        ),
    );
    const campaignId = saveCampaign(
        {
            name: "SORTEO CALENDARIO REAL",
            objective: "Rechazar fechas imposibles",
            starts_on: "2026-11-30",
            ends_on: "2026-11-30",
            starts_time: "17:00",
            ends_time: "18:00",
            budget_cents: null,
            status: "active",
            segments: [],
            rules: [raffleRule.id],
            promotions: [],
        },
        admin,
    );

    // 31/11/2026 en draw.at debe rechazarse (NO normalizarse al 01/12/2026)
    assert.throws(
        () =>
            saveRaffleConfig(
                campaignId,
                {
                    rule_id: raffleRule.id,
                    claim_until: "2026-12-05T23:00:00-06:00",
                    draws: [{ at: "2026-11-31T19:00:00-06:00", prizeCents: 100000 }],
                },
                [raffleRule.id],
            ),
        /Premio u horario invalido/,
    );
    // 31/11/2026 en claim_until debe rechazarse
    assert.throws(
        () =>
            saveRaffleConfig(
                campaignId,
                {
                    rule_id: raffleRule.id,
                    claim_until: "2026-11-31T23:00:00-06:00",
                    draws: [{ at: "2026-11-30T19:00:00-06:00", prizeCents: 100000 }],
                },
                [raffleRule.id],
            ),
        /Configura los horarios/,
    );
    // 29/02/2027 (no bisiesto) y offset invalido -25:00 deben rechazarse
    assert.throws(
        () =>
            saveRaffleConfig(
                campaignId,
                {
                    rule_id: raffleRule.id,
                    claim_until: "2027-03-05T23:00:00-06:00",
                    draws: [{ at: "2027-02-29T19:00:00-06:00", prizeCents: 100000 }],
                },
                [raffleRule.id],
            ),
        /Premio u horario invalido/,
    );
    assert.throws(
        () =>
            saveRaffleConfig(
                campaignId,
                {
                    rule_id: raffleRule.id,
                    claim_until: "2026-12-05T23:00:00-25:00",
                    draws: [{ at: "2026-11-30T19:00:00-06:00", prizeCents: 100000 }],
                },
                [raffleRule.id],
            ),
        /Configura los horarios/,
    );
    // Fecha real valida SI se guarda correctamente
    saveRaffleConfig(
        campaignId,
        {
            rule_id: raffleRule.id,
            claim_until: "2026-12-05T23:00:00-06:00",
            draws: [{ at: "2026-11-30T19:00:00-06:00", prizeCents: 100000 }],
        },
        [raffleRule.id],
    );
    // raffleTicketPaper tambien rechaza 31/11/2026
    assert.throws(
        () =>
            raffleTicketPaper({
                id: 99,
                name: "SORTEO INVALIDO",
                clientId: 1,
                customer: "CLIENTE",
                basis: "total_deposits",
                thresholdCents: 10000,
                startsAt: "2026-11-30T17:00:00-06:00",
                endsAt: "2026-11-30T18:00:00-06:00",
                claimUntil: "2026-11-31T23:00:00-06:00",
                issuedAt: "2026-11-30T17:30:00-06:00",
                draws: [{ at: "2026-11-30T19:00:00-06:00", prizeCents: 100000 }],
                folios: [1],
            }),
        /RAFFLE_INVALID_SCHEDULE/,
    );
});

test("QA-CW-03 (backend): rulesRepository guarda second_value como SQL NULL y nunca como literal 'null'", () => {
    const created = rulesRepository.create(
        validateRuleInput({
            name: "REGLA SIN SEGUNDO VALOR",
            rule_type: "category",
            event: "deposit_created",
            analysis_scope: "business_day",
            recurrence: "per_event",
            conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }],
            actions: [],
        }),
    );
    const stored = db.prepare("SELECT value, second_value FROM rule_conditions WHERE rule_id=?").get(created.id);
    assert.equal(stored.value, "100");
    assert.equal(stored.second_value, null);
});

test("QA-CW-04: apertura tardia incompatible no emite folios ni mueve sorteos, preserva evidencia y permite emision cuando el sorteo espera la ventana efectiva", () => {
    const savedNow = process.env.CASINO_TEST_NOW;
    const targetDate = "2026-12-20";
    const civilLateDate = "2026-12-21";
    try {
        process.env.CASINO_TEST_NOW = "2026-12-19T18:00:00Z";
        const clientId = insert(db, "clients", {
            nombre: "CLIENTE",
            primer_apellido: "SORTEO",
            celular: "5599001122",
            curp: "CURPQA04TEST001",
            nacimiento: "1990-01-01",
            genero: "M",
            registro: "2026-11-30",
            hora: "10:00:00",
            card_uid: "QA04CARD01",
            ...stamp,
        });
        const raffleRule = rulesRepository.create(
            validateRuleInput(
                {
                    name: "REGLA SORTEO QA-CW-04",
                    rule_type: "category",
                    event: "deposit_created",
                    analysis_scope: "campaign",
                    recurrence: "per_threshold",
                    threshold_parameter: "total_deposits",
                    threshold_amount: 200,
                    max_grants: 100,
                    conditions: [{ parameter: "total_deposits", operator: ">=", value: 200 }],
                    actions: [],
                },
                { allowLegacyPromotion: false },
            ),
        );

        // 1) Pre-configuracion antes de abrir la jornada operativa 20/12 (nominal 20/12 17:00-18:00, sorteo 20/12 18:30)
        const incompatibleCampaignId = saveCampaign(
            {
                name: "SORTEO QA-CW-04 INCOMPATIBLE",
                objective: "Validar apertura tardia incompatible",
                starts_on: targetDate,
                ends_on: targetDate,
                starts_time: "17:00",
                ends_time: "18:00",
                budget_cents: null,
                status: "active",
                segments: [],
                rules: [raffleRule.id],
                promotions: [],
                promotion_delivery_mode: "rule_automatic",
                promotion_auto_activate: 1,
                promotion_forfeit_winnings: 1,
                raffle: {
                    rule_id: raffleRule.id,
                    claim_until: `${civilLateDate}T23:00:00-06:00`,
                    draws: [{ at: `${targetDate}T18:30:00-06:00`, prizeCents: 500000 }],
                    terms: "Sorteo configurado antes de apertura tardia",
                    eligibility_text: "Clientes participantes",
                },
            },
            admin,
        );
        db.prepare("UPDATE marketing_campaigns SET created_at=? WHERE id=?").run("2026-12-19T18:00:00Z", incompatibleCampaignId);
        db.prepare("UPDATE campaign_raffles SET configured_at=? WHERE campaign_id=?").run("2026-12-19T18:00:00Z", incompatibleCampaignId);

        // 2) Se abre la jornada 20/12 civilmente el 21/12 a la 01:00 (igual que 30/11 abierta 01/12 01:00)
        db.prepare("UPDATE business_days SET status='closed'").run();
        const lateDayId = insert(db, "business_days", {
            business_date: targetDate,
            opening_time: "01:00:00",
            status: "open",
            opened_by_user_id: admin,
            created_date: civilLateDate,
            created_time: "01:00:00",
            updated_date: civilLateDate,
            updated_time: "01:00:00",
        });
        const lateCashierId = insert(db, "cashier_sessions", {
            business_day_id: lateDayId,
            user_id: admin,
            opening_time: "01:00:00",
            status: "open",
            created_date: civilLateDate,
            created_time: "01:00:00",
            updated_date: civilLateDate,
            updated_time: "01:00:00",
        });

        // La configuracion NO mueve silenciosamente el sorteo e informa estado incompatible con extremos efectivos
        const incompatibleConfig = getRaffleConfig(incompatibleCampaignId);
        assert.equal(incompatibleConfig.draws[0].at, `${civilLateDate}T00:30:00.000Z`);
        assert.equal(incompatibleConfig.schedule.compatible, false);
        assert.equal(incompatibleConfig.schedule.reason, "RAFFLE_SCHEDULE_INCOMPATIBLE");
        assert.equal(incompatibleConfig.schedule.startsAt, `${civilLateDate}T23:00:00.000Z`);
        assert.equal(incompatibleConfig.schedule.endsAt, "2026-12-22T00:00:00.000Z");

        // Guardar un sorteo nuevo con fecha nominal ya vencida contra la apertura tardia se rechaza
        assert.throws(
            () =>
                saveCampaign(
                    {
                        name: "SORTEO QA-CW-04 RECHAZADO AL GUARDAR",
                        objective: "Debe rechazarse por sorteo previo a ventana efectiva",
                        starts_on: targetDate,
                        ends_on: targetDate,
                        starts_time: "17:00",
                        ends_time: "18:00",
                        budget_cents: null,
                        status: "active",
                        segments: [],
                        rules: [raffleRule.id],
                        promotions: [],
                        promotion_delivery_mode: "rule_automatic",
                        promotion_auto_activate: 1,
                        promotion_forfeit_winnings: 1,
                        raffle: {
                            rule_id: raffleRule.id,
                            claim_until: `${civilLateDate}T23:00:00-06:00`,
                            draws: [{ at: `${targetDate}T18:30:00-06:00`, prizeCents: 100000 }],
                        },
                    },
                    admin,
                ),
            /acumulacion efectiva/,
        );

        // 3) Campana paralela cuyo sorteo SI espera la ventana efectiva (21/12 18:30)
        const compatibleCampaignId = saveCampaign(
            {
                name: "SORTEO QA-CW-04 COMPATIBLE",
                objective: "Sorteo programado despues de ventana efectiva",
                starts_on: targetDate,
                ends_on: targetDate,
                starts_time: "17:00",
                ends_time: "18:00",
                budget_cents: null,
                status: "active",
                segments: [],
                rules: [raffleRule.id],
                promotions: [],
                promotion_delivery_mode: "rule_automatic",
                promotion_auto_activate: 1,
                promotion_forfeit_winnings: 1,
                raffle: {
                    rule_id: raffleRule.id,
                    claim_until: "2026-12-22T23:00:00-06:00",
                    draws: [{ at: `${civilLateDate}T18:30:00-06:00`, prizeCents: 500000 }],
                    terms: "Sorteo alineado con apertura real",
                    eligibility_text: "Clientes participantes",
                },
            },
            admin,
        );
        db.prepare("UPDATE marketing_campaigns SET created_at=? WHERE id=?").run("2026-12-19T18:00:00Z", compatibleCampaignId);
        db.prepare("UPDATE campaign_raffles SET configured_at=? WHERE campaign_id=?").run("2026-12-19T18:00:00Z", compatibleCampaignId);
        assert.equal(getRaffleConfig(compatibleCampaignId).schedule.compatible, true);

        // 4) Deposito el 21/12 a las 17:05 local (2026-12-21T23:05:00Z)
        process.env.CASINO_TEST_NOW = `${civilLateDate}T23:05:00Z`;
        const saleId = insert(db, "sales", {
            business_day_id: lateDayId,
            cashier_session_id: lateCashierId,
            user_id: admin,
            client_id: clientId,
            nombre: "CLIENTE",
            card_uid: "QA04CARD01",
            business_date: targetDate,
            client_register_date: "2026-11-30",
            client_birth_date: "1990-01-01",
            client_gender: "M",
            usuario: "admin-def",
            fecha_real: civilLateDate,
            hora_real: "17:05:00",
            efectivo: 400,
            status: "active",
            created_date: civilLateDate,
            created_time: "17:05:00",
            updated_date: civilLateDate,
            updated_time: "17:05:00",
        });
        db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE subject_type='sale' AND subject_id=?")
            .run(`${civilLateDate}T17:05:00-06:00`, saleId);
        dispatchPendingRuleEvents();

        // Campana incompatible: 0 tickets, 0 folios, 0 eventos aplicados, evidencia preservada para revision autorizada
        assert.equal(listRaffleTickets(incompatibleCampaignId).length, 0);
        assert.equal(
            db.prepare("SELECT COUNT(*) FROM campaign_raffle_events WHERE campaign_id=?").pluck().get(incompatibleCampaignId),
            0,
        );
        const incompatibleSummary = listCampaigns().find((item) => item.id === incompatibleCampaignId);
        assert.equal(incompatibleSummary.raffle.schedule.compatible, false);
        assert.equal(incompatibleSummary.results.raffle_review_events, 1);
        assert.equal(
            incompatibleSummary.results.latest_automation.actions.find((a) => a.action_type === "raffle")?.reason,
            "RAFFLE_SCHEDULE_INCOMPATIBLE",
        );
        const auditRow = db
            .prepare("SELECT result_json FROM rule_evaluation_audit WHERE rule_id=? ORDER BY id DESC LIMIT 1")
            .get(raffleRule.id);
        const auditParsed = JSON.parse(auditRow.result_json);
        const heldAction = auditParsed.actions.find(
            (a) => a.action_type === "raffle" && a.marketing_campaign_id === incompatibleCampaignId,
        );
        assert.equal(heldAction.executed, false);
        assert.equal(heldAction.reason, "RAFFLE_SCHEDULE_INCOMPATIBLE");
        assert.equal(heldAction.requires_review, true);
        assert.equal(heldAction.amount_cents, 40000);
        assert.equal(heldAction.effective_starts_at, `${civilLateDate}T23:00:00.000Z`);
        assert.equal(heldAction.effective_ends_at, "2026-12-22T00:00:00.000Z");
        assert.equal(heldAction.first_draw_at, `${civilLateDate}T00:30:00.000Z`);

        // Campana compatible: emite 2 folios normalmente con snapshot en extremos efectivos y comprobante valido
        const compatibleTickets = listRaffleTickets(compatibleCampaignId);
        assert.equal(compatibleTickets.length, 1);
        assert.equal(compatibleTickets[0].folios, 2);
        const ticket = getRaffleTicket(compatibleTickets[0].id);
        assert.equal(ticket.startsAt, `${civilLateDate}T23:00:00.000Z`);
        assert.equal(ticket.endsAt, "2026-12-22T00:00:00.000Z");
        assert.equal(ticket.draws[0].at, "2026-12-22T00:30:00.000Z");
        assert.equal(ticket.issuedAt, `${civilLateDate}T23:05:00.000Z`);
        const paper = raffleTicketPaper(ticket);
        assert.ok(paper.terms.some((term) => /21\/12\/2026.*17:00.*21\/12\/2026.*18:00/.test(term)));

        // 5) Evento ocurrido ANTES del sorteo (17:08) con despacho diferido ANTES del primer sorteo (18:10) SI emite normalmente
        const deferredBeforeDrawSaleId = insert(db, "sales", {
            business_day_id: lateDayId,
            cashier_session_id: lateCashierId,
            user_id: admin,
            client_id: clientId,
            nombre: "CLIENTE",
            card_uid: "QA04CARD01",
            business_date: targetDate,
            client_register_date: "2026-11-30",
            client_birth_date: "1990-01-01",
            client_gender: "M",
            usuario: "admin-def",
            fecha_real: civilLateDate,
            hora_real: "17:08:00",
            efectivo: 200,
            status: "active",
            created_date: civilLateDate,
            created_time: "17:08:00",
            updated_date: civilLateDate,
            updated_time: "17:08:00",
        });
        db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE subject_type='sale' AND subject_id=?")
            .run(`${civilLateDate}T17:08:00-06:00`, deferredBeforeDrawSaleId);
        // Despacho diferido a las 18:10 local (22/12 00:10 UTC), antes del sorteo de 18:30
        process.env.CASINO_TEST_NOW = "2026-12-22T00:10:00Z";
        dispatchPendingRuleEvents();
        assert.equal(listRaffleTickets(compatibleCampaignId).length, 2);
        const deferredValidTicket = getRaffleTicket(listRaffleTickets(compatibleCampaignId)[0].id);
        assert.equal(deferredValidTicket.issuedAt, "2026-12-22T00:10:00.000Z");
        assert.doesNotThrow(() => raffleTicketPaper(deferredValidTicket));

        // 6) Evento ocurrido ANTES del sorteo (17:10) pero despachado de forma diferida DESPUES del primer sorteo (18:35)
        const deferredSaleId = insert(db, "sales", {
            business_day_id: lateDayId,
            cashier_session_id: lateCashierId,
            user_id: admin,
            client_id: clientId,
            nombre: "CLIENTE",
            card_uid: "QA04CARD01",
            business_date: targetDate,
            client_register_date: "2026-11-30",
            client_birth_date: "1990-01-01",
            client_gender: "M",
            usuario: "admin-def",
            fecha_real: civilLateDate,
            hora_real: "17:10:00",
            efectivo: 400,
            status: "active",
            created_date: civilLateDate,
            created_time: "17:10:00",
            updated_date: civilLateDate,
            updated_time: "17:10:00",
        });
        db.prepare("UPDATE rule_event_outbox SET occurred_at=? WHERE subject_type='sale' AND subject_id=?")
            .run(`${civilLateDate}T17:10:00-06:00`, deferredSaleId);
        // Reloj de despacho ya paso la hora del primer sorteo (21/12 18:35 local = 22/12 00:35 UTC)
        process.env.CASINO_TEST_NOW = "2026-12-22T00:35:00Z";
        dispatchPendingRuleEvents();

        // No emite ticket nuevo despues de iniciado el sorteo y preserva evidencia en auditoria
        assert.equal(listRaffleTickets(compatibleCampaignId).length, 2);
        const deferredAudit = JSON.parse(
            db.prepare("SELECT result_json FROM rule_evaluation_audit WHERE rule_id=? ORDER BY id DESC LIMIT 1").get(raffleRule.id).result_json,
        );
        const deferredAction = deferredAudit.actions.find(
            (a) => a.action_type === "raffle" && a.marketing_campaign_id === compatibleCampaignId,
        );
        assert.equal(deferredAction.executed, false);
        assert.equal(deferredAction.reason, "RAFFLE_DRAW_ALREADY_STARTED");
        assert.equal(deferredAction.deferred_after_draw, true);
        assert.equal(deferredAction.requires_review, true);
        assert.equal(deferredAction.amount_cents, 40000);
        assert.equal(listCampaigns().find((item) => item.id === compatibleCampaignId).results.raffle_review_events, 1);

        // 6) Comprobante PDF rechaza ticket emitido en o despues del primer sorteo y sorteo previo al cierre de acumulacion
        assert.throws(
            () =>
                raffleTicketPaper({
                    ...ticket,
                    issuedAt: ticket.draws[0].at,
                }),
            /RAFFLE_INVALID_SCHEDULE/,
        );
        assert.throws(
            () =>
                raffleTicketPaper({
                    ...ticket,
                    startsAt: `${targetDate}T23:00:00.000Z`,
                    endsAt: `${civilLateDate}T00:00:00.000Z`,
                    draws: [{ at: `${civilLateDate}T00:30:00.000Z`, prizeCents: 500000 }],
                    issuedAt: `${civilLateDate}T23:05:00.000Z`,
                }),
            /RAFFLE_INVALID_SCHEDULE/,
        );
        assert.throws(
            () =>
                raffleTicketPaper({
                    ...ticket,
                    draws: [{ at: `${civilLateDate}T23:30:00.000Z`, prizeCents: 500000 }],
                }),
            /RAFFLE_INVALID_SCHEDULE/,
        );

        // Limpieza de jornada temporal para dejar estado consistente
        db.prepare("UPDATE business_days SET status='closed' WHERE id=?").run(lateDayId);
        db.prepare("UPDATE business_days SET status='open' WHERE id=?").run(dayId);
    } finally {
        process.env.CASINO_TEST_NOW = savedNow;
    }
});
