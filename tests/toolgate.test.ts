import { test } from "node:test";
import assert from "node:assert/strict";
import { validateCall, scoreCalls } from "../lib/toolgate.ts";
import { shopperTools } from "../lib/shopper-tools.ts";

test("valid call passes", () => {
  const v = validateCall(shopperTools, {
    toolName: "search_products",
    args: { query: "shoes", maxPrice: 100 },
  });
  assert.deepEqual(v, { ok: true, needsApproval: false });
});

test("invented tool is blocked", () => {
  const v = validateCall(shopperTools, { toolName: "refund_everything", args: {} });
  assert.equal(v.ok, false);
});

test("missing required arg is blocked", () => {
  const v = validateCall(shopperTools, { toolName: "add_to_cart", args: { quantity: 1 } });
  assert.equal(v.ok, false);
  if (!v.ok) assert.match(v.reason, /missing required arg "productId"/);
});

test("wrong type is blocked", () => {
  const v = validateCall(shopperTools, {
    toolName: "add_to_cart",
    args: { productId: "prod_a1", quantity: "two" },
  });
  assert.equal(v.ok, false);
});

test("pattern, bounds, and enum are enforced", () => {
  assert.equal(
    validateCall(shopperTools, { toolName: "add_to_cart", args: { productId: "x", quantity: 1 } }).ok,
    false,
  );
  assert.equal(
    validateCall(shopperTools, { toolName: "add_to_cart", args: { productId: "prod_a1", quantity: 50 } }).ok,
    false,
  );
  assert.equal(
    validateCall(shopperTools, { toolName: "checkout", args: { cartId: "c1", currency: "JPY" } }).ok,
    false,
  );
});

test("unexpected arg is blocked", () => {
  const v = validateCall(shopperTools, {
    toolName: "search_products",
    args: { query: "shoes", admin: true },
  });
  assert.equal(v.ok, false);
});

test("checkout passes but needs approval", () => {
  const v = validateCall(shopperTools, {
    toolName: "checkout",
    args: { cartId: "cart_9", currency: "USD" },
  });
  assert.deepEqual(v, { ok: true, needsApproval: true });
});

test("scoreCalls counts pass, approval, failures", () => {
  const result = scoreCalls(shopperTools, [
    { toolName: "search_products", args: { query: "shoes" } },
    { toolName: "checkout", args: { cartId: "c1", currency: "EUR" } },
    { toolName: "nope", args: {} },
  ]);
  assert.equal(result.total, 3);
  assert.equal(result.passed, 2);
  assert.equal(result.approval, 1);
  assert.equal(result.failures.length, 1);
});
