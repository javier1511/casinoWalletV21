import db from "../database/db.js";
import { AUDIT_ROLES, ROLES } from "../config/roles.js";
import { logSecurityIncident } from "./securityCoordination.service.js";

const ROLE_PERMISSIONS_KEY = "role_permissions_v1";

export const CONFIGURABLE_ROLES = Object.freeze([
    {
        role: ROLES.USER,
        label: "Cajero / Vendedor",
        description:
            "Aplica por igual a usuarios de tipo Cajero (caja) y Vendedor (vendedor).",
    },
    {
        role: ROLES.MODERATOR,
        label: "Supervisor",
        description:
            "Supervisión de sala, indicadores, alertas SAS y control de tarjetas.",
    },
    {
        role: ROLES.MARKETING,
        label: "Marketing",
        description: "Campañas, comunicaciones, envío SMS y promociones.",
    },
    {
        role: ROLES.SYSTEMS,
        label: "Sistemas",
        description: "Infraestructura técnica: gateways, máquinas y monitoreo SAS.",
    },
]);

export const CONFIGURABLE_ROLE_SET = new Set(
    CONFIGURABLE_ROLES.map((item) => item.role),
);

export const LOCKED_ROLES = Object.freeze([
    {
        role: ROLES.ADMIN,
        label: "Administrador",
        reason:
            "Conserva siempre acceso completo a la operación, usuarios y configuración de permisos para evitar auto-bloqueos.",
    },
    {
        role: ROLES.SUPERADMIN,
        label: "Superadministrador",
        reason:
            "Aislado a Auditoría (Base B), Wagering de Balance, Centro de Seguridad y reportes auditados.",
    },
    {
        role: ROLES.AUDITOR,
        label: "Auditor",
        reason:
            "Aislado a consulta de solo lectura sobre reportes proyectados en Base B.",
    },
]);

export const PERMISSION_CATALOG = Object.freeze([
    {
        key: "cashier_sessions",
        group: "Caja y operación",
        label: "Sesiones de cajeros",
        description:
            "Abrir y cerrar turno de caja, ver sesiones abiertas/cerradas y balance operativo del día.",
        pages: ["cashiersSessions.html"],
        defaultRoles: [ROLES.USER],
    },
    {
        key: "cashier_sales",
        group: "Caja y operación",
        label: "Ventas y caja (depósitos, pagos y fondo de caja)",
        description:
            "Registrar ventas/depósitos, pagos/retiros, consultar tarjeta RFID, activar promociones en caja y registrar fondos de caja.",
        pages: ["ventas.html"],
        defaultRoles: [ROLES.USER],
    },
    {
        key: "cashier_days",
        group: "Caja y operación",
        label: "Días operativos (abrir, cerrar y reabrir)",
        description:
            "Consultar historial y abrir, cerrar o reabrir el día operativo del casino.",
        pages: ["dias.html"],
        defaultRoles: [],
    },
    {
        key: "cashier_transactions",
        group: "Caja y operación",
        label: "Transacciones y cancelaciones",
        description:
            "Consultar historial de transacciones, transacciones canceladas y cancelar operaciones.",
        pages: ["transacciones.html", "transaccionesCanceladas.html"],
        defaultRoles: [],
    },
    {
        key: "clients_manage",
        group: "Clientes y tarjetas",
        label: "Clientes (registro, búsqueda y reporte)",
        description:
            "Alta de clientes con OCR/INE, edición de datos, búsqueda de clientes y reporte de registros.",
        pages: ["registro.html", "clients.html", "registeredClientsReport.html"],
        defaultRoles: [],
    },
    {
        key: "cards_security",
        group: "Clientes y tarjetas",
        label: "Estado y bloqueo de tarjetas",
        description:
            "Consultar estado, bloquear/rehabilitar tarjetas RFID y autorizar reposición de tarjeta.",
        pages: ["seguridadTarjetas.html"],
        defaultRoles: [ROLES.MODERATOR],
    },
    {
        key: "room_indicators",
        group: "Sala, máquinas y SAS",
        label: "Indicadores y sala (zonas, clientes/máquina y Mapa 3D)",
        description:
            "Máquinas por zona, clientes por máquina, estado de la sala en mapa 3D y atención de alertas de sala.",
        pages: [
            "reporteZonas.html",
            "reporteClienteMaquinas.html",
            "saludSala.html",
        ],
        defaultRoles: [ROLES.MODERATOR, ROLES.SYSTEMS],
    },
    {
        key: "sas_recovery",
        group: "Sala, máquinas y SAS",
        label: "Alertas SAS, incidencias y recuperación de fondos",
        description:
            "Panel de alertas/recuperaciones SAS e historial de incidencias y ajustes de sesiones.",
        pages: ["operacionesSas.html", "reporteIncidenciasSesiones.html"],
        defaultRoles: [ROLES.MODERATOR],
    },
    {
        key: "machines_view",
        group: "Sala, máquinas y SAS",
        label: "Máquinas y sesiones de máquinas",
        description:
            "Consultar máquinas, eventos SAS por máquina y reportes/consultas de sesiones de juego.",
        pages: [
            "machines.html",
            "sasEventsByMachineId.html",
            "machineSessions.html",
            "machinesDailyReportByDate.html",
            "machinesSessionsMonthlyReport.html",
            "machineSessionsByMachine.html",
            "machineSessionsByClient.html",
            "machineSessionById.html",
        ],
        defaultRoles: [ROLES.SYSTEMS],
    },
    {
        key: "machines_admin",
        group: "Sala, máquinas y SAS",
        label: "Administrar máquinas (modificar configuración y estado)",
        description:
            "Editar datos técnicos, zona, protocolo y estado administrativo de las máquinas.",
        pages: ["modifyMachine.html"],
        defaultRoles: [ROLES.SYSTEMS],
    },
    {
        key: "gateways_view",
        group: "Sala, máquinas y SAS",
        label: "Gateways (consulta, comandos e historial de eventos)",
        description:
            "Consultar estado de gateways Raspberry, historial de comandos y eventos registrados.",
        pages: [
            "gateways.html",
            "gatewaysCommandsHistory.html",
            "gatewaysEvents.html",
        ],
        defaultRoles: [ROLES.SYSTEMS],
    },
    {
        key: "gateways_admin",
        group: "Sala, máquinas y SAS",
        label: "Administrar gateways y eventos SAS",
        description:
            "Crear credenciales de Raspberry, autorizar/configurar gateways, enviar comandos y ver eventos SAS.",
        pages: ["gateways.html", "sasEvents.html"],
        defaultRoles: [ROLES.SYSTEMS],
    },
    {
        key: "promotions_view",
        group: "Promociones, Marketing y Lealtad",
        label: "Promociones (consulta, estado e historial)",
        description:
            "Ver estado de activación automática, historial por cliente, reporte por fecha e historial de creadas.",
        pages: [
            "estadoPromociones.html",
            "promotionHistoryClients.html",
            "promotionReportByDate.html",
            "createdPromotionsHistory.html",
        ],
        defaultRoles: [],
    },
    {
        key: "promotions_manage",
        group: "Promociones, Marketing y Lealtad",
        label: "Crear y gestionar promociones",
        description:
            "Crear nuevas promociones y cancelar promociones asignadas a clientes.",
        pages: ["createPromotion.html"],
        defaultRoles: [],
    },
    {
        key: "marketing_campaigns",
        group: "Promociones, Marketing y Lealtad",
        label: "Campañas y Marketing (comunicaciones y SMS)",
        description:
            "Administrar campañas de marketing, actividades, comunicaciones y envío de SMS vía Contacta.mx.",
        pages: ["campanas.html", "marketing.html"],
        defaultRoles: [ROLES.MARKETING],
    },
    {
        key: "loyalty_program",
        group: "Promociones, Marketing y Lealtad",
        label: "Programa de lealtad (puntos, catálogo, canjes y reporte)",
        description:
            "Consultar puntos de clientes, administrar catálogo de recompensas, gestionar canjes y ver reporte de puntos.",
        pages: ["lealtad.html", "reportePuntos.html"],
        defaultRoles: [],
    },
    {
        key: "crm_rules",
        group: "CRM y reportes",
        label: "CRM, segmentos guardados y reglas automáticas",
        description:
            "Segmentación CRM, categorías de clientes, reglas automáticas y reporte de reglas creadas.",
        pages: [
            "crm.html",
            "segmentosCRM.html",
            "rules.html",
            "createdRulesReport.html",
        ],
        defaultRoles: [],
    },
    {
        key: "financial_reports",
        group: "CRM y reportes",
        label: "Reportes financieros y KPIs de clientes",
        description:
            "Reporte de cajas, reporte diario (y PDF), reporte mensual y KPIs acumulados/diarios de clientes.",
        pages: [
            "cashiersReport.html",
            "reporteDiario.html",
            "reporteMensual.html",
            "clientsKpisByDateAndRfid.html",
            "clientsKpisDaily.html",
        ],
        defaultRoles: [],
    },
]);

export const ALL_PERMISSION_KEYS = Object.freeze(
    PERMISSION_CATALOG.map((item) => item.key),
);
const VALID_PERMISSION_SET = new Set(ALL_PERMISSION_KEYS);

export const buildDefaultMatrix = () => {
    const matrix = {};
    for (const item of CONFIGURABLE_ROLES) {
        matrix[item.role] = PERMISSION_CATALOG.filter((perm) =>
            perm.defaultRoles.includes(item.role),
        ).map((perm) => perm.key);
    }
    return matrix;
};

const readStoredConfig = () => {
    const row = db
        .prepare("SELECT value FROM security_metadata WHERE key = ?")
        .get(ROLE_PERMISSIONS_KEY);
    if (!row?.value) {
        return { overrides: {}, updatedAt: null, updatedBy: null };
    }
    try {
        const parsed = JSON.parse(row.value);
        if (!parsed || typeof parsed !== "object") {
            return { overrides: {}, updatedAt: null, updatedBy: null };
        }
        return {
            overrides:
                parsed.overrides && typeof parsed.overrides === "object"
                    ? parsed.overrides
                    : {},
            updatedAt: parsed.updatedAt ?? null,
            updatedBy: parsed.updatedBy ?? null,
        };
    } catch {
        return { overrides: {}, updatedAt: null, updatedBy: null };
    }
};

const writeStoredConfig = (config) => {
    db.prepare(
        `
        INSERT INTO security_metadata (key, value)
        VALUES (?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value
        `,
    ).run(ROLE_PERMISSIONS_KEY, JSON.stringify(config));
};

const sanitizePermissionList = (input) => {
    if (!Array.isArray(input)) {
        throw Object.assign(new Error("La lista de permisos debe ser un arreglo"), {
            status: 400,
        });
    }
    const clean = [];
    const seen = new Set();
    for (const raw of input) {
        const key = String(raw || "").trim();
        if (!VALID_PERMISSION_SET.has(key)) {
            throw Object.assign(new Error(`Permiso desconocido: ${key}`), {
                status: 400,
            });
        }
        if (!seen.has(key)) {
            seen.add(key);
            clean.push(key);
        }
    }
    return clean;
};

export const getEffectivePermissionsForRole = (role) => {
    if (role === ROLES.ADMIN) {
        return [...ALL_PERMISSION_KEYS];
    }
    if (!CONFIGURABLE_ROLE_SET.has(role)) {
        return [];
    }
    const defaults = buildDefaultMatrix();
    const { overrides } = readStoredConfig();
    if (Array.isArray(overrides[role])) {
        return overrides[role].filter((key) => VALID_PERMISSION_SET.has(key));
    }
    return defaults[role] || [];
};

export const roleHasAnyPermission = (role, permissionKeys = []) => {
    if (!role || AUDIT_ROLES.includes(role)) {
        return false;
    }
    if (role === ROLES.ADMIN) {
        return true;
    }
    if (!CONFIGURABLE_ROLE_SET.has(role)) {
        return false;
    }
    const granted = new Set(getEffectivePermissionsForRole(role));
    return permissionKeys.some((key) => granted.has(key));
};

export const getRolePermissionsMatrix = () => {
    const defaults = buildDefaultMatrix();
    const stored = readStoredConfig();
    const matrix = {};
    for (const item of CONFIGURABLE_ROLES) {
        matrix[item.role] = getEffectivePermissionsForRole(item.role);
    }
    return {
        roles: CONFIGURABLE_ROLES,
        lockedRoles: LOCKED_ROLES,
        catalog: PERMISSION_CATALOG,
        defaults,
        matrix,
        updatedAt: stored.updatedAt,
        updatedBy: stored.updatedBy,
    };
};

export const updateRolePermissions = (role, permissions, actorId) => {
    const cleanRole = String(role || "").trim();
    if (!CONFIGURABLE_ROLE_SET.has(cleanRole)) {
        throw Object.assign(
            new Error(
                "Este rol tiene permisos protegidos y no puede modificarse desde el panel",
            ),
            { status: 400 },
        );
    }
    const sanitized = sanitizePermissionList(permissions);
    const previous = getEffectivePermissionsForRole(cleanRole);
    const stored = readStoredConfig();
    const nowIso = new Date().toISOString();

    db.transaction(() => {
        const nextConfig = {
            overrides: {
                ...stored.overrides,
                [cleanRole]: sanitized,
            },
            updatedAt: nowIso,
            updatedBy: actorId ?? null,
        };
        writeStoredConfig(nextConfig);
        logSecurityIncident({
            eventType: "role_permissions_updated",
            actorId,
            detail: {
                role: cleanRole,
                previousCount: previous.length,
                nextCount: sanitized.length,
                added: sanitized.filter((k) => !previous.includes(k)),
                removed: previous.filter((k) => !sanitized.includes(k)),
            },
        });
    }).immediate();

    return getRolePermissionsMatrix();
};

export const resetRolePermissions = (role = null, actorId = null) => {
    const cleanRole = role ? String(role).trim() : null;
    if (cleanRole && !CONFIGURABLE_ROLE_SET.has(cleanRole)) {
        throw Object.assign(new Error("Rol no configurable"), { status: 400 });
    }
    const stored = readStoredConfig();
    const nowIso = new Date().toISOString();

    db.transaction(() => {
        const nextOverrides = { ...stored.overrides };
        if (cleanRole) {
            delete nextOverrides[cleanRole];
        } else {
            for (const item of CONFIGURABLE_ROLES) {
                delete nextOverrides[item.role];
            }
        }
        writeStoredConfig({
            overrides: nextOverrides,
            updatedAt: nowIso,
            updatedBy: actorId ?? null,
        });
        logSecurityIncident({
            eventType: "role_permissions_reset",
            actorId,
            detail: {
                scope: cleanRole || "all",
            },
        });
    }).immediate();

    return getRolePermissionsMatrix();
};

export const requirePermission = (...permissionKeys) => {
    return (req, res, next) => {
        if (roleHasAnyPermission(req.user?.role, permissionKeys)) {
            return next();
        }
        return res.status(403).json({
            ok: false,
            code: "PERMISSION_DENIED",
            message: "No tienes permisos para esta acción",
        });
    };
};

export const requirePermissionOrRoles = (permissionKeys = [], extraRoles = []) => {
    return (req, res, next) => {
        const role = req.user?.role;
        if (
            extraRoles.includes(role) ||
            roleHasAnyPermission(role, permissionKeys)
        ) {
            return next();
        }
        return res.status(403).json({
            ok: false,
            code: "PERMISSION_DENIED",
            message: "No tienes permisos para esta acción",
        });
    };
};
