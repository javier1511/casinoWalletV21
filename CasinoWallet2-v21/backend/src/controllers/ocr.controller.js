export const ocrApi = async (req, res) => {
    try {
        if (!process.env.OCR_API_KEY) {
            return res.status(503).json({
                message: "OCR no configurado",
            });
        }
        if (!req.files || !req.files.FrontFile || !req.files.BackFile) {
            return res.status(400).json({
                message: "Las imágenes frontal y trasera son requeridas",
            });
        }
        const frontFile = req.files.FrontFile;
        const backFile = req.files.BackFile;
        const formData = new FormData();
        const frontBlob = new Blob([frontFile.data], {
            type: frontFile.mimetype,
        });
        const backBlob = new Blob([backFile.data], {
            type: backFile.mimetype,
        });
        formData.append("FrontFile", frontBlob, frontFile.name);
        formData.append("BackFile", backBlob, backFile.name);
        const response = await fetch(
            "https://web-prod01.tuidentidad.com/api/IneOcr",
            {
                method: "POST",
                headers: {
                    ApiKey: process.env.OCR_API_KEY,
                },
                body: formData,
            },
        );
        const data = await response.json();
        return res.status(response.status).json(data);
    } catch (error) {
        return res.status(500).json({
            message: error.message,
        });
    }
};
