const success = (res, { status = 200, message, data = null }) => {
    return res.status(status).json({
        ok: true,
        message,
        data,
    });
};
const error = (res, { status = 500, message, errors = [] }) => {
    const response = {
        ok: false,
        message,
    };
    if (errors) {
        response.errors = errors;
    }
    return res.status(status).json(response);
};
export default {
    success,
    error,
};
