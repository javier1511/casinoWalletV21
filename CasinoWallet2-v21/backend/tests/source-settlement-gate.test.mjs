import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";
import { requiresSourceSettlementReview } from "../src/operations/sourceSettlementGate.js";

const serviceCode = fs.readFileSync(fileURLToPath(new URL("../src/gateway/machineSessions.service.js", import.meta.url)), "utf8");
const controllerCode = fs.readFileSync(fileURLToPath(new URL("../src/gateway/machineSessions.controller.js", import.meta.url)), "utf8");

const complete = {
  coinInComplete: true,
  coinOutComplete: true,
  endingCreditBySource: { balance: 0, promotion: 32.4, courtesy: 100, promotion_withdrawable: 0 }
};

test("Sesión mixta sin evidencia conserva pendiente la distribución", () => {
  assert.equal(requiresSourceSettlementReview({ source: "mixed", wageredAmount: 12, attribution: null }), true);
  assert.equal(requiresSourceSettlementReview({ source: "mixed", wageredAmount: 12, attribution: { ...complete, coinOutComplete: false } }), true);
  assert.equal(requiresSourceSettlementReview({ source: "mixed", wageredAmount: 12, attribution: { ...complete, endingCreditBySource: null } }), true);
});

test("Atribución completa o una única cartera pueden liquidarse", () => {
  assert.equal(requiresSourceSettlementReview({ source: "mixed", wageredAmount: 12, attribution: complete }), false);
  assert.equal(requiresSourceSettlementReview({ source: "balance", wageredAmount: 12, attribution: null }), false);
  assert.equal(requiresSourceSettlementReview({ source: "mixed", wageredAmount: 0, attribution: null }), false);
});

/* Estas comprobaciones inspeccionan nodos de JavaScript, no espacios ni
   comillas. Mantienen la barrera de liquidación aunque cambie el formato. */
const nodes = (root) => {
    const result = [];
    const visit = (value) => {
        if (!value || typeof value !== "object") {
            return;
        }
        if (value.type) {
            result.push(value);
        }
        for (const child of Object.values(value)) {
            if (Array.isArray(child)) {
                child.forEach(visit);
            } else if (child && typeof child === "object") {
                visit(child);
            }
        }
    };
    visit(root);
    return result;
};
const serviceNodes = nodes(parse(serviceCode, { sourceType: "module" }));
const controllerNodes = nodes(parse(controllerCode, { sourceType: "module" }));
const closeDeclaration = serviceNodes.find((node) => {
    return node.type === "VariableDeclarator" && node.id.name === "performSessionClosing";
});
assert.ok(closeDeclaration, "Debe existir el servicio de cierre");
const closeNodes = nodes(closeDeclaration.init.body);
const declaration = (name) => {
    return closeNodes.find((node) => {
        return node.type === "VariableDeclarator" && node.id.name === name;
    });
};
const callName = (node) => {
    return node.callee?.name || node.callee?.property?.name;
};
const firstCall = (name) => {
    return closeNodes.find((node) => {
        return node.type === "CallExpression" && callName(node) === name;
    });
};

test("El control contable se ejecuta después de recuperar el AFT", () => {
    const returned = declaration("returnedAmount");
    const attribution = declaration("sourceAttribution");
    const transaction = declaration("transaction");
    const incident = closeNodes.find((node) => {
        return node.type === "StringLiteral" && node.value === "cashout_confirmed_source_pending";
    });
    assert.ok(returned && attribution && incident && transaction);
    assert.equal(callName(returned.init), "toMoney");
    assert.equal(returned.init.arguments[0].object.name, "cashout");
    assert.equal(returned.init.arguments[0].property.name, "amount");
    assert.equal(callName(transaction.init), "transaction");
    assert.equal(transaction.init.callee.object.name, "db");
    assert.ok(returned.start < attribution.start && attribution.start < incident.start && incident.start < transaction.start);
    for (const name of ["reserveCashoutTransactionId", "recoverExistingCashout"]) {
        const call = firstCall(name);
        assert.ok(call && call.start < returned.start, name);
    }
    const code = declaration("incidentCode");
    assert.equal(code.init.value, "SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING");
    assert.ok(code.start > attribution.start && code.start < transaction.start);
});

test("Ninguna cartera recibe abono al fallar la atribución", () => {
    const guard = closeNodes.find((node) => {
        return node.type === "IfStatement" && nodes(node.test).some((part) => {
            return part.type === "CallExpression" && callName(part) === "requiresSourceSettlementReview";
        });
    });
    assert.ok(guard, "Debe existir la barrera de atribución");
    assert.ok(guard.end < declaration("transaction").start);
    const protectedBranch = nodes(guard.consequent);
    assert.ok(protectedBranch.some((node) => node.type === "ThrowStatement"));
    for (const name of ["creditWallet", "registerPromotionWagerProgress", "closeSession"]) {
        assert.equal(protectedBranch.some((node) => node.type === "CallExpression" && callName(node) === name), false, name);
    }
});

test("RFID responde 409 y ofrece el expediente, sin tratarlo como 500 interno", () => {
    const propertyName = (node) => node.key?.name || node.key?.value;
    const mapping = controllerNodes.find((node) => {
        return node.type === "ObjectProperty" && propertyName(node) === "SESSION_CASHOUT_CONFIRMED_SOURCE_PENDING";
    });
    assert.equal(mapping?.value.elements[0].value, 409);
    assert.ok(controllerNodes.some((node) => node.type === "ObjectProperty" && propertyName(node) === "nextAction" && node.value.value === "APPROVE_SOURCE_ALLOCATION_ONLY"));
    assert.ok(controllerNodes.some((node) => node.type === "ObjectProperty" && propertyName(node) === "walletCreditApplied" && node.value.value === false));
});
