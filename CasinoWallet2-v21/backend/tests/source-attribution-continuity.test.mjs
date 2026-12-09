/* =========================================================
   REGRESIÓN DE ATRIBUCIÓN Y CONTINUIDAD SAS

   Utiliza SQLite temporal y comprobantes sintéticos validados.
   No conecta a la Raspberry ni abre la base del usuario.
   Cada caso conserva cargas, principal y premios por fuente.
========================================================= */
import test, { beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { insert, frameFor } from './helpers.mjs';
import { parseAftEvidence } from '../src/security/aftEvidence.js';
import { dispatchIdentity } from '../src/security/dispatchIdentity.js';
import { localMomentFromIso } from '../src/operations/loadChronology.js';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-source-continuity-'));
process.env.CASINO_DB_PATH = path.join(directory, 'test.sqlite');
process.env.CASINO_FINANCIAL_TEST = '1';
process.env.NODE_ENV = 'test';
const { default: db } = await import('../src/database/db.js');
const { buildMeterSourceAttribution } = await import('../src/operations/sourceAttribution.js');
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/session9-sanitized.json', import.meta.url), 'utf8'));
const start = Date.parse('2026-10-27T18:00:00.000Z');
const iso = seconds => new Date(start + seconds * 1000).toISOString();
let loads;
const session = () => db.prepare('SELECT * FROM machine_sessions WHERE id=9').get();

/* Crea una sesión de prueba con dos cargas comprobadas y sin juego. */
function reset({ replay = false, sources = [['balance', 200], ['courtesy', 100]] } = {}) {
    db.transaction(() => {
        db.pragma('defer_foreign_keys = ON');
        for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
            if (name !== 'security_metadata') db.exec(`DELETE FROM "${name}"`);
        }
        for (const table of ['users', 'business_days', 'clients', 'promotions', 'client_promotions', 'gateways', 'machines']) {
            for (const row of fixture[table]) insert(db, table, row);
        }
        db.prepare("UPDATE security_metadata SET value='test-backend-instance' WHERE key='instance_id'").run();
        const row = { ...fixture.machine_sessions[0], created_at: iso(0), updated_at: iso(0),
            started_date: '2026-10-27', started_time: '12:00:00', status: 'active',
            balance_used: 0, promotion_used: 0, courtesy_used: 0, promotion_withdrawable_used: 0,
            coin_in_start: 10000, coin_out_start: 20000, games_played_start: 100,
            cashout_transaction_id: null, cashout_amount: null };
        for (const [source, amount] of sources) row[`${source}_used`] = amount;
        insert(db, 'machine_sessions', row);
        db.prepare('UPDATE machine_sessions SET promotion_replay_version=? WHERE id=9').run(replay ? 1 : 0);
        loads = sources.map(([source, amount], index) => {
            const base = fixture.machine_fund_loads[index % fixture.machine_fund_loads.length];
            const load = { ...base, id: 21 + index, machine_session_id: 9, status: 'completed',
                balance_amount: 0, promotion_amount: 0, courtesy_amount: 0, promotion_withdrawable_amount: 0,
                requested_amount: amount, gateway_command_id: 21 + index,
                machine_reference: `LTEST${21 + index}`, created_at: iso(1 + index * 2), updated_at: iso(100),
                completed_date: '2026-10-27', completed_time: '12:01:40' };
            load[`${source}_amount`] = amount;
            insert(db, 'machine_fund_loads', load);
            const raw = frameFor({ transactionId: load.machine_reference, amountCents: Math.round(amount * 100) });
            const proof = parseAftEvidence(raw, { transactionId: load.machine_reference, direction: 'to_machine', amountCents: Math.round(amount * 100) });
            const command = { ...fixture.gateway_commands[index % fixture.gateway_commands.length], id: load.gateway_command_id,
                payload: JSON.stringify({ fundLoadId: load.id, machineSessionId: 9, machineId: 1, clientId: 1,
                    sessionCreatedAt: iso(0), backendInstanceId: 'test-backend-instance', sasTransactionId: load.machine_reference,
                    requestedAmount: amount, source }), status: 'completed', result: JSON.stringify(proof),
                created_at: iso(1 + index * 2), updated_at: iso(100) };
            insert(db, 'gateway_commands', command);
            const receipt = { version: 3, storeId: 'test-store', identity: dispatchIdentity(command), phase: 'confirmed',
                createdAt: iso(1 + index * 2), updatedAt: iso(2 + index * 2) };
            insert(db, 'gateway_command_dispatches', { command_id: command.id, gateway_id: 1, store_id: 'test-store',
                identity_json: JSON.stringify(receipt.identity), phase: 'confirmed', receipt_json: JSON.stringify(receipt),
                created_at: receipt.createdAt, updated_at: iso(100) });
            insert(db, 'sas_fund_load_confirmation_audit', { command_id: command.id, machine_session_id: 9,
                transaction_id: load.machine_reference, raw_response_hex: raw, state: 'accounted', attempts: 1,
                first_seen_at: iso(100), updated_at: iso(100) });
            return load;
        });
    }).immediate();
}
function meters(second, wager, won, games, observation = false) {
    const stamp = iso(second);
    const data = { coinIn: 10000 + wager, coinOut: 20000 + won, gamesPlayed: 100 + games, updatedAt: stamp };
    if (observation) insert(db, 'machine_session_meter_observations', { session_id: 9, machine_id: 1,
        observed_at: stamp, received_at: stamp, meters_json: JSON.stringify(data), accounting_json: null, credit_json: null });
    else {
        const [date, time] = localMomentFromIso(stamp).split(' ');
        insert(db, 'machine_meters', { machine_id: 1, coin_in: data.coinIn, coin_out: data.coinOut, games_played: data.gamesPlayed,
            recorded_date: date, recorded_time: time, created_date: date, created_time: time, updated_date: date, updated_time: time,
            created_at: stamp, updated_at: stamp });
    }
    return data;
}
function startGame(second) {
    insert(db, 'sas_events', { ...Object.fromEntries(Object.entries(fixture.sas_events[0]).filter(([key]) => key !== 'id')),
        machine_id: 1, event_code: '7E', event_name: 'GAME_START', created_at: iso(second) });
}
function attribute(wager = 5000, won = 325) {
    return buildMeterSourceAttribution({ session: session(), fundLoads: loads, coinInEnd: 10000 + wager,
        coinOutEnd: 20000 + won, denomination: 0.01 });
}
beforeEach(() => reset());
after(() => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });

test('usa una lectura estable conservada únicamente en el expediente de la sesión', () => {
    meters(8, 0, 0, 0, true);
    meters(20, 5000, 325, 1);
    const result = attribute();
    assert.equal(result?.coinInComplete, true);
    assert.equal(result?.coinOutBySource.balance, 3.25);
    assert.equal(result?.endingCreditBySource.balance, 153.25);
    assert.equal(result?.endingCreditBySource.courtesy, 100);
});

test('el premio posterior conserva la fuente de su apuesta sin tratarlo como nueva apuesta', () => {
    meters(8, 0, 0, 0);
    meters(20, 5000, 0, 1);
    meters(21, 5000, 325, 1);
    const result = attribute();
    assert.equal(result?.coinInComplete, true);
    assert.equal(result?.coinOutComplete, true);
    assert.equal(result?.coinInBySource.balance, 50);
    assert.equal(result?.coinOutBySource.balance, 3.25);
});

test('cargas entre lecturas con fuente invariable no requieren inventar la hora de apuesta', () => {
    startGame(15);
    meters(20, 5000, 325, 1);
    const result = attribute();
    assert.equal(result?.coinInComplete, true);
    assert.equal(result?.endingCreditBySource.balance, 153.25);
});

test('política jugable: varios giros no son ambiguos si todo el volumen cabe en la primera fuente', () => {
    reset({ replay: true });
    meters(8, 0, 0, 0);
    meters(20, 5000, 325, 3);
    const result = attribute();
    assert.equal(result?.coinInComplete, true);
    assert.equal(result?.coinOutBySource.balance, 3.25);
});

test('cargas durante juego sin evidencia suficiente conservan la revisión', () => {
    reset({ sources: [['courtesy', 100], ['balance', 200]] });
    meters(20, 5000, 325, 1);
    assert.equal(attribute(), null);
});

test('no acredita un premio sin ninguna apuesta de la sesión', () => {
    meters(8, 0, 0, 0);
    meters(20, 0, 325, 0);
    assert.equal(attribute(0, 325), null);
});

/* =========================================================
   CONTROLES NEGATIVOS: NO CREAR CERTEZA ARTIFICIAL
========================================================= */
for (const replay of [false, true]) {
    test(`premio entre múltiples giros y fuentes realmente cruzadas conserva revisión (${replay})`, () => {
        reset({ replay, sources: [['balance', 10], ['courtesy', 100]] });
        meters(8, 0, 0, 0);
        meters(20, 2000, 500, 2);
        assert.equal(attribute(2000, 500), null);
    });
    test(`coin-out diferido después de cruzar varias fuentes no se inventa (${replay})`, () => {
        reset({ replay, sources: [['balance', 10], ['courtesy', 100]] });
        meters(8, 0, 0, 0);
        meters(20, 2000, 0, 2);
        meters(21, 2000, 500, 2);
        assert.equal(attribute(2000, 500), null);
    });
    test(`sin recibo de la carga no se asignan saldos por mera prioridad (${replay})`, () => {
        reset({ replay });
        db.prepare('UPDATE gateway_commands SET result=NULL WHERE id=21').run();
        meters(8, 0, 0, 0);
        meters(20, 5000, 325, 1);
        assert.equal(attribute(), null);
    });
    test(`carga perteneciente a otra fecha de creación de sesión no sirve como prueba (${replay})`, () => {
        reset({ replay });
        const row = db.prepare('SELECT payload FROM gateway_commands WHERE id=21').get();
        const payload = JSON.parse(row.payload);
        payload.sessionCreatedAt = iso(-100);
        db.prepare('UPDATE gateway_commands SET payload=? WHERE id=21').run(JSON.stringify(payload));
        meters(8, 0, 0, 0);
        meters(20, 5000, 325, 1);
        assert.equal(attribute(), null);
    });
    test(`lecturas de otra máquina en el historial no justifican la carga (${replay})`, () => {
        reset({ replay, sources: [['courtesy', 100], ['balance', 200]] });
        const machine = db.prepare('SELECT * FROM machines WHERE id=1').get();
        insert(db, 'machines', { ...machine, id: 2, gateway_id: null, machine_code: 'OTHER-TEST', name: 'OTHER-TEST', serial_number: 'OTHER-TEST-SERIAL' });
        meters(8, 0, 0, 0, true);
        db.prepare('UPDATE machine_session_meter_observations SET machine_id=2 WHERE session_id=9').run();
        meters(20, 5000, 325, 1);
        assert.equal(attribute(), null);
    });
    test(`un retiro reservado excluye lecturas posteriores sin alterar sus medidores (${replay})`, () => {
        reset({ replay });
        meters(8, 0, 0, 0);
        const end = meters(20, 5000, 325, 1);
        db.prepare("UPDATE machine_sessions SET cashout_transaction_id='RTESTFROZEN' WHERE id=9").run();
        insert(db, 'session_cashout_snapshots', { session_id: 9, session_created_at: iso(0),
            meters_json: JSON.stringify(end), created_at: iso(20.1) });
        meters(30, 10000, 600, 2, true);
        const result = attribute();
        assert.equal(result?.coinInBySource.balance, 50);
        assert.equal(result?.coinOutBySource.balance, 3.25);
        assert.equal(attribute(10000, 600), null);
    });
    test(`no deduplica contadores regresivos ni supone que fueron apuestas nuevas (${replay})`, () => {
        reset({ replay });
        meters(8, 0, 0, 0);
        meters(15, 6000, 325, 1);
        meters(20, 5000, 325, 1);
        assert.equal(attribute(), null);
    });
    test(`un giro empatado con la confirmación no demuestra orden (${replay})`, () => {
        reset({ replay, sources: [['courtesy', 100], ['balance', 200]] });
        startGame(4);
        meters(20, 5000, 325, 1);
        assert.equal(attribute(), null);
    });
    test(`lecturas duplicadas del mismo instante no duplican apuestas ni premios (${replay})`, () => {
        reset({ replay });
        meters(8, 0, 0, 0);
        meters(8, 0, 0, 0, true);
        meters(20, 5000, 325, 1);
        meters(20, 5000, 325, 1, true);
        const result = attribute();
        assert.equal(result?.coinInBySource.balance, 50);
        assert.equal(result?.coinOutBySource.balance, 3.25);
    });
}

test('conserva precisión de milisegundos entre carga y comienzo del giro', () => {
    startGame(4.2);
    meters(4.8, 5000, 325, 1);
    const result = attribute();
    assert.equal(result?.coinInComplete, true);
});

test('el detalle del rechazo informa evidencia faltante sin mutar carteras', () => {
    reset({ sources: [['courtesy', 100], ['balance', 200]] });
    meters(20, 5000, 325, 1);
    const client = db.prepare('SELECT * FROM clients WHERE id=1').get();
    const reasons = [];
    const result = buildMeterSourceAttribution({ session: session(), fundLoads: loads,
        coinInEnd: 15000, coinOutEnd: 20325, denomination: 0.01,
        onReview: reason => reasons.push(reason.code) });
    assert.equal(result, null);
    assert.ok(reasons.includes('SOURCE_LOAD_OVERLAPS_UNOBSERVED_GAME'));
    assert.deepEqual(db.prepare('SELECT * FROM clients WHERE id=1').get(), client);
});

/* Regresión del cierre observado: $100 de saldo + $100 de promoción,
 * once giros de $15, $165 apostados y $165 premiados. Los premios por
 * giro de esta prueba son sintéticos; el log real sólo contiene el total. */
const { saveMeterFrames, sessionMeterFrames } = await import('../src/operations/meterFrames.js');
import { sasCrc } from '../src/security/aftEvidence.js';
const streamId = '57a11d32-872b-4ed2-9ec7-7410460893c1';
function frame19(wager, won, games, id, second) {
    const frame = Buffer.alloc(24); frame[0] = 1; frame[1] = 0x19;
    [10000 + wager, 20000 + won, 0, 0, 100 + games].forEach((value, index) => {
        const digits = String(value).padStart(8, '0');
        for (let n = 0; n < 4; n++) frame[2 + index * 4 + n] = parseInt(digits.slice(n * 2, n * 2 + 2), 16);
    });
    frame.writeUInt16LE(sasCrc(frame.subarray(0, 22)), 22);
    return { storeId: streamId, id, observedAt: iso(second), rawResponseHex: frame.toString('hex') };
}
const machine19 = { id: 1, sas_address: 1 };
for (const replay of [false, true]) {
    test(`detalle LP19 resuelve once giros cruzando saldo/promoción (${replay})`, () => {
        reset({ replay, sources: [['balance', 100], ['promotion', 100]] });
        meters(8, 0, 0, 0);
        meters(40, 16500, 16500, 11);
        assert.equal(attribute(16500, 16500), null, 'reproduce bloqueo sin detalle');
        const batch = Array.from({ length: 11 }, (_, i) => frame19((i + 1) * 1500, (i + 1) * 1500, i + 1, i + 1, 10 + i * 2));
        saveMeterFrames(machine19, batch.toReversed()); // HTTP puede llegar fuera de orden.
        saveMeterFrames(machine19, batch); // respuesta perdida y reintento.
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM machine_meter_frames').get().n, 11);
        const result = attribute(16500, 16500);
        assert.equal(result?.coinInBySource.balance, 100);
        assert.equal(result?.coinInBySource.promotion, 65);
        assert.equal(result?.coinOutBySource.balance, 90);
        assert.equal(result?.coinOutBySource.promotion, 75);
        assert.equal(result?.lockedPromotionWinnings, 75);
        assert.equal(result?.endingCreditBySource.balance, 90);
        assert.equal(result?.endingCreditBySource.promotion, 35);
        assert.deepEqual(attribute(16500, 16500), result, 'reconstruir no modifica saldos');
    });
    test(`un hueco que cruza fuentes conserva el bloqueo (${replay})`, () => {
        reset({ replay, sources: [['balance', 100], ['promotion', 100]] });
        const batch = Array.from({ length: 11 }, (_, i) => frame19((i + 1) * 1500, (i + 1) * 1500, i + 1, i + 1, 10 + i * 2));
        saveMeterFrames(machine19, batch.filter(item => ![6, 7].includes(item.id)));
        assert.equal(attribute(16500, 16500), null);
    });
    test(`el corte de retiro excluye giros posteriores al recibo (${replay})`, () => {
        reset({ replay, sources: [['balance', 100], ['promotion', 100]] });
        saveMeterFrames(machine19, [frame19(1500, 1500, 1, 1, 10), frame19(3000, 3000, 2, 2, 20)]);
        db.prepare("UPDATE machine_sessions SET cashout_transaction_id='RFRAME' WHERE id=9").run();
        insert(db, 'session_cashout_snapshots', { session_id: 9, session_created_at: iso(0),
          meters_json: JSON.stringify({ coinIn:11500, coinOut:21500, gamesPlayed:101, updatedAt:iso(11) }), created_at:iso(11) });
        assert.equal(attribute(1500, 1500)?.coinOutBySource.balance, 15);
    });
}
test('LP19 corrupto y conflicto de identidad revierten todo el lote', () => {
    const good = frame19(1500, 1500, 1, 1, 10);
    const bad = { ...frame19(3000, 3000, 2, 2, 20), rawResponseHex: '00'.repeat(24) };
    assert.throws(() => saveMeterFrames(machine19, [good, bad]));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM machine_meter_frames').get().n, 0);
    saveMeterFrames(machine19, [good]);
    assert.throws(() => saveMeterFrames(machine19, [{ ...good, observedAt: iso(11) }]), /METER_FRAME_CONFLICT/);
    assert.throws(() => saveMeterFrames({ id: 1, sas_address: 2 }, [good]), /ADDRESS_CONFLICT/);
    assert.equal(sessionMeterFrames(session()).length, 1);
});
test('lecturas viejas y de otra máquina no contaminan una sesión', () => {
    const machine = db.prepare('SELECT * FROM machines WHERE id=1').get();
    insert(db, 'machines', { ...machine, id: 2, gateway_id: null, machine_code: 'OTHER-FRAME', name: 'OTHER-FRAME', serial_number: 'OTHER-FRAME-SERIAL' });
    saveMeterFrames({ id: 2, sas_address: 1 }, [frame19(1500, 1500, 1, 1, 10)]);
    saveMeterFrames(machine19, [frame19(1500, 1500, 1, 2, -10)]);
    assert.deepEqual(sessionMeterFrames(session()), []);
});
test('un reenvío tardío conserva el límite entre dos clientes sucesivos', () => {
    db.prepare("UPDATE machine_sessions SET status='completed' WHERE id=9").run();
    insert(db,'machine_sessions',{...session(),id:10,status:'active',created_at:iso(15),updated_at:iso(15)});
    saveMeterFrames(machine19,[frame19(1500,1500,1,1,10),frame19(3000,3000,2,2,20)]);
    assert.equal(sessionMeterFrames(session()).length,1);
    assert.equal(sessionMeterFrames(session())[0].coinIn,11500);
    assert.equal(sessionMeterFrames(db.prepare('SELECT * FROM machine_sessions WHERE id=10').get()).length,1);
});
