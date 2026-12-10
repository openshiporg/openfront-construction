import test from "node:test";
import assert from "node:assert/strict";
import { plainFieldLabel } from "../../features/keystone/ui-create-access";

test("generated record pages use plain field labels", () => {
  assert.equal(plainFieldLabel("amountMinor"), "Amount");
  assert.equal(plainFieldLabel("originalAmountMinor"), "Original amount");
  assert.equal(plainFieldLabel("earnedLessRetainageMinor"), "Earned less retainage");
  assert.equal(plainFieldLabel("idempotencyKeys"), "Saved actions");
  assert.equal(plainFieldLabel("idempotencyKey"), "Saved action");
  assert.equal(plainFieldLabel("isDemo"), "Starter workspace");
  assert.equal(plainFieldLabel("name"), null);
  assert.equal(plainFieldLabel("Minor"), null);
});
