import { listRaffleTickets, getRaffleTicket } from "./campaignRaffle.service.js";
import { streamRaffleTicketPdf } from "./raffleTicketPdf.service.js";
import db from "../database/db.js";
import { roleHasAnyPermission } from "../security/rolePermissions.service.js";
import { getLoyaltySettings, saveLoyaltySettings, assignFreePoints, pointSummary, rewardCatalog, saveReward, fulfillRedemption, redeemPoints, POINT_SCALE } from "./loyalty.service.js";
import { listSegments, getSegment, saveSegment, listCampaigns, saveCampaign, listMarketingMessages, saveMarketingMessage, campaignOptions, listActivities, saveActivity, registerActivityParticipant } from "./campaigns.service.js";
import { loyaltyReport } from "./loyaltyReport.service.js";
import { assertClientCardEnabled, normalizeUid, isValidCardUid } from "../security/cardSecurity.js";
import { sendOperationConfigurationError } from "../services/operationReadiness.service.js";

const handle = fn => (req, res, next) => {
    try {
        res.json({
            ok: true,
            data: fn(req)
        });
    } catch (error) {
        if (sendOperationConfigurationError(error, res)) return;
        if (error.status || String(error.code).startsWith("SQLITE_CONSTRAINT")) return res.status(error.status || 409).json({
            ok: false,
            message: error.status ? error.message : "Los datos ya existen o hacen referencia a un registro inválido."
        });
        next(error);
    }
};
const recordId = req => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) throw Object.assign(new Error("Identificador inválido."), {
        status: 400
    });
    return id;
};

export const getSettings = handle(() => getLoyaltySettings());

export const updateSettings = handle(req => saveLoyaltySettings(req.body, req.user.id));

export const getSegments = handle(() => listSegments());

export const getSegmentById = handle(req => getSegment(recordId(req)));

export const createSegment = handle(req => ({
    id: saveSegment(req.body, req.user.id)
}));

export const updateSegment = handle(req => ({
    id: saveSegment(req.body, req.user.id, recordId(req))
}));

export const getCampaignOptions = handle(() => campaignOptions());

export const getCampaigns = handle(() => listCampaigns());

export const createCampaign = handle(req => ({
    id: saveCampaign(req.body, req.user.id)
}));

export const updateCampaign = handle(req => ({
    id: saveCampaign(req.body, req.user.id, recordId(req))
}));

export const getActivities = handle(() => listActivities());

export const createActivity = handle(req => ({
    id: saveActivity(req.body, req.user.id)
}));

export const addActivityParticipant = handle(req => registerActivityParticipant(recordId(req), req.body.clientId, req.user.id));

export const getMessages = handle(() => listMarketingMessages());

export const createMarketingMessage = handle(req => ({
    id: saveMarketingMessage(req.body, req.user.id)
}));

export const updateMarketingMessage = handle(req => ({
    id: saveMarketingMessage(req.body, req.user.id, recordId(req))
}));

export const getRewards = handle(() => rewardCatalog({
    includeInactive: true
}));

export const createReward = handle(req => ({
    id: saveReward(req.body, req.user.id)
}));

export const updateReward = handle(req => ({
    id: saveReward(req.body, req.user.id, recordId(req))
}));

export const getClientPoints = handle(req => {
    const id = Number(req.params.id);
    const client = db.prepare("SELECT id,nombre,primer_apellido,segundo_apellido FROM clients WHERE id=?").get(id);
    if (!client) throw Object.assign(new Error("Cliente no encontrado."), {
        status: 404
    });
    return {
        client,
        summary: pointSummary(id),
        movements: db.prepare("SELECT * FROM loyalty_movements WHERE client_id=? ORDER BY id DESC LIMIT 100").all(id).map(row => ({
            ...row,
            points: row.points_units / POINT_SCALE
        })),
        redemptions: db.prepare("SELECT folio,reward_name,kind,points_units,status,business_date,courtesy_cents FROM loyalty_redemptions WHERE client_id=? ORDER BY id DESC LIMIT 100").all(id),
        raffleTickets: roleHasAnyPermission(req.user.role, ["loyalty_program", "marketing_campaigns"]) ? listRaffleTickets(null,id) : [],
        catalog: rewardCatalog()
    };
});

export const assignPoints = handle(req => assignFreePoints(req.body, req.user.id));

export const getRedemptions = handle(() => db.prepare(`SELECT r.*,c.nombre,c.primer_apellido FROM loyalty_redemptions r JOIN clients c ON c.id=r.client_id ORDER BY r.id DESC LIMIT 250`).all());

export const deliverRedemption = handle(req => {
    fulfillRedemption(Number(req.params.id), req.user.id);
    return {
        delivered: true
    };
});

export const redeem = handle(req => db.transaction(() => {
    const clientId = Number(req.body.clientId);
    const card = normalizeUid(req.body.cardUid);
    if (!isValidCardUid(card)) throw Object.assign(new Error("Escanea una tarjeta válida del cliente."), {
        status: 400
    });
    try {
        assertClientCardEnabled(clientId, card);
    } catch {
        throw Object.assign(new Error("La tarjeta no corresponde o no está habilitada."), {
            status: 409
        });
    }
    return redeemPoints({
        ...req.body,
        clientId,
        gatewayId: null
    });
}).immediate());

export const getReports = handle(req => loyaltyReport(req.query.startDate, req.query.endDate));

export const getCampaignRaffleTickets = handle(req => {
    const clientId = req.query.clientId === undefined ? null : Number(req.query.clientId);
    if(clientId !== null && (!Number.isSafeInteger(clientId) || clientId < 1)) throw Object.assign(new Error("Cliente invalido."),{status:400});
    return listRaffleTickets(recordId(req),clientId);
});

export const downloadCampaignRaffleTicket = async (req,res,next) => {
    try {
        const ticket = getRaffleTicket(recordId(req));
        res.setHeader("Content-Type","application/pdf");
        res.setHeader("Content-Disposition",`inline; filename="sorteo-${ticket.id}.pdf"`);
        await streamRaffleTicketPdf(ticket,res);
    } catch(error) { if(error.status && !res.headersSent) return res.status(error.status).json({ok:false,message:error.message}); next(error); }
};
