import test from "node:test";
import assert from "node:assert/strict";
import { validateHistoricalAccounting } from "../src/operations/historicalAccounting.js";
import { parseAftEvidence } from "../src/security/aftEvidence.js";

const originalReceipt = "0172544301FF8000000003250000000000000000000003010000001352433843313641324137303330383732303743102220261810010000000000000800000045046461620800000000000000000800000000000000006F97";
const transactionId = "RC8C16A2A703087207C";
const cashout = parseAftEvidence(originalReceipt, {
  transactionId,
  direction: "from_machine",
  allowPartialCashout: true
});
const now = Date.now();
const fresh = new Date(now - 1000).toISOString();
const snapshot = {coinIn:44188775, coinOut:4681300,gamesPlayed:1167162};
const session = {
  id:2,status:"active",machine_id:1,client_id:1,
  cashout_transaction_id: transactionId, balance_used:300,
  promotion_used:0, courtesy_used:0,promotion_withdrawable_used:0,
  client_promotion_id:null, sas_denomination_code:2,
  coin_in_start:44157875,coin_out_start:4680075,games_played_start:1167140
};
const accounting = {source:"SAS_1F",verified:true,code:1,value:0.01,updatedAt:fresh};
const telemetry = {
  gameDenomination:{code:2},
  meters:{...snapshot},
  credit:{verified:true,totalCents:0,updatedAt:fresh,sasAddress:1,assetNumber:"01000000"}
};
const parameters = {session,accounting,telemetry,snapshot,cashout,otherSessions:0,observedAccounting:[],now};
test("sesión 2: recibo parcial real de 325 centavos y contadores coinciden",()=>{
  assert.equal(cashout.transferStatus,1);
  const r=validateHistoricalAccounting(parameters);
  assert.equal(r.historicalReconstruction,true);
  assert.equal(r.wageredCents,30900);
  assert.equal(r.wonCents,1225);
  assert.equal(r.returnedCents,325);
  assert.equal(r.value,0.01);
});
const failures = [
  ["otra cartera",{session:{...session,promotion_used:1}},"MULTIPLE_WALLETS"],
  ["ID de retiro diferente",{session:{...session,cashout_transaction_id:"WRONG"}},"CASHOUT_PROOF_MISSING"],
  ["medidores cambiaron",{telemetry:{...telemetry,meters:{...snapshot,coinIn:snapshot.coinIn+1}}},"METERS_CHANGED"],
  ["saldo físico no cero",{telemetry:{...telemetry,credit:{...telemetry.credit,totalCents:325}}},"CREDIT_NOT_ZERO"],
  ["importe SAS diferente",{cashout:{...cashout,amountCents:100}},"CASHOUT_MISMATCH"],
  ["unidad modificada",{observedAccounting:[{verified:true,code:2,value:0.05}]},"UNIT_CHANGED"],
  ["sesiones superpuestas",{otherSessions:1},"OTHER_SESSION"],
  ["denominación juego alterada",{telemetry:{...telemetry,gameDenomination:{code:3}}},"GAME_DENOMINATION_CHANGED"],
  ["lectura vencida",{accounting:{...accounting,updatedAt:new Date(now-120000).toISOString()}},"READING_STALE"],
  ["recibo sin verificación",{cashout:{...cashout,transactionIdVerified:false}},"PROOF_MISSING"],
  ["datos de inicio incompletos",{session:{...session,coin_in_start:null}},"START_METERS_MISSING"]
];
for(const [name,change,message] of failures) {
  test(`rechaza ${name}`,()=>assert.throws(()=>validateHistoricalAccounting({...parameters,...change}),new RegExp(message)));
}
