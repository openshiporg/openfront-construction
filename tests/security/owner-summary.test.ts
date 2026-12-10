import test from "node:test";
import assert from "node:assert/strict";
import { constructionOwnerSummary } from "../../features/keystone/mutations/payments";

const date = new Date("2026-12-10T12:00:00.000Z");
function fake(member: { portalType: string } | null) {
  const asked: Record<string, unknown> = {};
  const list = (name: string, rows: unknown[]) => ({ findMany: async (args: unknown) => { asked[name] = args; return rows; } });
  const prisma = {
    project: { findUnique: async () => ({ companyId: "co_1", currencyCode: "USD" }) },
    projectMembership: { findFirst: async (args: { where: Record<string, unknown> }) => { asked.membership = args.where; return member; } },
    primeContract: list("contracts", [{ id: "c_1", number: "PC-1", title: "Fit-out", status: "executed", originalContractMinor: BigInt(2480000), approvedChangesMinor: BigInt(185000), revisedContractMinor: BigInt(2665000), billedToDateMinor: BigInt(620000), paidToDateMinor: BigInt(620000) }]),
    changeOrder: list("changeOrders", [{ id: "co_1", number: "CO-1", title: "Sink", status: "posted", totalMinor: BigInt(185000) }]),
    progressClaim: list("claims", [{ id: "pc_1", claimNumber: "PA-001", status: "paid", currentPaymentDueMinor: BigInt(620000), dueAt: date }]),
    payment: list("payments", [{ id: "p_1", paymentNumber: "RCPT-1", status: "settled", amountMinor: BigInt(744000), settledAt: date, paidAt: null }]),
    scheduleTask: list("tasks", [{ id: "t_1", name: "Framing", status: "in_progress", percentComplete: 60, plannedStart: null, plannedFinish: date }]),
  };
  const context = { session: { itemId: "u_1", authType: "session", data: { role: null, companyMemberships: [], projectMemberships: [] } }, sudo: () => ({ prisma }) };
  return { context: context as never, asked };
}

test("the project's client sees contract, changes, bills, payments and published schedule", async () => {
  const { context, asked } = fake({ portalType: "owner" });
  const summary = await constructionOwnerSummary(null, { projectId: "p_1" }, context);
  assert.ok(summary);
  assert.equal(summary.contracts[0].revisedMinor, "2665000");
  assert.equal(summary.changeOrders[0].totalMinor, "185000");
  assert.equal(summary.claims[0].dueMinor, "620000");
  assert.equal(summary.payments[0].paidAt, date.toISOString());
  assert.equal(summary.tasks[0].percentComplete, 60);
  assert.deepEqual(asked.membership, { userId: "u_1", projectId: "p_1", status: "active", portalType: "owner" });
  const text = JSON.stringify(asked);
  assert.match(text, /"direction":"owner"/, "only owner change orders, never subcontract changes");
  assert.match(text, /"claimType":"owner"/, "only bills to the client, never subcontractor claims");
  assert.match(text, /"direction":"receipt"/, "only money received from the client");
  assert.match(text, /"schedule":\{"status":"published"\}/, "only a published schedule");
  assert.doesNotMatch(JSON.stringify(summary), /cost|budget|margin/i);
});

test("anyone who is not the project's client gets nothing", async () => {
  const { context, asked } = fake(null);
  assert.equal(await constructionOwnerSummary(null, { projectId: "p_1" }, context), null);
  assert.equal(asked.contracts, undefined, "no records are read");
});
