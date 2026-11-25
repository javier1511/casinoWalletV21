import { createGatewayCredentials, acceptGatewayDiagnostic, requestGatewayDiagnostic, prepareGatewayTransfer } from "./gatewayProvisioning.service.js";
import { successResponse, errorResponse } from "./gateway.response.js";

const handleError = (res, error) => errorResponse({res, status:error.status ?? 500, message:error.status ? error.message : "No se pudo completar el aprovisionamiento."});

export const createCredentials = (req, res) => {
    try {
        res.set("Cache-Control", "no-store");
        return successResponse({res, status:201, message:"Credencial creada. Guárdala ahora.", data:createGatewayCredentials(req.body, req.user.id)});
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
        requestGatewayDiagnostic(Number(req.params.id),recalibrate);
        return successResponse({res, message:recalibrate ? "Recalibración solicitada. La Raspberry mostrará el asistente de cinco puntos." : "Diagnóstico solicitado. Se actualizará al siguiente reporte del gateway."});
    } catch (error) { return handleError(res, error); }
};

export const prepareTransfer = (req,res) => {
    try { return successResponse({res,message:"Traslado preparado. Guarda los datos y zona de la máquina detectada.",data:prepareGatewayTransfer(Number(req.params.id),req.body.reason,req.user.id)}); }
    catch (error) { return handleError(res,error); }
};
