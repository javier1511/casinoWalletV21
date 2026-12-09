module.exports = {
    presets: [["@babel/preset-env", {
        targets: {
            chrome: "100",
            edge: "100",
            firefox: "102",
            safari: "16"
        },
        modules: false,
        bugfixes: true,
        useBuiltIns: "usage",
        corejs: 3
    }]]
};
