export const successResponse = ({
    res,
    status = 200,
    message,
    data = null,
}) => {
    return res.status(status).json({
        ok: true,
        message,
        data,
    });
};
export const errorResponse = ({ res, status = 500, message, errors = [] }) => {
    return res.status(status).json({
        ok: false,
        message,
        errors,
    });
};
