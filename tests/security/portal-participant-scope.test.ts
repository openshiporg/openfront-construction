import test from "node:test";
import assert from "node:assert/strict";
import { hasCompanyPermission, hasProjectPermission, permissionedCompanyRecordPermissionFilter, type Session } from "../../features/keystone/access";

/** A portal participant invited to ONE project: the external role on both the
 * project grant and the company membership that anchors the invitation. */
const external = { id: "r_ext", name: "External Collaborator", canAccessDashboard: false, canReadPreconstruction: true, canManagePreconstruction: true, canReadBilling: true, canManageBilling: true, canReadFieldOperations: true };
const manager = { id: "r_pm", name: "Project Manager", canAccessDashboard: true, canReadPreconstruction: true, canManagePreconstruction: true, canReadBilling: true, canManageBilling: true };
const session = (role: Record<string, unknown>, portalType: string) => ({
  itemId: "u_1", authType: "session",
  data: {
    role: null,
    companyMemberships: [{ status: "active", canAccessAllProjects: false, company: { id: "co_1" }, role }],
    projectMemberships: [{ status: "active", accessLevel: "contributor", portalType, project: { id: "p_1", company: { id: "co_1" } }, role }],
  },
}) as unknown as Session;

test("a portal participant keeps project authority but has no company-wide authority", () => {
  const actor = session(external, "owner");
  assert.equal(hasProjectPermission(actor, "co_1", "p_1", "canManageBilling", true), true, "pays and approves on their own project");
  assert.equal(hasProjectPermission(actor, "co_1", "p_other", "canReadBilling"), false);
  for (const permission of ["canManagePreconstruction", "canReadPreconstruction", "canManageBilling", "canReadFieldOperations"] as const) {
    assert.equal(hasCompanyPermission(actor, "co_1", permission), false, `${permission} is not company-wide for a portal participant`);
  }
});

test("staff roles keep company-wide authority", () => {
  const actor = session(manager, "internal");
  assert.equal(hasCompanyPermission(actor, "co_1", "canManagePreconstruction"), true);
  assert.equal(hasCompanyPermission(actor, "co_1", "canManageBilling"), true);
  assert.equal(hasCompanyPermission(actor, "co_2", "canManageBilling"), false);
});

test("company record filters require a staff role on the company membership", () => {
  const filter = permissionedCompanyRecordPermissionFilter(session(external, "owner"), ["canReadPreconstruction", "canManagePreconstruction"]);
  assert.ok(filter && typeof filter === "object");
  const role = (filter as any).AND[1].company.memberships.some.role;
  assert.deepEqual(role.canAccessDashboard, { equals: true }, "leads, pursuits, catalogs and the payment provider stay staff-only");
  assert.equal(role.OR.length, 2);
});
