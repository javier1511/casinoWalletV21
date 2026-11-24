import { Router } from "express";
import {
    verifyToken,
    allowRoles,
    reauthenticate,
    limitRequests,
} from "./sessionAuth.js";
import { cardStatus, enableCard, revokeCard } from "./cardSecurity.js";
const router = Router();
router.use(verifyToken, allowRoles("admin", "user", "moderator"));
const handle = (action) => {
    return (req, res) => {
        try {
            return res.json({
                ok: true,
                data: action(req),
            });
        } catch (error) {
            return res.status(409).json({
                ok: false,
                code: error.message,
                message: error.message,
            });
        }
    };
};
router.get(
    "/:id",
    handle((req) => {
        return cardStatus(req.params.id);
    }),
);

// La contraseña aquí pertenece al operador que bloquea o rehabilita tarjetas.
// No se pide al cliente ni se usa en la lectura normal de la máquina.
router.put(
    "/:id/enable",
    allowRoles("admin", "moderator"),
    limitRequests("enableCard", 10),
    reauthenticate,
    handle((req) => {
        return enableCard(req.params.id, req.user.id, req.body?.reason);
    }),
);
router.put(
    "/:id/revoke",
    allowRoles("admin", "moderator"),
    limitRequests("revokeCard", 10),
    reauthenticate,
    handle((req) => {
        return revokeCard(req.params.id, req.user.id, req.body?.reason);
    }),
);

// Un frontend antiguo no puede seguir creando PIN ni permisos de 90 segundos.
const retiredEndpoint = (req, res) => {
    return res.status(410).json({
        ok: false,
        code: "CARD_PIN_FLOW_REMOVED",
        message:
            "El flujo con PIN fue retirado. Actualiza el frontend; la tarjeta se utiliza directamente en la máquina.",
    });
};
router.put("/:id/pin", retiredEndpoint);
router.post("/:id/authorize", retiredEndpoint);
export default router;
