import assert from "node:assert/strict";
import { validatePlanCopy, resolvePlanCatalog, defaultPlanCopy, PLAN_COPY_LIMITS } from "../lib/plan-catalog";

const ok = { name: "Pro", tagline: "For agencies.", features: ["8 audits per day", "CSV export"] };

// valid copy is accepted and trimmed
const v = validatePlanCopy({ pro: { ...ok, name: "  Pro  ", features: ["  a  ", "", "b"] } });
assert.ok(v.ok);
assert.deepEqual(v.ok && v.value.pro, { name: "Pro", tagline: "For agencies.", features: ["a", "b"] });

// null resets to default
const r = validatePlanCopy({ standard: null });
assert.ok(r.ok && r.value.standard === null);

// limits enforced
assert.equal(validatePlanCopy({ pro: { ...ok, name: "" } }).ok, false, "empty name rejected");
assert.equal(validatePlanCopy({ pro: { ...ok, name: "x".repeat(PLAN_COPY_LIMITS.name + 1) } }).ok, false, "long name rejected");
assert.equal(validatePlanCopy({ pro: { ...ok, tagline: "x".repeat(PLAN_COPY_LIMITS.tagline + 1) } }).ok, false, "long tagline rejected");
assert.equal(validatePlanCopy({ pro: { ...ok, features: Array(PLAN_COPY_LIMITS.features + 1).fill("f") } }).ok, false, "too many features rejected");
assert.equal(validatePlanCopy({ pro: { ...ok, features: ["x".repeat(PLAN_COPY_LIMITS.feature + 1)] } }).ok, false, "long feature rejected");
assert.equal(validatePlanCopy({ pro: { ...ok, features: "not a list" } }).ok, false, "non-list features rejected");
assert.equal(validatePlanCopy({ pro: "string" }).ok, false, "non-object plan rejected");

// control characters and markup stay as plain text (rendered by React, but cleaned here too)
const c = validatePlanCopy({ pro: { ...ok, name: "Pro\u0000<b>x</b>" } });
assert.ok(c.ok && !/[\u0000-\u001F]/.test(c.ok && c.value.pro!.name));

// stored junk falls back to the code default for that plan only
const resolved = resolvePlanCatalog({ pro: { name: 5 }, standard: { name: "Std", tagline: "t", features: ["a"] } });
assert.deepEqual(resolved.pro, defaultPlanCopy("pro"), "malformed stored plan falls back");
assert.equal(resolved.standard.name, "Std", "valid stored plan is used");
assert.equal(resolvePlanCatalog(null).free.name, defaultPlanCopy("free").name);

console.log("plan catalog tests passed");
