import {
    createUserAccount,
    getUserById,
    listUsers,
    resetUserPasswordByAdmin,
    revokeAllUserSessions,
    setUserActiveStatus,
    updateUserAccount,
} from "../services/users.service.js";

const handleError = (res, error) => {
    const status = error.status || 500;
    return res.status(status).json({
        ok: false,
        ...(error.code ? { code: error.code } : {}),
        message: error.message || "No se pudo completar la operación",
    });
};

export const getUsers = (req, res) => {
    try {
        const data = listUsers({
            search: req.query?.search,
            role: req.query?.role,
            status: req.query?.status,
        });
        return res.status(200).json({
            ok: true,
            data,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

export const getUser = (req, res) => {
    try {
        const data = getUserById(req.params.id);
        return res.status(200).json({
            ok: true,
            data,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

export const createUser = (req, res) => {
    try {
        const user = createUserAccount(req.body || {}, req.user?.id);
        return res.status(201).json({
            ok: true,
            message: "Usuario creado exitosamente",
            data: user,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

export const updateUser = (req, res) => {
    try {
        const result = updateUserAccount(req.params.id, req.body || {}, req.user?.id);
        return res.status(200).json({
            ok: true,
            message: result.revokedSessions
                ? "Usuario actualizado. Se cerraron sus sesiones activas para aplicar el nuevo rol."
                : "Usuario actualizado correctamente.",
            data: result,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

export const resetUserPassword = (req, res) => {
    try {
        const result = resetUserPasswordByAdmin(
            req.params.id,
            req.body?.newPassword,
            req.user?.id,
            req,
            res,
        );
        return res.status(200).json({
            ok: true,
            message: result.selfUpdated
                ? "Tu contraseña se actualizó correctamente y se renovó tu sesión."
                : "Contraseña actualizada. Se cerraron las sesiones activas del usuario.",
            ...(result.csrfToken
                ? {
                      csrfToken: result.csrfToken,
                      expiresAt: result.expiresAt,
                      idleExpiresAt: result.idleExpiresAt,
                      user: result.user,
                  }
                : {}),
            data: {
                user: result.user,
                revokedSessions: result.revokedSessions,
                selfUpdated: result.selfUpdated,
            },
        });
    } catch (error) {
        return handleError(res, error);
    }
};

export const updateUserStatus = (req, res) => {
    try {
        const result = setUserActiveStatus(
            req.params.id,
            req.body?.active,
            req.body?.reason,
            req.user?.id,
        );
        return res.status(200).json({
            ok: true,
            message: result.user.active
                ? "Usuario reactivado correctamente."
                : "Usuario desactivado y sesiones activas revocadas.",
            data: result,
        });
    } catch (error) {
        return handleError(res, error);
    }
};

export const revokeUserSessions = (req, res) => {
    try {
        const result = revokeAllUserSessions(
            req.params.id,
            req.body?.reason,
            req.user?.id,
        );
        return res.status(200).json({
            ok: true,
            message: result.revokedSessions
                ? `Se cerraron ${result.revokedSessions} sesión(es) activa(s) de ${result.user.username}.`
                : `${result.user.username} no tenía sesiones activas.`,
            data: result,
        });
    } catch (error) {
        return handleError(res, error);
    }
};
