import test from "node:test";
import assert from "node:assert/strict";
import { constructionProjectOptions } from "../../features/keystone/queries/construction";

/** A project manager who holds one project (not every project in the company). */
const managerRole = { id: "r_pm", name: "Project Manager", canAccessDashboard: true, canReadPeople: true, canManagePeople: true };
const fieldRole = { id: "r_fl", name: "Field Lead", canAccessDashboard: true, canReadFieldOperations: true, canManageFieldOperations: true };

function harness(role: Record<string, unknown>, accessLevel: string) {
  const calls: Array<{ api: "scoped" | "sudo"; listKey: string; where: unknown }> = [];
  const api = (kind: "scoped" | "sudo") => new Proxy({}, {
    get: (_target, listKey: string) => ({
      findOne: async () => ({ id: "p_1", company: { id: "co_1" } }),
      findMany: async ({ where }: { where: unknown }) => {
        calls.push({ api: kind, listKey, where });
        if (listKey === "BudgetCode") return kind === "sudo" ? [{ id: "b_1", code: "GEN", description: "General project costs" }] : [];
        if (listKey !== "CompanyMembership") return [];
        // The list's own read rule shows a member only their own membership.
        return kind === "sudo"
          ? [{ id: "m_1", status: "active", title: "", user: { id: "u_1", name: "Marcus", email: "m@example.com" } }, { id: "m_2", status: "active", title: "", user: { id: "u_2", name: "Luis", email: "l@example.com" } }]
          : [{ id: "m_1", status: "active", title: "", user: { id: "u_1", name: "Marcus", email: "m@example.com" } }];
      },
      count: async () => 0,
    }),
  });
  const context = {
    session: {
      itemId: "u_1", authType: "session",
      data: {
        role: null,
        companyMemberships: [{ status: "active", canAccessAllProjects: false, company: { id: "co_1" }, role }],
        projectMemberships: [{ status: "active", accessLevel, portalType: "internal", project: { id: "p_1", company: { id: "co_1" } }, role }],
      },
    },
    query: api("scoped"),
    sudo: () => ({ query: api("sudo") }),
  };
  return { context, calls };
}

test("a project manager can pick company staff to add to their project", async () => {
  const { context, calls } = harness(managerRole, "manager");
  const options = await constructionProjectOptions(null, { projectId: "p_1" }, context as never);
  assert.deepEqual(options.filter(option => option.kind === "companyMember").map(option => option.label).sort(), ["Luis", "Marcus"]);
  const lookup = calls.find(call => call.listKey === "CompanyMembership");
  assert.equal(lookup?.api, "sudo");
  const where = JSON.stringify(lookup?.where);
  assert.match(where, /"company":\{"id":\{"equals":"co_1"\}\}/, "only this company");
  assert.match(where, /"canAccessDashboard":\{"equals":true\}/, "only staff, never portal participants");
  assert.match(where, /"status":\{"equals":"active"\}/);
});

test("the staff lookup widens for nobody else", async () => {
  for (const [role, level] of [[managerRole, "viewer"], [fieldRole, "contributor"]] as const) {
    const { context, calls } = harness(role, level);
    await constructionProjectOptions(null, { projectId: "p_1" }, context as never);
    assert.equal(calls.some(call => call.listKey === "CompanyMembership" && call.api === "sudo"), false);
  }
});

test("field staff can code labor to this project's budget codes without reading financials", async () => {
  const { context, calls } = harness(fieldRole, "contributor");
  const options = await constructionProjectOptions(null, { projectId: "p_1" }, context as never);
  assert.deepEqual(options.filter(option => option.kind === "budgetCode").map(option => option.label), ["GEN · General project costs"]);
  const lookup = calls.find(call => call.listKey === "BudgetCode");
  assert.equal(lookup?.api, "sudo");
  assert.deepEqual(lookup?.where, { project: { id: { equals: "p_1" } } }, "this project's codes only");
  for (const listKey of ["DirectCost", "BudgetChange", "PrimeContract", "Payment"]) assert.equal(calls.some(call => call.listKey === listKey), false, `${listKey} stays hidden`);
});

test("a read-only field viewer gets no budget codes", async () => {
  const { context, calls } = harness(fieldRole, "viewer");
  const options = await constructionProjectOptions(null, { projectId: "p_1" }, context as never);
  assert.equal(options.some(option => option.kind === "budgetCode"), false);
  assert.equal(calls.some(call => call.listKey === "BudgetCode"), false);
});

test("staffing with the member's own company role is allowed; any other role or an edit is not", async () => {
  const { isMembersOwnCompanyRole } = await import("../../features/keystone/models/core");
  const context = (rows: unknown[]) => ({ sudo: () => ({ query: { CompanyMembership: { findMany: async () => rows } } }) }) as never;
  const own = [{ id: "m_2", role: { id: "r_fl" } }];
  assert.equal(await isMembersOwnCompanyRole(context(own), "u_2", "co_1", "r_fl"), true);
  assert.equal(await isMembersOwnCompanyRole(context(own), "u_2", "co_1", "r_admin"), false, "cannot hand out a stronger role");
  assert.equal(await isMembersOwnCompanyRole(context(own), "u_2", "co_1", "r_fl", { id: "pm_1" }), false, "editing an existing membership still needs role administration");
  assert.equal(await isMembersOwnCompanyRole(context([]), "u_9", "co_1", "r_fl"), false, "not a member of this company");
  assert.equal(await isMembersOwnCompanyRole(context([...own, ...own]), "u_2", "co_1", "r_fl"), false, "ambiguous membership");
  assert.equal(await isMembersOwnCompanyRole(context(own), null, "co_1", "r_fl"), false);
});

test("staff on a project can read its team; the rule requires an internal project membership", async () => {
  const { rules } = await import("../../features/keystone/access");
  const actor = { itemId: "u_1", authType: "session", data: { role: null, companyMemberships: [], projectMemberships: [] } };
  const filter = rules.canReadProjectMemberships({ session: actor } as never) as { OR: Array<Record<string, unknown>> };
  const text = JSON.stringify(filter);
  assert.equal(filter.OR.length, 3);
  const team = JSON.stringify(filter.OR[1]);
  assert.match(team, /"portalType":\{"equals":"internal"\}/, "clients, designers and subcontractors do not get the team list");
  assert.match(team, /canReadProjects/);
  assert.match(text, /"user":\{"id":\{"equals":"u_1"\}\}/, "everyone still sees their own membership");
  assert.equal(rules.canReadProjectMemberships({ session: undefined } as never), false);
});
