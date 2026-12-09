import { appendSessionEvent } from "../operations/telemetry.service.js";
import { dispatchPendingRuleEvents } from "../rules/ruleEvents.service.js";
import machineSessionsService from "./machineSessions.service.js";
import { sendOperationConfigurationError } from "../services/operationReadiness.service.js";
import {
    diagnoseSession,
    savedDiagnosis,
} from "../recovery/diagnostics.service.js";

/* =========================================================
   ERROR MAPPER
========================================================= */

const creditReadMessages = {
    SESSION_GATEWAY_UNAVAILABLE: "No se pudo conectar con el gateway de la máquina para leer el crédito SAS.",
    SESSION_GATEWAY_READ_TIMEOUT: "El gateway no respondió a tiempo a la consulta de crédito SAS.",
    SESSION_GATEWAY_CREDIT_ROUTE_MISSING: "El gateway no tiene la consulta de crédito SAS. Revisa la versión de casino-node.",
    SESSION_GATEWAY_READ_REJECTED: "El gateway rechazó la consulta de crédito SAS. Revisa el estado de la Raspberry.",
    SESSION_GATEWAY_CONFIGURATION_REQUIRED: "Revisa la configuración del gateway asignado a la máquina.",
    SESSION_GATEWAY_RESPONSE_INVALID: "El gateway devolvió una respuesta de crédito SAS inválida.",
    GATEWAY_RESPONSE_SIGNATURE_INVALID: "El backend no pudo verificar la firma de la respuesta del gateway.",
    SAS_ACCOUNTING_MACHINE_OFFLINE: "La conexión SAS de la máquina está fuera de línea.",
    SAS_ACCOUNTING_NOT_VERIFIED: "El gateway no pudo verificar la lectura contable LP1F.",
    SAS_ACCOUNTING_TIMEOUT: "La máquina tardó demasiado en responder a la consulta contable LP1F.",
    SAS_METERS_TIMEOUT: "La máquina tardó demasiado en responder a la consulta de medidores SAS.",
    SAS_AFT_NOT_SUPPORTED: "La máquina no tiene disponible la lectura de crédito AFT.",
    SAS_AFT_STATUS_TIMEOUT: "La máquina tardó demasiado en responder a la consulta de crédito AFT 74.",
    SAS_FINANCIAL_OPERATION_IN_PROGRESS: "El gateway tiene una operación SAS en curso. Espera a que termine.",
    SAS_SETTLEMENT_FRESH_READ_PROOF_INVALID: "La lectura reciente de crédito, medidores y unidad SAS no se pudo verificar.",
    SESSION_SETTLEMENT_FRESH_PROOF_REQUIRED: "El gateway no entregó una lectura reciente y coherente de crédito, medidores y unidad SAS.",
    SESSION_SAS_ADDRESS_REQUIRED: "Configura la dirección SAS de la máquina para verificar el crédito.",
    SESSION_SAS_FRAME_INVALID: "La trama SAS no coincide con la dirección o formato esperado de la máquina.",
};

const getErrorResponse = (error) => {
    const errorMap = {
            SESSION_UNVERIFIED_FUND_LOAD: [409, "Hay una carga cuyo despacho necesita conciliación."],
        MACHINE_PREEXISTING_CREDIT: [409, "La máquina tiene crédito previo. Solicita asistencia antes de iniciar."],
        SESSION_CREDIT_READ_REQUIRED: [409, Object.hasOwn(creditReadMessages, error.causeCode)
            ? creditReadMessages[error.causeCode]
            : "Falta una lectura actual y verificada del crédito SAS."],
        SESSION_GATEWAY_UPDATE_REQUIRED: [409, "Actualiza casino-node para verificar el crédito antes de operar."],
        SESSION_CREDIT_NOT_RECONCILED: [409, "Los fondos y los medidores requieren revisión."],
        SESSION_CREDIT_MACHINE_BUSY: [409, "La máquina tiene juego, una retención o un movimiento pendiente."],
        SESSION_CREDIT_METERS_CHANGED: [409, "La actividad cambió durante la verificación del crédito."],
        SESSION_PHYSICAL_CREDIT_MISMATCH: [409, "El crédito físico difiere del saldo de la sesión. Revisa Operaciones SAS."],
        SESSION_RECEIPT_AMOUNT_REVIEW: [409, "Hay un recibo de retiro. La devolución requiere conciliación en Operaciones SAS."],
        SESSION_CLOSING_IN_PROGRESS: [
            409,
            "El cierre de esta sesión ya está en proceso. Espera a que termine.",
        ],
        SESSION_CLOSING_LEASE_LOST: [
            409,
            "Otro proceso retomó el cierre. Consulta el estado de la sesión.",
        ],
        SAS_CASHOUT_AUDIT_IDENTITY_CONFLICT: [
            409,
            "La auditoría del retiro no coincide con la sesión o máquina; requiere conciliación",
        ],
        SAS_CASHOUT_EVIDENCE_UNVERIFIED: [
            409,
            "El acuse SAS no verifica la identidad e importe del retiro; conciliación requerida",
        ],
        SAS_CASHOUT_AUDIT_STATE_UNKNOWN: [
            409,
            "El estado de la auditoría del retiro es desconocido; requiere revisión",
        ],
        SAS_TRANSFER_RECONCILIATION_REQUIRED: [
            409,
            "Existe una operación AFT pendiente de conciliación en la Raspberry",
        ],
        SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING: [
            409,
            "El retiro SAS se confirmó, pero falta verificar su distribución entre carteras. No se ejecutará otro retiro.",
        ],
        SESSION_SOURCE_ATTRIBUTION_REQUIRES_REVIEW: [
            409,
            "No se pudo atribuir la actividad a las carteras. Abre la conciliación de la sesión.",
        ],
        SAS_CASHOUT_RECOVERY_FAILED: [
            409,
            "El retiro reservado no pudo recuperarse; no repetir la transferencia",
        ],
        SAS_AFT_NOT_READY: [
            409,
            "SAS todavía está inicializando la función AFT",
        ],
        SAS_AFT_NOT_SUPPORTED: [409, "La función AFT no está disponible"],
        "ID de máquina inválido": [400, "ID de máquina inválido"],
        "ID de cliente inválido": [400, "ID de cliente inválido"],
        "ID de sesión inválido": [400, "ID de sesión inválido"],
        "walletMode debe ser promotion o courtesy": [
            400,
            "walletMode debe ser promotion o courtesy",
        ],
        "Debes enviar clientId o cardUid": [
            400,
            "Debes enviar clientId o cardUid",
        ],
        "cardUid es obligatorio": [400, "cardUid es obligatorio"],
        "Máquina no encontrada": [404, "Máquina no encontrada"],
        "Gateway no encontrado": [404, "Gateway no encontrado"],
        "Cliente no encontrado": [404, "Cliente no encontrado"],
        "Sesión no encontrada": [404, "Sesión no encontrada"],
        "Tarjeta RFID no registrada": [404, "Tarjeta RFID no registrada"],
        "La máquina no está conectada por SAS": [
            409,
            "La máquina no está conectada por SAS",
        ],
        "La máquina está en mantenimiento": [
            409,
            "La máquina está en mantenimiento",
        ],
        "La máquina está deshabilitada": [409, "La máquina está deshabilitada"],
        "La máquina no está disponible": [409, "La máquina no está disponible"],
        "La sesión ya está cerrada": [409, "La sesión ya está cerrada"],
        "La máquina está siendo utilizada por otro cliente": [
            409,
            "La máquina está siendo utilizada por otro cliente",
        ],
        MACHINE_RFID_OPERATION_IN_PROGRESS: [
            409,
            "La máquina está procesando la tarjeta. Espera la confirmación.",
        ],
        SESSION_INITIAL_LOAD_NOT_CONFIRMED: [
            409,
            "La carga inicial no está confirmada. No se informa la sesión como cargada; revisa su estado antes de jugar.",
        ],
        SESSION_HAS_PENDING_FUND_LOADS: [
            409,
            "La sesión tiene una carga de fondos pendiente de confirmar",
        ],
        CLIENT_WITHOUT_AVAILABLE_FUNDS: [
            409,
            "El cliente no tiene fondos habilitados para cargar a esta máquina",
        ],
        MACHINE_DENOMINATION_NOT_CONFIGURED: [
            409,
            "La denominación SAS de la máquina todavía no está disponible",
        ],
        MACHINE_GATEWAY_NOT_CONFIGURED: [
            409,
            "La máquina no tiene un gateway asignado",
        ],
        GATEWAY_IP_NOT_AVAILABLE: [
            409,
            "El gateway no tiene una dirección IP disponible",
        ],
        SAS_METERS_REFRESH_FAILED: [
            502,
            "El gateway no pudo actualizar los meters SAS",
        ],
        INVALID_SAS_METERS_RESPONSE: [
            502,
            "El gateway devolvió una respuesta de meters SAS inválida",
        ],
    };
    if (
        error.message?.startsWith(
            "SESSION_CASHOUT_LEGACY_RECONCILIATION_REQUIRED_",
        )
    ) {
        return {
            status: 409,
            message:
                "Cashout reservado antes de la auditoría: falta evidencia de despacho. No se reenvió SAS ni se cerró la sesión.",
        };
    }
    if (error.message?.startsWith("SESSION_CASHOUT_RECONCILIATION_REQUIRED_")) {
        return {
            status: 409,
            message:
                "El cashout reservado no coincide con el último ciclo AFT; requiere conciliación sin reenviar dinero",
        };
    }
    const mapped = errorMap[error.message];
    if (mapped) {
        return {
            status: mapped[0],
            message: mapped[1],
        };
    }

    /*
     * Algunos mensajes incluyen datos dinámicos.
     */

    if (error.message?.startsWith("La máquina ya está ocupada")) {
        return {
            status: 409,
            message: error.message,
        };
    }
    if (error.message?.startsWith("El cliente ya tiene una sesión activa")) {
        return {
            status: 409,
            message: error.message,
        };
    }

    /*
     * AbortSignal.timeout() puede provocar TimeoutError
     * cuando el servidor central no consigue respuesta
     * de la Raspberry dentro del tiempo configurado.
     */

    if (error.name === "TimeoutError") {
        return {
            status: 504,
            message: "Tiempo de espera agotado consultando los meters SAS",
        };
    }

    /*
     * fetch() normalmente lanza TypeError cuando
     * no puede conectarse al gateway.
     */

    if (error instanceof TypeError) {
        return {
            status: 502,
            message:
                "No se pudo establecer comunicación con el gateway de la máquina",
        };
    }
    return {
        status: 500,
        message: error.message ?? "Error interno del servidor",
    };
};

/* =========================================================
   ABRIR SESIÓN

   POST /machines/:machineId/sessions
========================================================= */

export const openMachineSession = async (req, res) => {
    try {
        const machineId = Number(req.params.machineId);
        const { clientId, cardUid, walletMode } = req.body ?? {};
        const result = await machineSessionsService.openSession({
            machineId,
            clientId: clientId ?? null,
            cardUid: cardUid ?? null,
            walletMode: walletMode ?? null,
        });
        let rulesResult = null;
        try {
            rulesResult = dispatchPendingRuleEvents({
                clientId: Number(
                    Number(result.client?.id ?? result.session?.client_id),
                ),
            });
        } catch (rulesError) {
            console.error(
                "Error procesando reglas de sesión iniciada:",
                rulesError,
            );
        }
        result.rules = rulesResult;
        return res.status(201).json({
            ok: true,
            message: "Sesión de máquina iniciada correctamente",
            data: result,
        });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        console.error("Error iniciando sesión de máquina:", error);
        const mapped = getErrorResponse(error);
        return res.status(mapped.status).json({
            ok: false,
            message: mapped.message,
        });
    }
};

/* =========================================================
   CERRAR SESIÓN

   POST /machine-sessions/:id/close
========================================================= */

export const closeMachineSession = async (req, res) => {
    try {
        const result = await machineSessionsService.closeSession(req.params.id);
        // closeSession despacha el evento persistente compartido por todas
        // las vías. No volver a llamar processEvent aquí: duplicaría acciones.
        return res.status(200).json({
            ok: true,
            message: "Sesión cerrada correctamente",
            data: result,
        });
    } catch (error) {
        appendSessionEvent(Number(req.params.id), "close_failed", {
            code: error.message,
            causeCode: error.causeCode || error.cause?.message,
        });
        console.error("Error cerrando sesión de máquina:", error);
        const mapped = getErrorResponse(error);
        return res.status(mapped.status).json({
            ok: false,
            message: mapped.message,
        });
    }
};

/* =========================================================
   CANCELAR SESIÓN

   POST /machine-sessions/:id/cancel
========================================================= */

export const cancelMachineSession = (req, res) => {
    try {
        const session = machineSessionsService.cancelSession(req.params.id);
        return res.status(200).json({
            ok: true,
            message: "Sesión cancelada correctamente",
            data: {
                session,
            },
        });
    } catch (error) {
        console.error("Error cancelando sesión de máquina:", error);
        const mapped = getErrorResponse(error);
        return res.status(mapped.status).json({
            ok: false,
            message: mapped.message,
        });
    }
};

/* =========================================================
   OBTENER SESIÓN POR ID

   GET /machine-sessions/:id
========================================================= */

export const getMachineSessionById = (req, res) => {
    try {
        const session = machineSessionsService.getSessionById(req.params.id);
        if (!session) {
            return res.status(404).json({
                ok: false,
                message: "Sesión no encontrada",
            });
        }
        return res.status(200).json({
            ok: true,
            data: {
                session,
            },
        });
    } catch (error) {
        console.error("Error obteniendo sesión:", error);
        const mapped = getErrorResponse(error);
        return res.status(mapped.status).json({
            ok: false,
            message: mapped.message,
        });
    }
};

/* =========================================================
   SESIONES POR MÁQUINA

   GET /machines/:machineId/sessions
========================================================= */

export const getMachineSessions = (req, res) => {
    try {
        const sessions = machineSessionsService.getMachineSessions(
            req.params.machineId,
        );
        if (sessions === null) {
            return res.status(404).json({
                ok: false,
                message: "Máquina no encontrada",
            });
        }
        return res.status(200).json({
            ok: true,
            data: {
                total: sessions.length,
                sessions,
            },
        });
    } catch (error) {
        console.error("Error obteniendo sesiones de máquina:", error);
        const mapped = getErrorResponse(error);
        return res.status(mapped.status).json({
            ok: false,
            message: mapped.message,
        });
    }
};

/* =========================================================
   SESIONES POR CLIENTE

   GET /clients/:clientId/machine-sessions
========================================================= */

export const getClientMachineSessions = (req, res) => {
    try {
        const sessions = machineSessionsService.getClientSessions(
            req.params.clientId,
        );
        if (sessions === null) {
            return res.status(404).json({
                ok: false,
                message: "Cliente no encontrado",
            });
        }
        return res.status(200).json({
            ok: true,
            data: {
                total: sessions.length,
                sessions,
            },
        });
    } catch (error) {
        console.error("Error obteniendo sesiones del cliente:", error);
        const mapped = getErrorResponse(error);
        return res.status(mapped.status).json({
            ok: false,
            message: mapped.message,
        });
    }
};

/* =========================================================
   TODAS LAS SESIONES

   GET /machine-sessions
========================================================= */

export const getAllMachineSessions = (req, res) => {
    try {
        const sessions = machineSessionsService.getAllSessions();
        return res.status(200).json({
            ok: true,
            data: {
                total: sessions.length,
                sessions,
            },
        });
    } catch (error) {
        console.error("Error obteniendo sesiones:", error);
        return res.status(500).json({
            ok: false,
            message: "No se pudieron obtener las sesiones",
        });
    }
};

/* =========================================================
   RFID DE MÁQUINA

   POST /machines/:machineId/rfid
========================================================= */

export const processMachineRfid = async (req, res) => {
    try {
        const { cardUid, walletMode } = req.body ?? {};
        const result = await machineSessionsService.processMachineRfid({
            machineId: req.params.machineId,
            cardUid: cardUid ?? null,
            walletMode: walletMode ?? null,
        });
        const action = result.action ?? null;
        let message = result.message ?? "Tarjeta RFID procesada correctamente";
        if (action === "opened") {
            message =
                result.fundingStatus === "pending_confirmation"
                    ? "Sesión creada. La carga SAS está pendiente de confirmar: todavía no se ha acreditado en la contabilidad."
                    : "Sesión iniciada correctamente";
        }
        if (action === "closed") {
            message = "Sesión cerrada correctamente";
        }
        return res.status(200).json({
            ok: true,
            message,
            data: result,
        });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        appendSessionEvent(error.sessionId, "rfid_failed", {
            code: error.message,
            causeCode: error.causeCode,
            machineId: error.machineId,
        });
        console.error("Error procesando RFID de máquina:", error);
        const mapped = getErrorResponse(error);
        // Actualizar el diagnóstico desde el backend y no exigir que el operador
        // investigue por terminal. Esta consulta no dispara una nueva transferencia.
        let diagnosis = null;
        if (
            error.message === "SESSION_HAS_PENDING_FUND_LOADS" &&
            Number.isSafeInteger(Number(error.sessionId))
        ) {
            try {
                diagnosis = await diagnoseSession(Number(error.sessionId));
            } catch (diagnosisError) {
                console.warn("[RFID DIAGNOSTIC]", {
                    sessionId: error.sessionId,
                    error: diagnosisError.message,
                });
                diagnosis = savedDiagnosis(Number(error.sessionId));
            }
        }
        return res.status(mapped.status).json({
            ok: false,
            code: error.code || error.message || "RFID_PROCESSING_FAILED",
            message: mapped.message,
            ...(error.sessionId ? { details: { sessionId: error.sessionId, operatorPath: `operacionesSas.html?sessionId=${error.sessionId}` } } : {}),
            ...(error.message === "SESSION_CREDIT_READ_REQUIRED" && Object.hasOwn(creditReadMessages, error.causeCode)
                ? { details: { cause: error.causeCode, machineId: error.machineId } }
                : {}),
            ...(error.message === "SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING"
                ? {
                      details: {
                          sessionId: error.sessionId,
                          machineId: error.machineId,
                          cashoutTransactionId: error.cashoutTransactionId,
                          cashoutAmount: error.cashoutAmount,
                          sourceReason:
                              error.causeCode || "SOURCE_HISTORY_INCOMPLETE",
                          nextAction: "APPROVE_SOURCE_ALLOCATION_ONLY",
                          operatorPath: error.operatorPath,
                          sessionClosed: false,
                          walletCreditApplied: false,
                      },
                  }
                : {}),
            ...(error.message === "SESSION_HAS_PENDING_FUND_LOADS"
                ? {
                      details: {
                          sessionId: error.sessionId ?? null,
                          machineId: error.machineId ?? null,
                          cause: error.causeCode ?? "PENDING_AFT_CONFIRMATION",
                          operatorPath: error.operatorPath ?? null,
                          sessionClosed: false,
                          financialMutation: false,
                          diagnosis: diagnosis
                              ? {
                                    code: diagnosis.code,
                                    title: diagnosis.title,
                                    action: diagnosis.action,
                                    checkedAt: diagnosis.checkedAt,
                                    loads: (diagnosis.loads || []).map(
                                        (load) => {
                                            return {
                                                loadId: load.loadId,
                                                transactionId:
                                                    load.transactionId,
                                                loadStatus: load.loadStatus,
                                                commandStatus:
                                                    load.commandStatus,
                                                evidenceState:
                                                    load.diagnosis?.code,
                                                receiptPhase:
                                                    load.gateway?.receipt
                                                        ?.phase ?? null,
                                                hasAftIntent: Boolean(
                                                    load.gateway?.intent,
                                                ),
                                                hasAftResult: Boolean(
                                                    load.gateway?.intent
                                                        ?.result,
                                                ),
                                            };
                                        },
                                    ),
                                }
                              : null,
                      },
                  }
                : {}),
        });
    }
};
