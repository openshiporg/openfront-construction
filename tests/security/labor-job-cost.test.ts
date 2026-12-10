import test from "node:test";
import assert from "node:assert/strict";
import { postLaborToBudgetLine } from "../../features/keystone/mutations/workflows";

const fakeTx = (lines: Array<{ id: string; budgetId: string }>) => {
  const calls: Array<{ model: string; where: unknown; data: Record<string, { increment?: bigint; decrement?: bigint }> }> = [];
  const model = (name: string) => ({ update: async (args: { where: unknown; data: never }) => { calls.push({ model: name, ...args }); } });
  const tx = { prisma: { $queryRawUnsafe: async () => lines, budgetLineItem: model("line"), budget: model("budget") } };
  return { tx: tx as never, calls };
};

test("recorded labor adds to the actual cost of its budget line and budget", async () => {
  const { tx, calls } = fakeTx([{ id: "line_1", budgetId: "b_1" }]);
  await postLaborToBudgetLine(tx, "p_1", "code_1", "132000");
  assert.deepEqual(calls.map(call => call.model), ["line", "budget"]);
  assert.deepEqual(calls[0].where, { id: "line_1" });
  assert.equal(calls[0].data.actualCostMinor.increment, BigInt(132000));
  assert.equal(calls[0].data.projectedFinalCostMinor.increment, BigInt(132000));
  assert.equal(calls[0].data.projectedOverUnderMinor.decrement, BigInt(132000));
  assert.equal(calls[1].data.totalActualMinor.increment, BigInt(132000));
});

test("labor against a code with no budget line is refused in plain words and posts nothing", async () => {
  const { tx, calls } = fakeTx([]);
  await assert.rejects(() => postLaborToBudgetLine(tx, "p_1", "code_x", "5000"), /no budget line yet/);
  assert.equal(calls.length, 0);
});
