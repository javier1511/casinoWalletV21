import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { sasCrc } from "../src/security/aftEvidence.js";
export function frameFor({
  transactionId,
  direction = "to_machine",
  amountCents = 10000,
  status = 0,
  restricted = 0,
  nonrestricted = 0,
  sasAddress = 1
}) {
  // Estructura de respuesta 72 utilizada por el motor adjunto.
  const id = Buffer.from(transactionId, "ascii");
  const frame = Buffer.alloc(30 + id.length);
  frame[0] = sasAddress;
  frame[1] = 0x72;
  frame[2] = frame.length - 5;
  frame[4] = status;
  frame[6] = direction === "from_machine" ? 0x80 : 0;
  const bcd = (value, offset) => {
    const digits = String(value).padStart(10, "0");
    if (digits.length !== 10) throw Error("fixture amount too large");
    for (let i = 0; i < 5; i++) frame[offset + i] = Number.parseInt(digits.slice(i * 2, i * 2 + 2), 16);
  };
  bcd(amountCents - restricted - nonrestricted, 7);
  bcd(restricted, 12);
  bcd(nonrestricted, 17);
  frame[23] = 1;
  frame[27] = id.length;
  id.copy(frame, 28);
  frame.writeUInt16LE(sasCrc(frame.subarray(0, -2)), frame.length - 2);
  return frame.toString("hex");
}
export function insert(db, table, data) {
  const columns = Object.keys(data);
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`).run(...Object.values(data)).lastInsertRowid);
}
export const transactionId = (prefix = "L") => prefix + randomBytes(9).toString("hex").toUpperCase();

/* Configuración exclusiva de fixtures sintéticas de flujos anteriores. Estos
 * casos verifican una reserva comercial 7.5% y retenciones sobre premio 1%/6%;
 * esos importes históricos se declaran expresamente en el laboratorio, no son
 * tasas fiscales sugeridas para ninguna plaza real. Las pruebas fiscales que
 * validan el perfil Tamaulipas usan sus propios conceptos y NO este helper. */
export function configureSyntheticOperationsFixture(db, adminId, { validFrom = "2000-01-01", validUntil = null, wagering = true, reserve = true } = {}) {
  const now = new Date().toISOString();
  const label = "SOLO LABORATORIO: configuración histórica sintética";
  return db.transaction(() => {
    const profile = insert(db,"fiscal_profiles",{
      code:"FIXTURE-HISTORICO",name:label,entity_code:"FIXTURE",entity_name:"Laboratorio aislado",
      version:1,status:"draft",valid_from_date:validFrom,valid_until_date:validUntil,
      fiscal_validated:1,validation_reference:"DICTAMEN-SINTETICO-PRUEBAS",created_by:adminId,created_at:now,updated_by:adminId,updated_at:now,
    });
    for (const [code,name,jurisdiction,rate] of [["federal_isr_prize","ISR de premio sintético","federal",100],["state_prize_tax","Retención estatal sintética","state",600]]) {
      insert(db,"fiscal_tax_concepts",{
        fiscal_profile_id:profile,code,name,jurisdiction,taxpayer_role:"participant",event_type:"prize",taxable_base_type:"prize_amount",
        rate_bps:rate,settlement_mode:"withheld_from_client",causation_moment:"prize_payment",legal_reference:"Fixture sintética exclusivamente",
      });
    }
    db.prepare("UPDATE fiscal_profiles SET status='active',approved_by=?,approved_at=?,approval_reason=? WHERE id=?").run(adminId,now,label,profile);
    if (reserve) insert(db,"commercial_deposit_policies",{
      code:"FIXTURE-RESERVA",name:"Reserva histórica sintética (7.5%)",version:1,status:"active",valid_from_date:validFrom,valid_until_date:validUntil,
      base_percent_bps:7500,reserve_percent_bps:1000,notes:label,approved_by:adminId,approved_at:now,approval_reason:label,
      created_by:adminId,created_at:now,updated_by:adminId,updated_at:now,
    });
    if (wagering) insert(db,"balance_wagering_rules",{ enabled:0,multiplier_tenths:10,user_id:adminId,sales_cutoff_id:0,session_event_cutoff_id:0,created_at:now });
    return profile;
  }).immediate();
}

// Los montos de las regresiones históricas se mantienen; los comprobantes de
// nuevas operaciones incluyen también la versión y el tratamiento autorizado.
export function assertSyntheticDeposit(actual, expected) {
  const { fiscalProfile, commercialPolicy, structured, fiscalWithheld, ...amounts } = actual;
  assert.deepEqual(amounts, expected);
  assert.equal(structured, true);
  assert.equal(fiscalWithheld, 0);
  assert.equal(fiscalProfile.entityCode, "FIXTURE");
  assert.equal(fiscalProfile.version, 1);
  assert.equal(commercialPolicy.code, "FIXTURE-RESERVA");
  assert.equal(commercialPolicy.effectiveReservePercentBps, 750);
}

export function assertSyntheticWithdrawal(actual, expected) {
  const { fiscal, fiscalProfileId, ...base } = actual;
  const { fiscal: simulatedFiscal, fiscalProfileId: simulatedId, ...expectedBase } = expected;
  assert.deepEqual(base, expectedBase);
  assert.equal(fiscalProfileId, fiscal.profileId);
  assert.equal(fiscal.entityCode, "FIXTURE");
  assert.equal(fiscal.profileVersion, 1);
  assert.ok(fiscal.assessmentId > 0);
  assert.equal(fiscal.taxableBase, actual.prize);
  assert.equal(fiscal.withheldTax, Math.round((actual.federal+actual.state)*100)/100);
  assert.equal(fiscal.clientNet, actual.net);
  if (simulatedFiscal) {
    assert.equal(fiscalProfileId, simulatedId);
    const { lines, ...previewFields } = simulatedFiscal;
    for (const [key,value] of Object.entries(previewFields)) assert.deepEqual(fiscal[key], value, key);
    assert.equal(fiscal.lines.length, lines.length);
    for (const [index,line] of lines.entries()) for (const [key,value] of Object.entries(line)) assert.deepEqual(fiscal.lines[index][key], value, key);
  }
}

// Trama LP 1F sintética: contabilidad a $0.05 para los casos históricos de esta suite.
export function accountingFrame(code = 2) {
  const bytes = Buffer.alloc(24);
  bytes[0] = 1;
  bytes[1] = 0x1f;
  bytes[7] = code;
  bytes.writeUInt16LE(sasCrc(bytes.subarray(0, -2)), 22);
  return bytes.toString("hex");
}
