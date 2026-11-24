const path = require("node:path");
const fs = require("node:fs");
const HtmlWebpackPlugin = require("html-webpack-plugin");
const MiniCssExtractPlugin = require("mini-css-extract-plugin");

// Cada HTML conserva su página y clases existentes. No convierte la app en SPA.
module.exports = (env, argv) => {
  const production = argv.mode === "production";
  const pages = fs
    .readdirSync(__dirname)
    .filter((name) => name.endsWith(".html"));
  const entry = {};
  const htmlPlugins = pages.map((filename) => {
    const html = fs.readFileSync(path.join(__dirname, filename), "utf8");
    const name = path.basename(filename, ".html");
    const scripts = [
      ...html.matchAll(/<script[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi),
    ]
      .map((match) => match[1])
      .filter((source) => !/^https?:/.test(source));
    if (!/http-equiv=["']refresh["']/i.test(html) && scripts.length === 0) {
      throw new Error("Falta el script principal de " + filename);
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
        ...scripts.map((source) => "./" + source.replace(/^\.\//, "")),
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
      minify: production,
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
      clean: true,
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
          compiler.hooks.thisCompilation.tap(
            "CopyLocalImages",
            (compilation) => {
              compilation.hooks.processAssets.tap(
                {
                  name: "CopyLocalImages",
                  stage:
                    compiler.webpack.Compilation
                      .PROCESS_ASSETS_STAGE_ADDITIONAL,
                },
                () => {
                  compilation.emitAsset(
                    "styles.css",
                    new compiler.webpack.sources.RawSource(
                      fs.readFileSync(path.join(__dirname, "styles.css")),
                    ),
                  );
                  for (const name of fs
                    .readdirSync(__dirname)
                    .filter((name) => /\.(png|jpg|svg|webp)$/.test(name))) {
                    compilation.emitAsset(
                      name,
                      new compiler.webpack.sources.RawSource(
                        fs.readFileSync(path.join(__dirname, name)),
                      ),
                    );
                  }
                },
              );
            },
          );
        },
      },
    ],
    optimization: {
      splitChunks: {
        chunks: "all",
      },
      runtimeChunk: "single",
    },
    performance: {
      hints: false,
      maxAssetSize: 650000,
      maxEntrypointSize: 1200000,
    },
    devServer: {
      host: "0.0.0.0",
      port: 8081,
      open: true,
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
          target: process.env.API_PROXY_TARGET || "http://127.0.0.1:4000",
          changeOrigin: false,
        },
      ],
    },
  };
};
