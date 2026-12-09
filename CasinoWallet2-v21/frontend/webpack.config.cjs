const path = require("node:path");
const fs = require("node:fs");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");

// Una entrada y un HTML por pantalla, igual que en el proyecto de referencia.
// Las utilidades compartidas se importan desde cada pagina, no son pantallas.
const pages = {
    "auditoria.html": ["./auditoria.js"],
    "auditoriaAdmin.html": ["./auditoriaAdmin.js"],
    "campanas.html": ["./campanas.js"],
    "cashiersReport.html": ["./cashiersReport.js"],
    "cashiersSessions.html": ["./cashiersSessions.js"],
    "changeAdminStatus.html": [],
    "clients.html": ["./clients.js"],
    "clientsKpisByDateAndRfid.html": ["./clientsKpisByDateAndRfid.js"],
    "clientsKpisDaily.html": ["./clientsKpisDaily.js"],
    "comprobantes.html": ["./comprobantes.js"],
    "configuracionBalance.html": ["./configuracionBalance.js"],
    "configuracionPuntos.html": ["./configuracionPuntos.js"],
    "createPromotion.html": ["./createPromotion.js"],
    "createdPromotionsHistory.html": ["./createdPromotionsHistory.js"],
    "createdRulesReport.html": ["./createdRulesReport.js"],
    "crm.html": ["./crm.js"],
    "cuenta.html": ["./cuenta.js"],
    "demo-animaciones.html": ["./demo-animaciones.js"],
    "dias.html": ["./dias.js"],
    "estadoPromociones.html": ["./estadoPromociones.js"],
    "gateways.html": ["./gateways.js"],
    "gatewaysCommandsHistory.html": ["./gatewaysCommandsHistory.js"],
    "gatewaysEvents.html": ["./gatewaysEvents.js"],
    "index.html": ["./index.js"],
    "lealtad.html": ["./lealtad.js"],
    "machineSessionById.html": ["./machineSessionById.js"],
    "machineSessions.html": ["./machineSessions.js"],
    "machineSessionsByClient.html": ["./machineSessionsByClient.js"],
    "machineSessionsByMachine.html": ["./machineSessionsByMachine.js"],
    "machines.html": ["./machines.js"],
    "machinesDailyReportByDate.html": ["./machinesDailyReportByDate.js"],
    "machinesSessionsMonthlyReport.html": ["./machinesSessionsMonthlyReport.js"],
    "marketing.html": ["./marketing.js"],
    "modifyMachine.html": ["./modifyMachine.js"],
    "operacionesSas.html": ["./operacionesSas.js"],
    "permisos.html": ["./permisos.js"],
    "promotionHistoryClients.html": ["./promotionHistoryClients.js"],
    "promotionReportByDate.html": ["./promotionReportByDate.js"],
    "registeredClientsReport.html": ["./registeredClientsReport.js"],
    "registro.html": ["./registro.js"],
    "registroEmpleados.html": ["./registroEmpleados.js"],
    "reporteClienteMaquinas.html": ["./reporteClienteMaquinas.js"],
    "reporteCompensacionesSas.html": ["./reporteCompensacionesSas.js"],
    "reporteDiario.html": ["./reporteDiario.js"],
    "reporteFiscal.html": ["./reporteFiscal.js"],
    "reporteIncidenciasSesiones.html": ["./reporteIncidenciasSesiones.js"],
    "reporteMensual.html": ["./reporteMensual.js"],
    "reportePuntos.html": ["./lealtad.js"],
    "reporteZonas.html": ["./reporteZonas.js"],
    "rules.html": ["./rules.js"],
    "saludSala.html": ["./saludSala.js"],
    "sasEvents.html": ["./sasEvents.js"],
    "sasEventsByMachineId.html": ["./sasEventsByMachineId.js"],
    "segmentosCRM.html": ["./segmentosCRM.js"],
    "seguridad.html": ["./seguridad.js"],
    "seguridadTarjetas.html": ["./seguridadTarjetas.js"],
    "transacciones.html": ["./transacciones.js"],
    "transaccionesCanceladas.html": ["./transaccionesCanceladas.js"],
    "usuarios.html": ["./usuarios.js"],
    "ventas.html": ["./ventas.js"]
};
module.exports = (env, argv) => {
    const production = argv.mode === "production";
    const entry = {};
    const htmlFiles = fs.readdirSync(__dirname)
        .filter((name) => name.endsWith(".html"));
    for (const filename of htmlFiles) {
        if (!Object.hasOwn(pages, filename)) {
            throw new Error("Registra la pagina en webpack.config.cjs: " + filename);
        }
    }
    const htmlPlugins = Object.entries(pages).map(([filename, scripts]) => {
        const html = fs.readFileSync(path.join(__dirname, filename), "utf8");
        const name = path.basename(filename, ".html");
        if (!/http-equiv=["']refresh["']/i.test(html) && scripts.length === 0) {
            throw new Error("Falta el script principal de " + filename);
        }
        for (const script of scripts) {
            if (!fs.existsSync(path.join(__dirname, script))) {
                throw new Error("Script inexistente de " + filename + ": " + script);
            }
        }
        const css = [
            ...html.matchAll(/<link[^>]*href=["']([^"']+\.css)["'][^>]*>/gi),
        ].map((match) => match[1]);
        /* La hoja central se importa en cada página y Webpack genera su único CSS. */
        entry[name] = [
            ...new Set([
                "./styles.css",
                ...css.map((source) => "./" + source.replace(/^\.\//, "")),
                "./ResponsiveTables.js",
                ...scripts,
            ]),
        ];
        const template = html
            .replace(/<script[^>]*src=["'][^"']+["'][^>]*>\s*<\/script>/gi, "")
            .replace(/<link[^>]*href=["'][^"']+\.css["'][^>]*>/gi, "");
        return new HtmlWebpackPlugin({
            filename,
            chunks: [name],
            scriptLoading: "defer",
            templateContent: template,
            minify: production
        });
    });
    return {
        context: __dirname,
        entry,
        target: ["web", "es2022"],
        output: {
            path: path.join(__dirname, "dist"),
            filename: "assets/[name].[contenthash:12].js",
            chunkFilename: "assets/[name].[contenthash:12].js",
            publicPath: "/",
            clean: true
        },
        devtool: production ? false : "source-map",
        module: {
            rules: [
                {
                    test: /\.m?js$/,
                    exclude: /node_modules/,
                    use: "babel-loader",
                },
                {
                    test: /\.css$/,
                    use: [MiniCssExtractPlugin.loader, "css-loader"],
                },
                {
                    test: /\.(png|jpg|svg|webp)$/,
                    type: "asset/resource",
                },
            ],
        },
        plugins: [
            new MiniCssExtractPlugin({
                filename: "assets/[name].[contenthash:12].css",
            }),
            ...htmlPlugins,
            {
                apply(compiler) {
                    compiler.hooks.thisCompilation.tap("CopyLocalImages", (compilation) => {
                        compilation.hooks.processAssets.tap({
                            name: "CopyLocalImages",
                            stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL,
                        }, () => {
                            const images = fs.readdirSync(__dirname)
                                .filter((name) => /\.(png|jpg|svg|webp)$/.test(name));
                            for (const name of ["styles.css", ...images]) {
                                const content = fs.readFileSync(path.join(__dirname, name));
                                compilation.emitAsset(name, new compiler.webpack.sources.RawSource(content));
                            }
                        });
                    });
                },
            },
        ],
        optimization: {
            splitChunks: {
                chunks: "all"
            },
            runtimeChunk: "single"
        },
        performance: {
            hints: false,
            maxAssetSize: 650000,
            maxEntrypointSize: 1200000
        },
        devServer: {
            host: process.env.FRONTEND_HOST || "0.0.0.0",
            port: (() => {
                const parsed = Number(process.env.FRONTEND_PORT || "8081");
                return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535
                    ? parsed
                    : 8081;
            })(),
            open: process.env.DEV_OPEN !== "0",
            hot: true,
            historyApiFallback: false,
            allowedHosts: [
                "localhost",
                ".local",
                ...(process.env.DEV_HOSTS || "").split(",").filter(Boolean),
            ],
            proxy: [
                {
                    context: ["/api"],
                    target: process.env.API_PROXY_TARGET || "http://127.0.0.1:5000",
                    changeOrigin: false,
                },
            ],
        }
    };
};
