import db from "../database/db.js";
import {
    getSmsBalance,
    getSmsConfig,
    sendBulkSms,
    sendSms,
    validateSmsMessage,
} from "../services/sms.service.js";

const MAX_BULK_RECIPIENTS = 500;

const handleSmsError = (res, error) => {
    if (error?.isSmsError) {
        return res.status(error.status || 502).json({
            ok: false,
            code: error.code || "SMS_ERROR",
            message: error.message,
        });
    }
    console.error("[SMS CONTACTA]", error?.message || error);
    return res.status(500).json({
        ok: false,
        code: "SMS_INTERNAL_ERROR",
        message: "No se pudo completar la operación SMS.",
    });
};

export const getSmsStatus = (req, res) => {
    const config = getSmsConfig();
    return res.status(200).json({
        ok: true,
        provider: config.provider,
        configured: config.enabled,
        endpoint: config.sendUrl,
        senderConfigured: Boolean(config.sender),
    });
};

export const checkSmsBalance = async (req, res) => {
    try {
        const accounts = req.query?.accounts === "true";
        const result = await getSmsBalance({ accounts });
        return res.status(200).json(result);
    } catch (error) {
        return handleSmsError(res, error);
    }
};

export const sendSmsEndpoint = async (req, res) => {
    try {
        const { phone, client_ids: clientIds, message, msg, id } = req.body ?? {};
        const text = message ?? msg;
        const msgCheck = validateSmsMessage(text);
        if (!msgCheck.valid) {
            return res.status(400).json({
                ok: false,
                code: "SMS_MESSAGE_INVALID",
                message: msgCheck.message,
            });
        }

        if (Array.isArray(clientIds)) {
            const uniqueIds = [
                ...new Set(
                    clientIds
                        .map((value) => Number(value))
                        .filter((value) => Number.isSafeInteger(value) && value > 0),
                ),
            ];
            if (uniqueIds.length === 0) {
                return res.status(400).json({
                    ok: false,
                    code: "SMS_RECIPIENTS_REQUIRED",
                    message: "Selecciona al menos un cliente válido para enviar SMS.",
                });
            }
            if (uniqueIds.length > MAX_BULK_RECIPIENTS) {
                return res.status(400).json({
                    ok: false,
                    code: "SMS_BATCH_LIMIT",
                    message: `El lote máximo por envío es de ${MAX_BULK_RECIPIENTS} clientes.`,
                });
            }
            const placeholders = uniqueIds.map(() => "?").join(",");
            const clients = db
                .prepare(
                    `SELECT id, nombre, primer_apellido, segundo_apellido, celular
                     FROM clients
                     WHERE id IN (${placeholders})`,
                )
                .all(...uniqueIds);
            if (clients.length === 0) {
                return res.status(404).json({
                    ok: false,
                    code: "CLIENTS_NOT_FOUND",
                    message: "No se encontraron clientes para los IDs indicados.",
                });
            }
            const summary = await sendBulkSms({
                clients,
                message: text,
                referencePrefix: `cw-crm-u${req.user?.id || 0}`,
            });
            const statusCode = summary.sent > 0 ? 200 : summary.failed > 0 ? 502 : 400;
            return res.status(statusCode).json({
                ...summary,
                message: `Envío SMS completado: ${summary.sent} enviados, ${summary.failed} fallidos, ${summary.skipped} omitidos.`,
            });
        }

        if (!phone) {
            return res.status(400).json({
                ok: false,
                code: "SMS_RECIPIENTS_REQUIRED",
                message: "Indica un teléfono de 10 dígitos o una lista de clientes.",
            });
        }

        const result = await sendSms({
            phone,
            msg: text,
            id: id || `cw-u${req.user?.id || 0}-${Date.now()}`,
        });
        return res.status(200).json({
            ...result,
            message: `SMS enviado correctamente a ${result.number}.`,
        });
    } catch (error) {
        return handleSmsError(res, error);
    }
};

export const sendMarketingMessageSms = async (req, res) => {
    try {
        const messageId = Number(req.params.id);
        if (!Number.isSafeInteger(messageId) || messageId <= 0) {
            return res.status(400).json({
                ok: false,
                code: "INVALID_MESSAGE_ID",
                message: "Identificador de comunicación inválido.",
            });
        }

        const comm = db
            .prepare(
                `SELECT m.*, c.name AS campaign_name, c.status AS campaign_status
                 FROM marketing_messages m
                 JOIN marketing_campaigns c ON c.id = m.campaign_id
                 WHERE m.id = ?`,
            )
            .get(messageId);
        if (!comm) {
            return res.status(404).json({
                ok: false,
                code: "MESSAGE_NOT_FOUND",
                message: "Comunicación no encontrada.",
            });
        }
        if (comm.channel !== "sms") {
            return res.status(400).json({
                ok: false,
                code: "CHANNEL_NOT_SMS",
                message: "Esta comunicación no está configurada para el canal SMS.",
            });
        }
        if (comm.status !== "ready") {
            return res.status(409).json({
                ok: false,
                code: "MESSAGE_NOT_READY",
                message: "Marca la comunicación como 'Listo' antes de enviarla por SMS.",
            });
        }

        const hasSegments = Boolean(
            db
                .prepare("SELECT 1 FROM marketing_campaign_segments WHERE campaign_id = ? LIMIT 1")
                .get(comm.campaign_id),
        );
        const clients = hasSegments
            ? db
                  .prepare(
                      `SELECT DISTINCT cl.id, cl.nombre, cl.primer_apellido, cl.segundo_apellido, cl.celular
                       FROM marketing_campaign_segments s
                       JOIN crm_segment_members m ON m.segment_id = s.segment_id
                       JOIN clients cl ON cl.id = m.client_id
                       WHERE s.campaign_id = ?
                       LIMIT ?`,
                  )
                  .all(comm.campaign_id, MAX_BULK_RECIPIENTS)
            : db
                  .prepare(
                      `SELECT id, nombre, primer_apellido, segundo_apellido, celular
                       FROM clients
                       WHERE celular IS NOT NULL AND TRIM(celular) != ''
                       LIMIT ?`,
                  )
                  .all(MAX_BULK_RECIPIENTS);

        if (clients.length === 0) {
            return res.status(400).json({
                ok: false,
                code: "NO_TARGET_CLIENTS",
                message: "La campaña no tiene clientes destinatarios con celular registrado.",
            });
        }

        const summary = await sendBulkSms({
            clients,
            message: comm.body,
            referencePrefix: `cw-mkt-m${comm.id}`,
        });
        const statusCode = summary.sent > 0 ? 200 : summary.failed > 0 ? 502 : 400;
        return res.status(statusCode).json({
            ...summary,
            campaign_id: comm.campaign_id,
            message_id: comm.id,
            message: `Campaña "${comm.campaign_name}": ${summary.sent} SMS enviados, ${summary.failed} fallidos, ${summary.skipped} omitidos.`,
        });
    } catch (error) {
        return handleSmsError(res, error);
    }
};
