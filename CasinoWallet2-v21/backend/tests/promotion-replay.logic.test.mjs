import test from "node:test";
import assert from "node:assert/strict";
import {
    calculateReplayAttribution, validateReplayAllocation,
    emptySources, totalSources, toCents
} from "../src/promotions/replay/promotionReplay.logic.js";

/* Ejemplos acordados, en centavos y sin acceso a red o base operativa. */
const single = (loaded, wagered, won) => calculateReplayAttribution({
    loads: [{ source: "promotion_locked", amountCents: loaded, beforeInterval: 0 }],
    intervals: [{ wageredCents: wagered, wonCents: won }]
});
test("40 cargados, 20 apostados y 5 premiados: vuelven 25, no 85", () => {
    const result = single(4000, 2000, 500);
    assert.equal(result.ending.promotion_locked, 2500);
    assert.equal(6000 + result.ending.promotion_locked, 8500);
    assert.equal(result.eligibleWagered, 2000);
});
test("100 bloqueados, apuesta20 y premios60: saldo140; wagering20", () => {
    const result = single(10000, 2000, 6000);
    assert.equal(result.ending.promotion_locked, 14000);
    assert.equal(result.eligibleWagered, 2000);
});
test("80 menos12 más2: los70 ya incluyen los premios", () => {
    const result = single(8000, 1200, 200);
    assert.equal(result.ending.promotion_locked, 7000);
});
test("mezcla Balance10 Promoción15 Bloqueado10 Cortesía5: wagering25", () => {
    const result = calculateReplayAttribution({
        loads: [["balance",1000],["promotion",1500],["promotion_locked",1000],["courtesy",500]]
            .map(([source, amountCents]) => ({ source, amountCents, beforeInterval: 0 })),
        intervals: [{ wageredCents:4000, wonCents:0 }]
    });
    assert.equal(totalSources(result.wagered), 4000);
    assert.equal(result.eligibleWagered,2500);
    assert.equal(result.wagered.courtesy,500);
});
test("premio promocional puede reapostarse en el mismo juego de sesión", () => {
    const result = calculateReplayAttribution({
        loads: [{ source:"promotion",amountCents:1000,beforeInterval:0 }],
        intervals:[{wageredCents:1000,wonCents:2000},{wageredCents:500,wonCents:0}]
    });
    assert.equal(result.wagered.promotion,1000);
    assert.equal(result.wagered.promotion_locked,500);
    assert.equal(result.ending.promotion_locked,1500);
    assert.equal(result.eligibleWagered,1500);
    const validated = validateReplayAllocation({...result, expectedReturned:1500});
    assert.deepEqual(validated.ending,result.ending);
});
test("no usar una carga futura para financiar apuestas anteriores", () => {
    assert.throws(() => calculateReplayAttribution({
        loads:[{source:"promotion_locked",amountCents:1000,beforeInterval:1}],
        intervals:[{wageredCents:500,wonCents:0}]
    }),/INSUFFICIENT/);
});
test("no inventar premio en Balance sin ningún fondo de Balance", () => {
    const loaded={...emptySources(),promotion_locked:1000};
    const won={...emptySources(),balance:100};
    assert.throws(()=>validateReplayAllocation({loaded,wagered:emptySources(),won,expectedReturned:1100}),/UNFUNDED/);
});
test("el retiro debe coincidir con la conservación completa", () => {
    const result=single(4000,2000,500);
    assert.throws(()=>validateReplayAllocation({...result,expectedReturned:2600}),/CONSERVATION/);
});
test("cargar y devolver sin apostar no aumenta wagering", () => {
    const result=single(4000,0,0);
    assert.equal(result.eligibleWagered,0);
    assert.equal(result.ending.promotion_locked,4000);
});
test("carteras liberadas y Cortesía no aumentan wagering promocional", () => {
    const result=calculateReplayAttribution({
        loads:[{source:"courtesy",amountCents:500,beforeInterval:0},{source:"promotion_withdrawable",amountCents:1000,beforeInterval:0}],
        intervals:[{wageredCents:1000,wonCents:100}]
    });
    assert.equal(result.eligibleWagered,0);
});
test("cantidades fraccionarias, booleanos y valores no finitos se rechazan", () => {
    for (const value of [null,undefined,true,NaN,Infinity,"12.001"]) assert.throws(()=>toCents(value));
    assert.equal(toCents(0.1+0.2),30);
});
test("1000 recorridos deterministas conservan dinero sin reparto proporcional", () => {
    let seed=947;
    const random=()=>{seed=(seed*16807)%2147483647;return seed;};
    for(let i=0;i<1000;i++){
        const loaded=10000+random()%100000;
        const bet=random()%(loaded+1), prize=bet?random()%50000:0;
        const result=single(loaded,bet,prize);
        assert.equal(totalSources(result.ending),loaded-bet+prize);
        assert.deepEqual(validateReplayAllocation({...result,expectedReturned:loaded-bet+prize}).ending,result.ending);
    }
});
