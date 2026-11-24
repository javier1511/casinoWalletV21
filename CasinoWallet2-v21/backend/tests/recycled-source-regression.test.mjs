import test from "node:test";
import assert from "node:assert/strict";
import {
    calculateReplayAttribution,
    validateReplayAllocation,
    emptySources,
    totalSources
} from "../src/promotions/replay/promotionReplay.logic.js";
import { recycledSourceForInterval } from "../src/operations/sourceContinuity.js";

/* Importes y deltas del expediente 13, sin datos de la clienta.
   Dos lecturas agrupan 2 y 9 giros; no inventamos premios por giro. */
test("sesión 13: la cortesía se reapuesta entre lecturas y devuelve 0.75", () => {
    const result = calculateReplayAttribution({
        loads: [
            { source: "promotion", amountCents: 375, beforeInterval: 0 },
            { source: "promotion_locked", amountCents: 3900, beforeInterval: 0 },
            { source: "courtesy", amountCents: 10000, beforeInterval: 0 }
        ],
        intervals: [
            { wageredCents: 6000, wonCents: 0, games: 2 },
            { wageredCents: 13500, wonCents: 5300, games: 9 }
        ]
    });
    assert.equal(result.wagered.promotion, 375);
    assert.equal(result.wagered.promotion_locked, 3900);
    assert.equal(result.wagered.courtesy, 15225);
    assert.equal(result.won.courtesy, 5300);
    assert.equal(result.ending.courtesy, 75);
    assert.equal(totalSources(result.ending), 75);
    assert.equal(result.eligibleWagered, 4275);
    assert.equal(result.lockedGenerated, 0);
    assert.deepEqual(validateReplayAllocation({
        ...result,
        expectedReturned: 75
    }).ending, result.ending);
});

for (const source of ["balance", "promotion_locked", "courtesy", "promotion_withdrawable"]) {
    test(`${source}: reutilizar premios conserva el origen y el saldo`, () => {
        const loads = [{ source, amountCents: 1000, beforeInterval: 0 }];
        const detailed = calculateReplayAttribution({
            loads,
            intervals: [
                { wageredCents: 800, wonCents: 900 },
                { wageredCents: 700, wonCents: 0 }
            ]
        });
        const grouped = calculateReplayAttribution({
            loads,
            intervals: [{ wageredCents: 1500, wonCents: 900, games: 2 }]
        });
        assert.deepEqual(grouped, detailed);
        assert.equal(grouped.ending[source], 400);
        assert.equal(grouped.eligibleWagered, source === "promotion_locked" ? 1500 : 0);
        assert.deepEqual(validateReplayAllocation({
            ...grouped,
            expectedReturned: 400
        }).ending, grouped.ending);
    });
}

test("no usa el premio de un solo giro para financiar la apuesta del mismo giro", () => {
    for (const games of [undefined, null, 0, 1, 1.5, -1]) {
        assert.throws(() => calculateReplayAttribution({
            loads: [{ source: "courtesy", amountCents: 1000, beforeInterval: 0 }],
            intervals: [{ wageredCents: 1500, wonCents: 900, games }]
        }), /INSUFFICIENT_OBSERVED_CREDIT/);
    }
});

test("una mezcla o capital promocional no se convierte en fuente única", () => {
    for (const loads of [
        [{ source: "promotion", amountCents: 1000, beforeInterval: 0 }],
        [
            { source: "balance", amountCents: 500, beforeInterval: 0 },
            { source: "courtesy", amountCents: 500, beforeInterval: 0 }
        ],
        [
            { source: "promotion_locked", amountCents: 500, beforeInterval: 0 },
            { source: "courtesy", amountCents: 500, beforeInterval: 0 }
        ]
    ]) {
        assert.throws(() => calculateReplayAttribution({
            loads,
            intervals: [{ wageredCents: 1500, wonCents: 900, games: 2 }]
        }), /INSUFFICIENT_OBSERVED_CREDIT/);
    }
});

test("una fuente agotada no oculta premios todavía disponibles de otra cartera", () => {
    assert.equal(recycledSourceForInterval({
        principal: { ...emptySources(), courtesy: 500 },
        winnings: { ...emptySources(), balance: 500 },
        wagered: 1500,
        won: 900,
        games: 2
    }), null);
});

test("no inventa crédito inicial, usa cargas futuras ni acepta un saldo negativo", () => {
    for (const [loads, wonCents] of [
        [[], 2000],
        [[{ source: "courtesy", amountCents: 1000, beforeInterval: 1 }], 2000],
        [[{ source: "courtesy", amountCents: 1000, beforeInterval: 0 }], 499]
    ]) {
        assert.throws(() => calculateReplayAttribution({
            loads,
            intervals: [{ wageredCents: 1500, wonCents, games: 2 }]
        }), /INSUFFICIENT_OBSERVED_CREDIT/);
    }
});

test("el premio diferido posterior mantiene su fuente sin contar dos veces el anterior", () => {
    const result = calculateReplayAttribution({
        loads: [{ source: "courtesy", amountCents: 1000, beforeInterval: 0 }],
        intervals: [
            { wageredCents: 1500, wonCents: 900, games: 2 },
            { wageredCents: 0, wonCents: 200, games: 0 }
        ]
    });
    assert.equal(result.wagered.courtesy, 1500);
    assert.equal(result.won.courtesy, 1100);
    assert.equal(result.ending.courtesy, 600);
});

test("1000 secuencias de una fuente producen el mismo resultado agrupadas por lectura", () => {
    let seed = 130075;
    const random = () => { seed = seed * 16807 % 2147483647; return seed; };
    const sources = ["balance", "promotion_locked", "courtesy", "promotion_withdrawable"];
    for (let index = 0; index < 1000; index += 1) {
        const source = sources[index % sources.length];
        const capital = 1 + random() % 10000;
        const loads = [{ source, amountCents: capital, beforeInterval: 0 }];
        const intervals = [];
        let credit = capital;
        for (let game = 0; game < 12 && credit > 0; game += 1) {
            const bet = 1 + random() % credit;
            const prize = random() % 5000;
            intervals.push({ wageredCents: bet, wonCents: prize });
            credit += prize - bet;
        }
        const detailed = calculateReplayAttribution({ loads, intervals });
        const grouped = calculateReplayAttribution({ loads, intervals: [{
            wageredCents: intervals.reduce((sum, row) => sum + row.wageredCents, 0),
            wonCents: intervals.reduce((sum, row) => sum + row.wonCents, 0),
            games: intervals.length
        }] });
        assert.deepEqual(grouped, detailed);
        assert.equal(totalSources(grouped.ending), credit);
    }
});
