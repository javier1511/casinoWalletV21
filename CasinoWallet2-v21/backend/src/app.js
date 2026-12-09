import operationsRoutes from "./operations/operations.routes.js";
import auditRoutes from "./audit/audit.routes.js";
import auditProductionRoutes from "./audit/auditProduction.routes.js";
import { frontendRoot } from "./config/paths.js";
import path from "node:path";
import fs from "node:fs";
import helmet from "helmet";
import { originGuard } from "./security/browserSession.js";
import { verifyToken, allowRoles } from "./security/sessionAuth.js";
import { requirePermission } from "./security/rolePermissions.service.js";
import recoveryRoutes from "./recovery/recovery.routes.js";
import cardSecurityRoutes from "./security/cardSecurity.routes.js";
import securityOverviewRoutes from "./security/securityOverview.routes.js";
import express from "express";
import morgan from "morgan";
import cors from "cors";
import authRoute from "./routes/auth.routes.js";
import usersRoute from "./routes/users.routes.js";
import permissionsRoute from "./routes/permissions.routes.js";
import countRegisterClientesRoute from "./routes/countRegisterClients.routes.js";
import registerRoute from "./routes/register.routes.js";
import ocrRoute from "./routes/ocr.routes.js";
import rfidRoute from "./routes/rfid.routes.js";
import salesRoute from "./routes/sales.routes.js";
import balanceWageringRoute from "./routes/balanceWagering.routes.js";
import loyaltyRoutes from "./loyalty/loyalty.routes.js";
import businessDaysRoute from "./routes/businessDays.routes.js";
import cashierSessionRoute from "./routes/cashierSessions.routes.js";
import transaccionesRoute from "./routes/transaccciones.routes.js";
import dailyReportRoute from "./routes/dailyReport.routes.js";
import searchClientsRoute from "./routes/clients.routes.js";
import clientsKpisRoute from "./routes/clientsKpis.routes.js";
import reporteMensualRoute from "./routes/reporteMensual.routes.js";
import sasRoutes from "./routes/sas.routes.js";
import gatewayRoutes from "./gateway/gateway.routes.js";
import machineRoutes from "./gateway/machine.routes.js";
import machineSessionsRoutes from "./gateway/machineSessions.routes.js";
import promotionsRoutes from "./promotions/promotions.routes.js";
import crmRoutes from "./routes/crm.routes.js";
import rulesRoutes from "./routes/rules.routes.js";
import fiscalRoutes from "./fiscal/fiscal.routes.js";
import receiptTemplateRoutes from "./receipts/receiptTemplates.routes.js";
import smsRoutes from "./routes/sms.routes.js";
const app = express();
if (process.env.TRUST_PROXY === "1") {
    app.set("trust proxy", 1);
}
app.disable("x-powered-by");
// El navegador usa /api en el mismo origen; las rutas antiguas y HMAC se conservan.
app.use((req, res, next) => {
    if (req.url.startsWith("/api/")) {
        req.url = req.url.slice(4);
    }
    next();
});
app.use(
    helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", "data:", "blob:"],
                fontSrc: ["'self'"],
                connectSrc: ["'self'"],
                objectSrc: ["'none'"],
                frameAncestors: ["'none'"],
                upgradeInsecureRequests:
                    process.env.NODE_ENV === "production" ? [] : null,
            },
        },
        strictTransportSecurity: process.env.NODE_ENV === "production",
        // Permite que popups de captura en otro origen (IdentiFlow /sesion.html) conserven window.opener para postMessage.
        crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
    }),
);
app.use(originGuard);

/* =========================================================
   MIDDLEWARES
========================================================= */

app.use(
    express.json({
        limit: "1mb",
        verify(req, res, buffer) {
            req.rawBody = buffer.toString("utf8");
        },
    }),
);
app.use(morgan("dev"));
app.use(
    cors({
        credentials: true,
        origin(origin, callback) {
            const allowed = (process.env.WEB_ORIGINS || "")
                .split(",")
                .map((v) => {
                    return v.trim();
                });
            callback(null, !origin || allowed.includes(origin));
        },
    }),
);

/* =========================================================
   AUTH
========================================================= */

app.use("/auth", authRoute);
app.use("/users", usersRoute);
app.use("/permissions", permissionsRoute);
app.use("/audit/production", auditProductionRoutes);
app.use("/audit", auditRoutes);

/* =========================================================
   CLIENTS
========================================================= */

app.use("/countRegisterClientes", countRegisterClientesRoute);
app.use("/register", registerRoute);
app.use("/searchClient", searchClientsRoute);
app.use("/kpis", clientsKpisRoute);
app.use("/reporteMensual", reporteMensualRoute);

/* =========================================================
   OCR / RFID
========================================================= */

app.use("/ocr", verifyToken, ocrRoute);
app.use("/rfid", rfidRoute);

/* =========================================================
   SALES
========================================================= */

app.use("/sales", salesRoute);
app.use("/settings/balance-wagering", balanceWageringRoute);
app.use("/fiscal", fiscalRoutes);
app.use("/receipt-templates", receiptTemplateRoutes);
app.use("/loyalty", loyaltyRoutes);
app.use("/days", businessDaysRoute);
app.use("/cashier", cashierSessionRoute);
app.use("/transacciones", transaccionesRoute);
app.use("/dailyReport", dailyReportRoute);

/* =========================================================
   SAS
========================================================= */

app.use("/sas", sasRoutes);

/* =========================================================
   GATEWAYS

   Raspberry / infraestructura
========================================================= */

app.use("/gateway", gatewayRoutes);

/* =========================================================
   MACHINES

   Tragamonedas / SAS / meters
========================================================= */

app.use("/machines", machineRoutes);

/* =========================================================
   MACHINE SESSIONS

   Sesiones de juego / fondos
========================================================= */

app.use("/machine-sessions", machineSessionsRoutes);
app.use("/analytics", operationsRoutes);

/* =========================================================
   PROMOTIONS
========================================================= */

app.use("/promotions", promotionsRoutes);

/* =========================================================
   RULES

   Motor compartido:
   - categorías dinámicas
   - SMS
========================================================= */

app.use("/rules", rulesRoutes);

/* =========================================================
   CRM
========================================================= */

app.use("/crm", verifyToken, requirePermission("crm_rules"), crmRoutes);
app.use("/sms", smsRoutes);
app.use("/recovery", recoveryRoutes);
app.use("/card-security", cardSecurityRoutes);
app.use("/security", securityOverviewRoutes);
const dist = path.join(frontendRoot, "dist");
if (fs.existsSync(path.join(dist, "index.html"))) {
    app.use(
        express.static(dist, {
            index: "index.html",
            dotfiles: "deny",
            setHeaders(res, file) {
                res.setHeader(
                    "Cache-Control",
                    file.endsWith(".html")
                        ? "no-store"
                        : "public, max-age=31536000, immutable",
                );
            },
        }),
    );
}
app.get("/health", (req, res) => {
    return res.json({
        ok: true,
        version: "4.0.0",
    });
});
app.use((error, req, res, next) => {
    console.error("[HTTP]", error.message);
    if (!res.headersSent) {
        if (error.code === "OPERATION_CONFIGURATION_REQUIRED") {
            return res.status(409).json({ ok: false, code: error.code, message: error.userMessage, data: error.readiness });
        }
        res.status(error.status || 500).json({
            ok: false,
            message: "No se pudo completar la solicitud",
        });
    }
});
export default app;
