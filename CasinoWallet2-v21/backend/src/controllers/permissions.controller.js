import {
    getRolePermissionsMatrix,
    resetRolePermissions,
    updateRolePermissions,
} from "../security/rolePermissions.service.js";

const handleError = (res, error) => {
    return res.status(error.status || 500).json({
        ok: false,
        message: error.message || "No se pudo actualizar los permisos",
    });
};

export const getPermissions = (_req, res) => {
    try {
        return res.status(200).json({
            ok: true,
            data: getRolePermissionsMatrix(),
        });
    } catch (error) {
        return handleError(res, error);
    }
};

export const saveRolePermissions = (req, res) => {
    try {
        const data = updateRolePermissions(
            req.params.role,
            req.body?.permissions,
            req.user?.id,
        );
        return res.status(200).json({
            ok: true,
            message: "Permisos actualizados correctamente.",
            data,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

export const restoreDefaultPermissions = (req, res) => {
    try {
        const data = resetRolePermissions(req.body?.role || null, req.user?.id);
        return res.status(200).json({
            ok: true,
            message: req.body?.role
                ? "Permisos predeterminados restaurados para el rol seleccionado."
                : "Permisos predeterminados restaurados para todos los roles configurables.",
            data,
        });
    } catch (error) {
        return handleError(res, error);
    }
};
