import { keystoneClient } from "@/features/dashboard/lib/keystoneClient";

/** One thing waiting on someone, from any project or pursuit this viewer can read. */
export type AttentionItem = {
  key: string;
  kind: string;
  reference: string;
  title: string;
  context: string;
  status: string;
  dueAt: string | null;
  timezone: string | null;
  amountMinor: string | null;
  currencyCode: string;
  href: string;
};

export type HomeCounts = { toQuote: number; withCustomer: number; activePursuits: number; pendingApprovals: number; claimsAwaitingPayment: number; newInquiries: number };

type ProjectRef = { id: string; name: string; timezone: string | null } | null;
type Row = { id: string; number?: string; subject?: string; title?: string; status: string; dueAt: string | null; project: ProjectRef };

const live = `project: { isTestRecord: { equals: false } }`;
const projectRef = `project { id name timezone }`;
const recordHref = (projectId: string, type: string, id: string) => `/dashboard/platform/projects/${encodeURIComponent(projectId)}/records/${type}/${encodeURIComponent(id)}`;

/**
 * The home page's work list. Each list is read through the viewer's own session, so a role
 * that cannot read a list simply contributes nothing; a failed read leaves the page standing.
 */
export async function getHomeWork(): Promise<{ items: AttentionItem[]; counts: HomeCounts }> {
  const response = await keystoneClient<{
    rFIS: Row[] | null; submittals: Row[] | null;
    progressClaims: Array<{ id: string; claimNumber: string; status: string; dueAt: string | null; currentPaymentDueMinor: string | null; currencyCode: string; project: ProjectRef }> | null;
    approvalRequests: Array<{ id: string; requestNumber: string; targetType: string; status: string; requestedAt: string | null; amountMinor: string | null; currencyCode: string | null; project: ProjectRef }> | null;
    constructionOpportunities: Array<{ id: string; number: string; name: string; organization: string | null; stage: string; nextActionAt: string | null; estimatedValueMinor: string | null; currencyCode: string }> | null;
    toQuote: number | null; withCustomer: number | null; activePursuits: number | null; pendingApprovals: number | null; claimsAwaitingPayment: number | null; newInquiries: number | null;
  }>(`
    query ConstructionHomeWork {
      rFIS(where: { status: { notIn: [closed, voided] }, ${live} }, orderBy: [{ dueAt: asc }], take: 8) { id number subject status dueAt ${projectRef} }
      submittals(where: { status: { notIn: [closed, voided, approved, rejected] }, ${live} }, orderBy: [{ dueAt: asc }], take: 8) { id number title status dueAt ${projectRef} }
      progressClaims(where: { status: { in: [submitted, under_review, approved, partially_paid] }, ${live} }, orderBy: [{ dueAt: asc }], take: 8) { id claimNumber status dueAt currentPaymentDueMinor currencyCode ${projectRef} }
      approvalRequests(where: { status: { equals: pending }, ${live} }, orderBy: [{ requestedAt: asc }], take: 8) { id requestNumber targetType status requestedAt amountMinor currencyCode ${projectRef} }
      constructionOpportunities(where: { stage: { in: [qualifying, go_no_go, estimating, submitted, negotiating] }, isTestRecord: { equals: false }, nextActionAt: { not: null } }, orderBy: [{ nextActionAt: asc }], take: 8) { id number name organization stage nextActionAt estimatedValueMinor currencyCode }
      toQuote: constructionCustomerRequestCount(operator: true, statuses: ["requested"])
      withCustomer: constructionCustomerRequestCount(operator: true, statuses: ["quoted", "payment_pending"])
      activePursuits: constructionOpportunitiesCount(where: { stage: { in: [qualifying, go_no_go, estimating, submitted, negotiating] }, isTestRecord: { equals: false } })
      pendingApprovals: approvalRequestsCount(where: { status: { equals: pending }, ${live} })
      claimsAwaitingPayment: progressClaimsCount(where: { status: { in: [approved, partially_paid] }, ${live} })
      newInquiries: intakeSubmissionsCount(where: { isTestRecord: { equals: false } })
    }
  `);
  const empty: HomeCounts = { toQuote: 0, withCustomer: 0, activePursuits: 0, pendingApprovals: 0, claimsAwaitingPayment: 0, newInquiries: 0 };
  if (!response.success) return { items: [], counts: empty };
  const data = response.data;
  const items: AttentionItem[] = [];
  for (const row of data.rFIS ?? []) if (row.project) items.push({ key: `rfi-${row.id}`, kind: "RFI", reference: row.number ?? "", title: row.subject ?? "", context: row.project.name, status: row.status, dueAt: row.dueAt, timezone: row.project.timezone, amountMinor: null, currencyCode: "USD", href: recordHref(row.project.id, "rfi", row.id) });
  for (const row of data.submittals ?? []) if (row.project) items.push({ key: `sub-${row.id}`, kind: "Submittal", reference: row.number ?? "", title: row.title ?? "", context: row.project.name, status: row.status, dueAt: row.dueAt, timezone: row.project.timezone, amountMinor: null, currencyCode: "USD", href: recordHref(row.project.id, "submittal", row.id) });
  for (const row of data.progressClaims ?? []) if (row.project) items.push({ key: `claim-${row.id}`, kind: "Progress claim", reference: row.claimNumber, title: row.status === "approved" || row.status === "partially_paid" ? "Awaiting payment" : "In review", context: row.project.name, status: row.status, dueAt: row.dueAt, timezone: row.project.timezone, amountMinor: row.currentPaymentDueMinor, currencyCode: row.currencyCode, href: recordHref(row.project.id, "progress-claim", row.id) });
  for (const row of data.approvalRequests ?? []) if (row.project) items.push({ key: `approval-${row.id}`, kind: "Approval", reference: row.requestNumber, title: row.targetType.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/^./, letter => letter.toUpperCase()), context: row.project.name, status: row.status, dueAt: null, timezone: row.project.timezone, amountMinor: row.amountMinor, currencyCode: row.currencyCode ?? "USD", href: `/dashboard/platform/projects/${encodeURIComponent(row.project.id)}/contracts` });
  for (const row of data.constructionOpportunities ?? []) items.push({ key: `pursuit-${row.id}`, kind: "Pursuit", reference: row.number, title: row.name, context: row.organization ?? "", status: row.stage, dueAt: row.nextActionAt, timezone: null, amountMinor: row.estimatedValueMinor, currencyCode: row.currencyCode, href: `/dashboard/platform/pipeline/${encodeURIComponent(row.id)}` });
  // Dated work first, soonest (most overdue) at the top; undated work after it.
  items.sort((a, b) => (a.dueAt ? new Date(a.dueAt).getTime() : Infinity) - (b.dueAt ? new Date(b.dueAt).getTime() : Infinity));
  const count = (value: number | null) => Number(value ?? 0);
  return {
    items,
    counts: { toQuote: count(data.toQuote), withCustomer: count(data.withCustomer), activePursuits: count(data.activePursuits), pendingApprovals: count(data.pendingApprovals), claimsAwaitingPayment: count(data.claimsAwaitingPayment), newInquiries: count(data.newInquiries) },
  };
}
