import test from "node:test";
import assert from "node:assert/strict";
import { stableSourceForWager } from "../src/operations/sourceContinuity.js";

/* La prueba exige una única cartera durante todo el tramo, aunque el
   capital y los premios ocupen posiciones diferentes al consumirlos. */
for (const replay of [false, true]) {
    for (const source of ["balance", "courtesy", "promotion_withdrawable"]) {
        test(`${source}, política ${replay}: capital y premios anteriores cubren el tramo`, () => {
            const input = { principal: { [source]: 2575 }, winnings: { [source]: 2750 }, replay };
            assert.equal(stableSourceForWager({ ...input, wagered: 5000 }), source);
            assert.equal(stableSourceForWager({ ...input, wagered: 5325 }), source);
            assert.equal(stableSourceForWager({ ...input, wagered: 5326 }), null);
        });
    }
    test(`política ${replay}: no salta fondos de otra cartera para juntar capital y premios`, () => {
        assert.equal(stableSourceForWager({
            principal: { courtesy: 2575 }, winnings: { balance: 1, courtesy: 2750 },
            wagered: 5000, replay
        }), null);
        assert.equal(stableSourceForWager({
            principal: { balance: 2575, promotion: 10000 }, winnings: { balance: 2750 },
            wagered: 5000, replay
        }), null);
        assert.equal(stableSourceForWager({
            principal: { courtesy: 2575, promotion_withdrawable: 100 }, winnings: { courtesy: 2750 },
            wagered: 5000, replay
        }), null);
    });
}
test("capital promocional y ganancias bloqueadas conservan orígenes distintos", () => {
    assert.equal(stableSourceForWager({
        principal: { promotion: 2575 }, winnings: { promotion_locked: 2750 },
        wagered: 5000, replay: true
    }), null);
    assert.equal(stableSourceForWager({
        principal: { promotion_locked: 2575 }, winnings: { promotion_locked: 2750 },
        wagered: 5000, replay: true
    }), "promotion_locked");
});
