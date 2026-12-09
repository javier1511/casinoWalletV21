const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function main() {
    const dom = new JSDOM("<!doctype html><body></body>");
    global.document = dom.window.document;
    global.window = dom.window;
    dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
    const load = (file) => import(pathToFileURL(path.resolve(__dirname, "../../frontend", file)).href);
    const { confirmOperation } = await load("ConfirmationDialog.js");

    const confirmation = confirmOperation("Confirmar una solicitud de prueba");
    assert.equal(await confirmOperation("Duplicado"), false);
    document.querySelector(".operation-confirm__cancel").click();
    assert.equal(await confirmation, false);
    const accepted = confirmOperation("Confirmar otra solicitud");
    document.querySelector(".operation-confirm__actions button:last-child").click();
    assert.equal(await accepted, true);
    assert.equal(document.querySelector(".operation-confirm"), null);

    dom.window.close();
    console.log("OK: confirmar, cancelar y evitar confirmaciones duplicadas.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
