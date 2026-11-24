/* =========================================================
   MODELO INDEPENDIENTE: PRIORIDAD, CENTAVOS Y AGRUPACIÓN

   No usa el cálculo de producción para generar el resultado esperado.
   Recorre las 31 combinaciones no vacías de cinco carteras con importes
   de frontera y una semilla fija. Compara cada sesión giro a giro y
   con intervalos agrupados sólo cuando la evidencia permite hacerlo.
   Un rechazo conservador se subdivide en la PRUEBA; nunca en producción.
========================================================= */
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateReplayAttribution } from '../src/promotions/replay/promotionReplay.logic.js';
import { stableSourceForWager, recycledSourceForInterval } from '../src/operations/sourceContinuity.js';

const sources = ['balance', 'promotion', 'promotion_locked', 'courtesy', 'promotion_withdrawable'];
const zero = () => ({ balance: 0, promotion: 0, promotion_locked: 0, courtesy: 0, promotion_withdrawable: 0 });
const sum = values => Object.values(values).reduce((total, value) => total + value, 0);
function model(initial) {
    const capital = { ...initial }, prizes = zero(), wagered = zero(), won = zero();
    let latest = null;
    return {
        capital, prizes, wagered, won,
        play(bet, award) {
            let pending = bet;
            function debit(bag, source) {
                const amount = Math.min(pending, bag[source]);
                if (!amount) return;
                bag[source] -= amount;
                wagered[source] += amount;
                pending -= amount;
                latest = source;
            }
            for (const source of sources) {
                debit(capital, source);
                if (source === 'promotion_locked') debit(prizes, source);
            }
            for (const source of ['balance', 'courtesy', 'promotion_withdrawable']) debit(prizes, source);
            assert.equal(pending, 0, 'el generador sólo apuesta crédito disponible');
            if (award) {
                assert.ok(latest);
                won[latest] += award;
                prizes[latest === 'promotion' ? 'promotion_locked' : latest] += award;
            }
        },
        ending() { return Object.fromEntries(sources.map(source => [source, capital[source] + prizes[source]])); }
    };
}
let seed = 0x14c051;
function random(limit) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % limit; }
const counts = { sessions: 0, games: 0, acceptedGroups: 0, conservativeSplits: 0 };

test('todas las combinaciones de carteras: modelo independiente, premios y agrupaciones', () => {
    const amounts = [1, 25, 75, 100, 2575, 10000];
    for (let mask = 1; mask < 32; mask++) {
        for (let sample = 0; sample < 64; sample++) {
            const initial = zero();
            sources.forEach((source, index) => { if (mask & (1 << index)) initial[source] = amounts[random(amounts.length)]; });
            const loads = sources.filter(source => initial[source]).map(source => ({ source, amountCents: initial[source], beforeInterval: 0 }));
            const oracle = model(initial);
            const intervals = [];
            for (let game = 0; game < 16; game++) {
                const available = sum(oracle.ending());
                if (!available) break;
                const bet = game % 5 === 0 ? Math.min(available, 2575) : 1 + random(Math.min(available, 5000));
                const award = [0, 1, 75, bet, 1000, 2750, 43250][random(7)];
                oracle.play(bet, award);
                intervals.push({ wageredCents: bet, wonCents: award, games: 1 });
                // Premios tardíos sin nueva apuesta conservan la última fuente.
                if (game % 4 === 0) {
                    const delayed = random(101);
                    oracle.play(0, delayed);
                    intervals.push({ wageredCents: 0, wonCents: delayed, games: 0 });
                }
                counts.games++;
            }
            const detailed = calculateReplayAttribution({ loads, intervals });
            assert.deepEqual(detailed.ending, oracle.ending(), `mask=${mask}, sample=${sample}`);
            assert.deepEqual(detailed.wagered, oracle.wagered);
            assert.deepEqual(detailed.won, oracle.won);
            assert.equal(sum(detailed.ending), sum(initial) + sum(detailed.won) - sum(detailed.wagered));
            const grouped = [];
            for (let index = 0; index < intervals.length;) {
                const width = 1 + random(4);
                const part = intervals.slice(index, index + width);
                const aggregate = {
                    wageredCents: part.reduce((n, row) => n + row.wageredCents, 0),
                    wonCents: part.reduce((n, row) => n + row.wonCents, 0),
                    games: part.reduce((n, row) => n + row.games, 0)
                };
                const before = calculateReplayAttribution({ loads, intervals: grouped });
                const winnings = Object.fromEntries(sources.map(source => [source, before.ending[source] - before.principalRemaining[source]]));
                // No agrupar un premio diferido anterior con otra apuesta:
                // eso borraría la frontera observada entre dos orígenes.
                const beginsWithPriorPrize = part[0].wageredCents === 0 && part[0].wonCents > 0 && aggregate.wageredCents > 0;
                const proven = !beginsWithPriorPrize && (part.length === 1 || aggregate.wageredCents === 0 ||
                    stableSourceForWager({ principal: before.principalRemaining, winnings, wagered: aggregate.wageredCents, replay: true }) ||
                    recycledSourceForInterval({ principal: before.principalRemaining, winnings, wagered: aggregate.wageredCents, won: aggregate.wonCents, games: aggregate.games }));
                if (proven) { grouped.push(aggregate); index += part.length; counts.acceptedGroups++; }
                else { grouped.push(intervals[index++]); counts.conservativeSplits++; }
            }
            const result = calculateReplayAttribution({ loads, intervals: grouped });
            assert.deepEqual(result, detailed, `agrupación mask=${mask}, sample=${sample}`);
            counts.sessions++;
        }
    }
    console.log('MODELO_PREVENTIVO', JSON.stringify(counts));
});
