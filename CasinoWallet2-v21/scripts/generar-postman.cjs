const fs = require("node:fs");
const path = require("node:path");
const { parse } = require("../backend/node_modules/@babel/parser");
const { version: gatewayVersion } = require("./casino-node-release.json");

const root = path.resolve(__dirname, "../backend/src");
const output = path.resolve(__dirname, "../docs/api");
const read = (file) => fs.readFileSync(file, "utf8");
const statements = (file) => parse(read(file), { sourceType: "module" }).program.body;
const methods = new Set(["get", "post", "put", "patch", "delete"]);
const routes = [];

// Inventario de las rutas realmente montadas, incluida la copia de auditoría B.
const app = statements(path.join(root, "app.js"));
for (const statement of app) {
    const call = statement.expression;
    if (call?.callee?.object?.name !== "app") continue;
    const method = call.callee.property?.name;
    const prefix = call.arguments?.[0]?.value;
    if (typeof prefix !== "string") continue;
    if (methods.has(method)) {
        routes.push({ method: method.toUpperCase(), path: prefix, middleware: "", source: "app.js" });
        continue;
    }
    if (method !== "use") continue;
    const name = call.arguments.at(-1).name;
    const imported = app.find((node) => node.type === "ImportDeclaration" && node.specifiers.some((specifier) => specifier.local.name === name));
    if (!imported) continue;
    const file = path.resolve(root, imported.source.value);
    const source = read(file);
    const nodes = statements(file);
    for (const node of nodes) {
        const expression = node.expression;
        const verb = expression?.callee?.property?.name;
        const route = expression?.arguments?.[0]?.value;
        if (!methods.has(verb) || typeof route !== "string") continue;
        routes.push({ method: verb.toUpperCase(), path: prefix + (route === "/" ? "" : route), middleware: source.slice(expression.start, expression.end), source: path.relative(root, file).replaceAll("\\", "/") });
    }
    if (prefix === "/audit/production") {
        const objects = nodes.flatMap((node) => node.declarations || []).filter((declaration) => ["reports", "receiptReports"].includes(declaration.id.name));
        for (const declaration of objects) {
            for (const property of declaration.init.properties) {
                routes.push({ method: "GET", path: prefix + property.key.value, middleware: declaration.id.name === "receiptReports" ? "superadmin" : "auditor, superadmin", source: "audit/auditProduction.routes.js" });
            }
        }
        const analytics = statements(path.join(root, "operations/operations.routes.js")).flatMap((node) => node.declarations || node.declaration?.declarations || []).find((decl) => decl.id.name === "analyticsReportHandlers");
        for (const property of analytics.init.properties) {
            routes.push({ method: "GET", path: `${prefix}/analytics/${property.key.name || property.key.value}`, middleware: "auditor, superadmin", source: "audit/auditProduction.routes.js" });
        }
    }
}

const date = "{{businessDate}}";
const sample = { nombre: "CLIENTE", primer_apellido: "PRUEBA", segundo_apellido: "LOCAL", celular: "0000000000", direccion_1: "DOMICILIO DE PRUEBA", direccion_2: "", direccion_3: "", curp: "{{curp}}", nacimiento: "1990-01-01", genero: "M" };
const sale = { business_day_id: 1, cashier_session_id: 1, user_id: "{{userId}}", client_id: 1, nombre: "CLIENTE", primer_apellido: "PRUEBA", segundo_apellido: "LOCAL", card_uid: "{{cardUid}}", business_date: date, client_register_date: date, client_birth_date: "1990-01-01", client_gender: "M", usuario: "{{username}}", fecha_real: date, hora_real: "12:00:00", fondo: 0, efectivo: 100, tarjeta: 0, dolares: 0, reposicion_tarjeta: 0, promocion: 0, cortesia: 0, pago: 0, pago_balance: 0, pago_promotion_withdrawable: 0, pago_courtesy: 0, jackpot: 0 };
const campaign = { name: "CAMPAÑA DE PRUEBA", objective: "Ejemplo de configuración", starts_on: "{{startDate}}", ends_on: "{{endDate}}", budget_cents: null, status: "draft", segments: [], rules: [1], promotions: [1] };
const message = { campaign_id: 1, rule_id: null, channel: "internal", subject: "AVISO DE PRUEBA", body: "Mensaje de prueba", status: "draft" };
const reward = { name: "PRODUCTO DE PRUEBA", description: "DESCRIPCIÓN DEL PRODUCTO", kind: "product", points: 10, stock: 1, starts_on: null, ends_on: null, active: false, image_data: "{{imageData}}" };
const exclusion = { clientIds: [1], searchStartDate: "{{startDate}}", searchEndDate: "{{endDate}}" };
const auditApproval = { generation: "{{auditGeneration}}", fingerprint: "{{auditFingerprint}}", reason: "{{reason}}", idempotencyKey: "{{requestKey}}" };
const redeem = { rewardId: 1, expectedPoints: 10, expectedCourtesyCents: 0, requestKey: "{{requestKey}}" };
const attestation = { creditZeroVerified: false, noInterveningPlayOrWithdrawal: false, acceptUncertainOutcome: false, compensateClient: false, reason: "{{reason}}" };
const body = {
    "POST /auth/signin": { username: "{{username}}", password: "{{password}}" },
    "POST /auth/signup": { username: "{{newUsername}}", password: "{{newPassword}}", role: "user", cashier_type: "caja" },
    "POST /auth/reauthenticate": { adminPassword: "{{adminPassword}}" },
    "POST /auth/password": { currentPassword: "{{password}}", newPassword: "{{newPassword}}" },
    "POST /register": { ...sample, registro: date, hora: "12:00:00", card_uid: "{{cardUid}}", balance: 0 },
    "PUT /register/update/:id": sample,
    "POST /rfid/replace": { id: 1, newRfid: "{{newCardUid}}" },
    "POST /sales": sale,
    "POST /sales/withdrawal-preview/:clientId": { withdrawal_kind: "full", efectivo: 0, tarjeta: 0, dolares: 0, cortesia: 0, pago: 1500, pago_balance: 1500, pago_promotion_withdrawable: 0, pago_courtesy: 0, jackpot: 0 },
    "POST /sales/card-replacement": { ...sale, efectivo: 0, reposicion_tarjeta: 100, replacement_card_uid: "{{newCardUid}}" },
    "PUT /sales/:id": { cancelled_date: date, cancelled_time: "12:00:00", cancellation_reason: "{{reason}}" },
    "PUT /settings/balance-wagering": { enabled: false, multiplier: 0.5 },
    "POST /days/open": { business_date: date, opening_time: "09:00:00" },
    "POST /days/reopen": { business_date: date, opening_time: "09:00:00" },
    "POST /days/close": { business_date: date, closing_time: "23:00:00" },
    "POST /cashier/open": { business_day_id: 1, opening_time: "09:00:00" },
    "POST /cashier/close": { closing_time: "23:00:00" },
    "POST /cashier/funds": { cashierSessionId: 1, amountCents: 100000, requestKey: "{{requestKey}}" },
    "PUT /loyalty/settings": { allowMultiple: false, expirationDays: 30, courtesyEnabled: false, courtesyPoints: 10, courtesyCents: 1000, rules: ["deposit", "coin_in", "coin_out", "win", "visit", "registration", "birthday", "event", "manual"].map((source) => ({ source, enabled: false, amount_cents: 10000, points: 1 })) },
    "POST /loyalty/segments": { name: "SEGMENTO DE PRUEBA", clientIds: [1] },
    "PUT /loyalty/segments/:id": { name: "SEGMENTO ACTUALIZADO", clientIds: [1] },
    "POST /loyalty/campaigns": campaign,
    "PUT /loyalty/campaigns/:id": campaign,
    "POST /loyalty/activities": { campaign_id: 1, kind: "event", name: "EVENTO DE PRUEBA", description: "Descripción", scheduled_on: date },
    "POST /loyalty/activities/:id/participants": { clientId: 1 },
    "POST /loyalty/messages": message,
    "PUT /loyalty/messages/:id": message,
    "POST /loyalty/rewards": reward,
    "PUT /loyalty/rewards/:id": reward,
    "POST /loyalty/assign": { clientId: 1, amount: 10, reason: "{{reason}}", campaignId: null, kind: "manual", requestKey: "{{requestKey}}" },
    "POST /loyalty/redeem": { ...redeem, clientId: 1, cardUid: "{{cardUid}}" },
    "POST /gateway/provisioning/credentials": { ip: "{{assignedIp}}", autoBackend: true, port: 3001, networkMode: "dhcp" },
    "POST /gateway/:id/diagnostic": { recalibrate: false, rfid: false },
    "POST /gateway/:id/transfer": { reason: "{{reason}}" },
    "PUT /gateway/:id/machine-configuration": { serial_number: "{{serialNumber}}", manufacturer: "NOVOMATIC", model: null, zone: "A" },
    "PUT /gateway/:id/authorization": { authorizationStatus: "pending", disabledReason: "" },
    "PUT /gateway/:id/machine-status": { machineStatus: "disconnected" },
    "PUT /gateway/:id": { heartbeatInterval: 30 },
    "POST /gateway/:gatewayId/commands": { command: "READ_SYSTEM_INFO", payload: {} },
    "POST /gateway/register": { deviceId: "{{deviceId}}", role: "slot-gateway", hostname: "raspberry-casino", ip: "{{assignedIp}}", mac: "{{macAddress}}", architecture: "arm64", operatingSystem: "Raspberry Pi OS", version: gatewayVersion, firmwareVersion: gatewayVersion },
    "POST /gateway/heartbeat": { deviceId: "{{deviceId}}", ip: "{{assignedIp}}", version: gatewayVersion },
    "POST /gateway/provisioning/status": { ip: "{{assignedIp}}", identity: { serialNumber: "{{serialNumber}}", manufacturer: "", model: "", gameName: "", gameId: "", additionalGameId: "", sasVersion: "", assetNumber: "" }, checks: {}, hardware: {}, binding: null, calibrationRequestId: null, transferSafe: false },
    "POST /gateway/commands/:commandId/processing": { gatewayId: 1, receipt: null },
    "POST /gateway/commands/:commandId/completed": { gatewayId: 1, result: {} },
    "POST /gateway/commands/:commandId/failed": { gatewayId: 1, errorMessage: "{{reason}}" },
    "POST /gateway/commands/:commandId/dispatch-report": { receipt: {} },
    "POST /gateway/meter-snapshots": { snapshots: [] },
    "POST /gateway/sas-events": { deviceId: "{{deviceId}}", sasAddress: 1, eventCode: 1, eventName: "{{eventName}}" },
    "POST /gateway/loyalty/access": { cardUid: "{{cardUid}}" },
    "POST /gateway/loyalty/state": { token: "{{playerToken}}" },
    "POST /gateway/loyalty/redeem": { ...redeem, token: "{{playerToken}}" },
    "POST /machines/:machineId/rfid": { cardUid: "{{cardUid}}", walletMode: "courtesy" },
    "PUT /machines/:id/status": { status: "disconnected" },
    "PUT /machines/:id": { name: "{{machineName}}", zone: "A", manufacturer: "NOVOMATIC", model: null, serialNumber: "{{serialNumber}}" },
    "POST /machine-sessions/machine/:machineId": { clientId: 1, cardUid: "{{cardUid}}", walletMode: "courtesy" },
    "POST /machine-sessions/:sessionId/load-funds": { amount: 100 },
    "POST /promotions": { name: "PROMOCIÓN DE PRUEBA", description: "Ejemplo", amount: 100, status: "draft", valid_from_date: "{{startDate}}", valid_until_date: "{{endDate}}", valid_from_time: null, valid_until_time: null, auto_activate: 0, forfeit_winnings_on_expiration: 1, reuse_locked_winnings: 1, delivery_mode: "operator" },
    "PATCH /promotions/:promotionId/catalog-status": { status: "inactive" },
    "POST /promotions/:promotionId/clients/:clientId/assign": { assignmentType: "manual", activateIfNone: false, requestId: "{{requestKey}}" },
    "POST /promotions/clients/:clientId/:clientPromotionId/cancel": { reason: "{{reason}}" },
    "POST /promotions/clients/:clientId/:clientPromotionId/replay-policy": { enabled: false },
    "POST /rules": { name: "REGLA DE DEPÓSITO", description: "Condición para vincular en campañas", rule_type: "category", event: "deposit_created", conditions: [{ parameter: "deposit_amount", operator: ">=", value: 100 }], actions: [], status: "inactive", analysis_scope: "business_day", recurrence: "per_event" },
    "PATCH /rules/:ruleId/status": { status: "inactive" },
    "POST /rules/test/event": { event: "{{ruleEvent}}", clientId: 1, context: {} },
    "PUT /crm/updateCategory": { client_ids: [1], category: "{{category}}" },
    "POST /audit/tickets/pdf": { ticketIds: ["{{ticketId}}"] },
    "POST /audit/exclusions/preview": exclusion,
    "POST /audit/exclusions/preview/details": { ...exclusion, clientId: 1, generation: "{{auditGeneration}}", fingerprint: "{{auditFingerprint}}", page: 1, pageSize: 50 },
    "POST /audit/exclusions": { ...exclusion, ...auditApproval },
    "PUT /audit/permissions/:id": { canExclude: false },
    "POST /audit/exclusions/:lotId/recovery/preview": {},
    "POST /audit/exclusions/:lotId/recovery": auditApproval,
    "POST /recovery/sessions/:id/exceptional-reviews": { notes: "{{reason}}", assessment: "unknown", physicalCreditAmount: null, physicalInspectionPerformed: false },
    "POST /recovery/exceptional-reviews/:id/acknowledge": { notes: "{{reason}}" },
    "POST /recovery/sessions/:id": { reason: "{{reason}}" },
    "POST /recovery/batches": { sessionIds: [1], reason: "{{reason}}" },
    "POST /recovery/sessions/:id/resolutions": attestation,
    "POST /recovery/resolutions/:id/approve": attestation,
    "POST /recovery/sessions/:id/settlement-preview": { mode: "sas", reason: "{{reason}}", rebuild: false },
    "POST /recovery/settlements/:id/approve": { snapshotHash: "{{snapshotHash}}", acceptRetainedMachine: false },
    "PUT /card-security/:id/enable": { reason: "{{reason}}", adminPassword: "{{adminPassword}}" },
    "PUT /card-security/:id/revoke": { reason: "{{reason}}", adminPassword: "{{adminPassword}}" },
};

const noBody = new Set([
    "POST /auth/signout", "POST /audit/sync", "POST /loyalty/redemptions/:id/deliver", "GET /health",
    "POST /days/operationDate", "POST /machine-sessions/:id/close", "POST /machine-sessions/:id/cancel", "DELETE /promotions/:promotionId", "POST /promotions/clients/:clientId/sync", "POST /promotions/clients/:clientId/:clientPromotionId/activate", "DELETE /rules/:ruleId", "POST /rules/pending-grants/:claimId/confirm",
    "POST /recovery/sessions/:id/diagnose", "POST /recovery/jobs/:id/reconcile-loads", "POST /recovery/jobs/:id/run", "POST /recovery/batches/:id/run", "POST /recovery/settlements/:id/resume", "POST /recovery/settlements/:id/release", "POST /recovery/settlements/:id/collect-residual", "PUT /card-security/:id/pin", "POST /card-security/:id/authorize",
]);

const queries = {
    "/searchClient": ["nombre", "primer_apellido", "segundo_apellido", "celular", "curp", "nacimiento", "card_uid"],
    "/kpis": ["startDate", "endDate", "card_uid"], "/kpis/daily": ["startDate", "endDate", "card_uid"],
    "/countRegisterClientes": ["startDate", "endDate"], "/reporteMensual": ["startDate", "endDate"],
    "/days": ["startDate", "endDate"], "/cashier/reportByDate": ["startDate", "endDate", "cashierType", "userId"], "/sales/receipts": ["business_date", "limit"],
    "/cashier/funds": ["cashierSessionId"], "/cashier/allSessionsPerDay": ["date"], "/cashier/cashBalance": ["date"], "/cashier/countOpenSessions": ["date"], "/cashier/countClosedSessions": ["date"],
    "/transacciones": ["business_date"], "/sales/audit": ["business_date"], "/dailyReport": ["startDate", "endDate"], "/dailyReport/pdf": ["startDate", "endDate"],
    "/loyalty/reports": ["startDate", "endDate"], "/sas/status": ["machineId"], "/gateway/player-display": ["sessionId"],
    "/gateway/sas-events": ["startDate", "endDate", "gatewayId"], "/gateway/:id/sas-events": ["startDate", "endDate"], "/machines/:machineId/sas-events": ["startDate", "endDate"],
    "/machine-sessions/dailyReport": ["startDate", "endDate", "client_id", "promotion_id", "machine_id", "zone"], "/machine-sessions/monthlyReport": ["startDate", "endDate", "client_id", "promotion_id", "machine_id"],
    "/promotions/allPromotions": ["startDate", "endDate"], "/promotions/clients/reportByDate": ["startDate", "endDate", "clientId"], "/rules/created-report": ["startDate", "endDate"], "/rules/created-report/:ruleId/executions": ["startDate", "endDate"],
    "/crm": ["startDate", "endDate", "lastSaleStartDate", "lastSaleEndDate", "nombre", "primer_apellido", "segundo_apellido", "nacimiento", "celular", "registro", "genero", "category", "efectivo", "tarjeta", "dolares", "cortesia", "totalVentas", "pago", "pago_balance", "pago_promotion_withdrawable", "pago_courtesy", "jackpot", "balance_coin_in_amount", "balance_machine_win", "promotion_coin_in_amount", "promotion_machine_win", "promotion_withdrawable_coin_in_amount", "promotion_withdrawable_machine_win", "courtesy_coin_in_amount", "courtesy_machine_win", "coin_in_amount", "coin_out_amount"], "/recovery/compensations": ["startDate", "endDate"], "/recovery/compensations.csv": ["startDate", "endDate"],
    "/audit/clients": ["search", "page", "pageSize"], "/audit/tickets": ["startDate", "endDate", "clientId", "page", "pageSize"], "/audit/reports": ["startDate", "endDate", "clientId"], "/audit/reports/facts": ["startDate", "endDate", "clientId", "page", "pageSize"], "/audit/reports/export/:format": ["startDate", "endDate"], "/audit/exclusions": ["page", "pageSize"], "/audit/excluded": ["page", "pageSize"], "/audit/excluded/export/:format": ["startDate", "endDate"],
    "/analytics/sessions": ["startDate", "endDate", "clientId", "machineId", "page", "pageSize"], "/analytics/registrations": ["startDate", "endDate"], "/analytics/zones": ["startDate", "endDate"], "/analytics/client-machines": ["startDate", "endDate", "clientId"], "/analytics/promotions": ["startDate", "endDate", "clientId"], "/analytics/incidents": ["startDate", "endDate"],
};

const publicRoutes = new Set(["GET /health", "GET /gateway/ping", "POST /auth/signin"]);
const groups = new Map();
const definitions = [];
const missing = [];
const sampleQuery = { date, business_date: date, card_uid: "{{cardUid}}", year: "2026", month: "11", page: "1", pageSize: "50", search: "PRUEBA", nombre: "PRUEBA" };
const folderNames = { auth: "01 - Autenticación", health: "00 - Estado del servidor", audit: "02 - Auditoría / Base B", gateway: "03 - Gateways / Raspberry Pi", machines: "04 - Máquinas", "machine-sessions": "05 - Sesiones de máquinas", sales: "06 - Caja / Ventas", cashier: "07 - Turnos de caja", days: "08 - Días operativos", loyalty: "09 - Puntos, campañas y marketing", promotions: "10 - Promociones", rules: "11 - Reglas", crm: "12 - CRM", settings: "13 - Configuración", recovery: "14 - Recuperación", "card-security": "15 - Seguridad de tarjetas" };
for (const route of routes) {
    const key = `${route.method} ${route.path}`;
    const signed = /\bverifyGateway\b/.test(route.middleware);
    const mutation = !["GET", "HEAD"].includes(route.method);
    const headers = [{ key: "Accept", value: /\/pdf$/.test(route.path) ? "application/pdf" : "application/json" }];
    if (mutation && route.path !== "/ocr") headers.push({ key: "Content-Type", value: "application/json" });
    if (!publicRoutes.has(key) && !signed && mutation) headers.push({ key: "X-CSRF-Token", value: "{{csrfToken}}" });
    if (signed) for (const [key, value] of [["X-Gateway-Device", "{{deviceId}}"], ["X-Gateway-Timestamp", "{{gatewayTimestamp}}"], ["X-Gateway-Nonce", "{{gatewayNonce}}"], ["X-Gateway-Signature", "{{gatewaySignature}}"]]) headers.push({ key, value });
    if (["POST /sales", "POST /sales/card-replacement"].includes(key)) headers.push({ key: "Idempotency-Key", value: "{{requestKey}}" });
    const params = [...route.path.matchAll(/:([a-zA-Z][a-zA-Z0-9_]*)/g)].map((match) => ({ key: match[1], value: `{{${match[1]}}}`, description: "Sustituir por el identificador del registro de prueba." }));
    const query = (queries[route.path.replace(/^\/audit\/production/, "")] || []).map((key) => ({ key, value: sampleQuery[key] || `{{${key}}}`, disabled: !["startDate", "endDate", "date", "business_date", "year", "month"].includes(key) && !(route.path === "/sas/status" && key === "machineId") && !(route.path === "/searchClient" && key === "nombre") && !(route.path === "/cashier/funds" && key === "cashierSessionId") }));
    const queryText = query.filter((item) => !item.disabled).map((item) => `${item.key}=${item.value}`).join("&");
    const url = `{{baseUrl}}${route.path.replace(/:([a-zA-Z][a-zA-Z0-9_]*)/g, "{{$1}}")}` + (queryText ? `?${queryText}` : "");
    const role = route.path === "/loyalty/settings" ? "admin" : route.middleware.match(/allowRoles\(([^)]*)\)/)?.[1];
    const description = [`Origen: backend/src/${route.source}.`, publicRoutes.has(key) ? "Pública." : signed ? "Autenticación HMAC del casino-node. Los valores de firma son variables vacías: usar la credencial y el cliente oficial del dispositivo. Los reportes y recibos deben proceder del hardware real." : "Sesión de usuario mediante cookie cw_session (Postman la guarda al iniciar sesión). Las modificaciones requieren X-CSRF-Token; respetar el rol y las autorizaciones adicionales del backend.", role ? `Roles de la ruta: ${role}.` : "", mutation ? "Ejemplo para entorno de prueba. No ejecutar mutaciones contra datos operativos sin revisar los identificadores y el importe." : "Consulta de lectura.", route.path.endsWith("/:id/pin") || route.path.endsWith("/:id/authorize") ? "Endpoint retirado: devuelve 410. Se conserva únicamente como referencia de compatibilidad." : ""].filter(Boolean).join("\n\n");
    const request = { method: route.method, header: headers, url: { raw: url, host: ["{{baseUrl}}"], path: route.path.split("/").filter(Boolean).map((part) => part.startsWith(":") ? `{{${part.slice(1)}}}` : part), ...(query.length ? { query } : {}) }, description };
    if (route.path === "/ocr") request.body = { mode: "formdata", formdata: ["FrontFile", "BackFile"].map((key) => ({ key, type: "file", src: [] })) };
    else if (mutation) {
        const example = body[key];
        if (example === undefined && !noBody.has(key)) missing.push(key);
        request.body = { mode: "raw", raw: JSON.stringify(example || {}, null, 4), options: { raw: { language: "json" } } };
    }
    const item = { name: key, request, response: [] };
    if (key === "POST /auth/signin" || key === "GET /auth/session") item.event = [{ listen: "test", script: { type: "text/javascript", exec: ["if (pm.response.code === 200) {", "    const data = pm.response.json();", "    if (data.csrfToken) pm.collectionVariables.set('csrfToken', data.csrfToken);", "    if (data.user && data.user.id) pm.collectionVariables.set('userId', String(data.user.id));", "}"] } }];
    let folder = folderNames[route.path.split("/")[1]] || `16 - ${route.path.split("/")[1]}`;
    if (signed) folder = "17 - Casino-node (HMAC, requiere dispositivo)";
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(item);
    definitions.push({ method: route.method, path: route.path, auth: publicRoutes.has(key) ? "public" : signed ? "gateway HMAC" : "session cookie", variables: params.map((parameter) => parameter.key) });
}

const vars = { baseUrl: "http://localhost:8081/api", username: "", password: "", adminPassword: "", csrfToken: "", newUsername: "", newPassword: "", userId: "1", businessDate: "2026-11-26", startDate: "2026-11-01", endDate: "2026-11-26", id: "1", clientId: "1", machineId: "1", gatewayId: "1", sessionId: "1", ruleId: "1", promotionId: "1", clientPromotionId: "1", commandId: "1", claimId: "1", lotId: "1", ticketId: "", format: "pdf", key: "", cardUid: "", card_uid: "", newCardUid: "", curp: "", requestKey: "ejemplo-solicitud-local-001", reason: "", assignedIp: "192.168.1.120", deviceId: "", serialNumber: "", macAddress: "", machineName: "", gatewayTimestamp: "", gatewayNonce: "", gatewaySignature: "", playerToken: "", diagnosticFromNode: "", receiptFromNode: "", imageData: "", eventName: "", ruleEvent: "", category: "", auditGeneration: "", auditFingerprint: "", snapshotHash: "" };
const collection = { info: { name: "CasinoWallet2 v4.0.0 - API", description: "Colección local generada a partir de las rutas del backend. Inicia sesión primero; no contiene contraseñas, cookies ni claves reales. La base URL apunta al proxy de desarrollo. Las respuestas dependen de los registros, roles y estado del sistema.", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" }, variable: Object.entries(vars).map(([key, value]) => ({ key, value, type: "string" })), item: [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, item]) => ({ name, item })) };
const referenced = new Set([...JSON.stringify(collection.item).matchAll(/\{\{([a-zA-Z][a-zA-Z0-9_]*)\}\}/g)].map((match) => match[1]));
for (const key of referenced) {
    if (!Object.hasOwn(vars, key)) collection.variable.push({ key, value: "", type: "string" });
}
const routeKeys = new Set(definitions.map((route) => `${route.method} ${route.path}`));
if (routeKeys.size !== definitions.length) throw new Error("Hay rutas duplicadas");
const previous = JSON.parse(read(path.resolve(root, "../tests/fixtures/api-inventory.json")));
for (const route of previous) {
    if (!routeKeys.has(`${route.method} ${route.path}`)) throw new Error(`Falta una ruta del inventario: ${route.method} ${route.path}`);
}
if (missing.length) throw new Error(`Rutas sin ejemplo de body: ${missing.join(", ")}`);
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, "CasinoWallet2.postman_collection.json"), JSON.stringify(collection, null, 4) + "\n");
fs.writeFileSync(path.join(output, "CasinoWallet2.api-inventory.json"), JSON.stringify(definitions, null, 4) + "\n");
console.log(`Rutas: ${routes.length}; carpetas: ${groups.size}; ejemplos pendientes: ${missing.length}`);
if (missing.length) console.log(missing.join("\n"));
