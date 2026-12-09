import {
    createGatewayCredentials,
    rotateGatewayCredentials,
    acceptGatewayDiagnostic,
    requestGatewayDiagnostic,
    prepareGatewayTransfer,
} from "./gatewayProvisioning.service.js";
import {
    getGatewayInstallationPlan,
    probeGatewayConnectivity,
    applyReprovisionViaSsh,
} from "./gatewayReprovision.service.js";
import { successResponse, errorResponse } from "./gateway.response.js";

const handleError = (res, error) => errorResponse({res, status:error.status ?? 500, message:error.status ? error.message : "No se pudo completar el aprovisionamiento."});

export const createCredentials = (req, res) => {
    try {
        res.set("Cache-Control", "no-store");
        return successResponse({res, status:201, message:"Credencial creada. Guárdala ahora.", data:createGatewayCredentials(req.body, req.user.id)});
    } catch (error) { return handleError(res, error); }
};

export const rotateCredentials = (req, res) => {
    try {
        res.set("Cache-Control", "no-store");
        return successResponse({
            res,
            status: 200,
            message: "Credencial rotada. Guárdala o aplícala por SSH en la Raspberry.",
            data: rotateGatewayCredentials(Number(req.params.id), req.body, req.user.id),
        });
    } catch (error) { return handleError(res, error); }
};

export const getInstallationPlan = (req, res) => {
    try {
        return successResponse({
            res,
            message: "Estado de instalación obtenido.",
            data: getGatewayInstallationPlan(Number(req.params.id)),
        });
    } catch (error) { return handleError(res, error); }
};

export const probeInstallation = async (req, res) => {
    try {
        const result = await probeGatewayConnectivity(Number(req.params.id), req.body);
        return successResponse({
            res,
            message: result.diagnosis,
            data: result,
        });
    } catch (error) { return handleError(res, error); }
};

export const reprovisionViaSsh = async (req, res) => {
    try {
        res.set("Cache-Control", "no-store");
        const result = await applyReprovisionViaSsh(Number(req.params.id), req.body, req.user.id);
        return successResponse({
            res,
            status: result.ok ? 200 : 422,
            message: result.summary,
            data: result,
        });
    } catch (error) { return handleError(res, error); }
};

export const receiveDiagnostic = (req, res) => {
    try {
        if (!req.gateway?.id) return errorResponse({res,status:404,message:"Registra el gateway en esta base de datos."});
        return successResponse({res, message:"Diagnóstico recibido", data:{...acceptGatewayDiagnostic(req.gateway.id, req.body, req.gatewayBackendInstanceId), backendInstanceId:req.gatewayBackendInstanceId}});
    } catch (error) { return handleError(res, error); }
};

export const requestDiagnostic = (req, res) => {
    try {
        const recalibrate=req.body?.recalibrate === true;
        const requestedAt=requestGatewayDiagnostic(Number(req.params.id),recalibrate);
        const rfid=req.body?.rfid === true;
        return successResponse({res, message:recalibrate ? "Recalibración solicitada. Esperando confirmación de la Raspberry." : rfid ? "Comprobación RFID solicitada. Se utilizará el siguiente diagnóstico del lector." : "Diagnóstico solicitado. Se actualizará al siguiente reporte del gateway.",data:{requestedAt}});
    } catch (error) { return handleError(res, error); }
};

export const prepareTransfer = (req,res) => {
    try { return successResponse({res,message:"Traslado preparado. Guarda los datos y zona de la máquina detectada.",data:prepareGatewayTransfer(Number(req.params.id),req.body.reason,req.user.id)}); }
    catch (error) { return handleError(res,error); }
};
