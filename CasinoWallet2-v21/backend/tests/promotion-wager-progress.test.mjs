import test from "node:test";
import assert from "node:assert/strict";
import { calculatePromotionWagerDelta } from "../src/promotions/promotionWagerProgress.logic.js";

test("sesión 9: de 0 a 12 pesos promocionales, sólo si fueron atribuidos", () => {
  const result = calculatePromotionWagerDelta({
    previousAttributedCents: 0, newAttributedCents: 1200,
    remainingCents: 5000, promotionStatus: "active"
  });
  assert.deepEqual(result, { newWagerCents: 1200, appliedCents: 1200 });
});
test("una lectura repetida no suma dos veces", () => {
  assert.deepEqual(calculatePromotionWagerDelta({
    previousAttributedCents: 1200, newAttributedCents: 1200,
    remainingCents: 3800, promotionStatus: "active"
  }), { newWagerCents: 0, appliedCents: 0 });
});
test("sesiones sucesivas aplican sólo el tramo pendiente", () => {
  assert.deepEqual(calculatePromotionWagerDelta({
    previousAttributedCents: 1200, newAttributedCents: 2600,
    remainingCents: 800, promotionStatus: "active"
  }), { newWagerCents: 1400, appliedCents: 800 });
});
test("promoción terminada conserva atribuible, pero no suma requisito", () => {
  assert.deepEqual(calculatePromotionWagerDelta({
    previousAttributedCents: 1200, newAttributedCents: 2000,
    remainingCents: 0, promotionStatus: "completed"
  }), { newWagerCents: 800, appliedCents: 0 });
});
test("rechaza retroceso y cantidades inválidas", () => {
  assert.throws(() => calculatePromotionWagerDelta({
    previousAttributedCents: 1200,newAttributedCents: 1199,remainingCents: 1000,
    promotionStatus: "active"
  }), /REGRESSED/);
  assert.throws(() => calculatePromotionWagerDelta({
    previousAttributedCents: 0,newAttributedCents: -1,remainingCents: 1000,
    promotionStatus: "active"
  }), /INVALID/);
});
