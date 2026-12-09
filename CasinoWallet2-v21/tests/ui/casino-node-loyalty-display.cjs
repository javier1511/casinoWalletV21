const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function main() {
    const dom = new JSDOM('<button id="loyaltyButton"></button><dialog id="loyaltyDialog" open><button id="loyaltyClose"></button><div id="loyaltyContent"></div><p id="loyaltyMessage"></p></dialog>');
    global.document = dom.window.document;
    const { default: LoyaltyScreen } = await import(pathToFileURL(path.resolve(__dirname, "../../casino-node/display/LoyaltyScreen.js")).href);
    const screen = new LoyaltyScreen();
    const courtesy = { id: "courtesy", kind: "courtesy", name: "CORTESÍA", points: 100, courtesy_cents: 5000 };
    const product = { id: 1, kind: "product", name: "CAFÉ", description: "RECOMPENSA", points: 20 };
    const data = { summary: { available: 150 }, catalog: [courtesy, product] };
    screen.render({ state: "ready", data });
    assert.match(document.querySelector(".loyalty-courtesy").textContent, /CORTESÍA INMEDIATA.*50.*100 puntos/);
    assert.equal(document.querySelectorAll(".loyalty-reward").length, 1);
    document.querySelector(".loyalty-courtesy button").click();
    assert.match(screen.content.textContent, /100 puntos.*50.*cartera de cortesía/);
    let requests = 0;
    screen.call = async (endpoint, body) => {
        requests++;
        assert.equal(endpoint, "redeem");
        assert.equal(body.rewardId, "courtesy");
        assert.equal(body.expectedPoints, 100);
        assert.equal(body.expectedCourtesyCents, 5000);
        assert.ok(body.requestKey);
        return { folio: "CANJE-PRUEBA", kind: "courtesy", status: "delivered", courtesy_cents: 5000 };
    };
    const button = screen.content.querySelector("button");
    button.click();
    button.click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(requests, 1);
    assert.match(screen.message.textContent, /CORTESÍA ACREDITADA.*50.*CANJE-PRUEBA/);
    screen.render({ state: "ready", data: { ...data, summary: { available: 50 } } });
    assert.equal(document.querySelector(".loyalty-courtesy button").disabled, true);
    assert.match(document.querySelector(".loyalty-courtesy").textContent, /Te faltan 50 puntos/);
    assert.equal(document.querySelector(".loyalty-reward button").disabled, false);
    dom.window.close();
    console.log("OK: cortesía inmediata separada de productos, confirmación, importe y puntos, sin duplicación.");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
