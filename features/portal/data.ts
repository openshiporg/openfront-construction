import { keystoneClient } from "@/features/dashboard/lib/keystoneClient";

export type PortalInboxItem = {
  id: string;
  targetId: string;
  secondaryId: string | null;
  kind: string;
  reference: string;
  title: string;
  status: string;
  dueAt: string | null;
  action: string;
  downloadTargetId?: string | null;
  context?: string[] | null;
};

export async function getPortalInbox(projectId: string) {
  const response = await keystoneClient<{ constructionPortalInbox: PortalInboxItem[] }>(`
    query ConstructionPortalInbox($projectId: ID!) {
      constructionPortalInbox(projectId: $projectId) { id targetId secondaryId kind reference title status dueAt action downloadTargetId context }
    }
  `, { projectId });
  if (!response.success) throw new Error(response.error);
  return response.data.constructionPortalInbox;
}

export async function getPortalApprovalSnapshot(projectId: string, requestId: string) {
  const response = await keystoneClient<{ constructionPortalApprovalSnapshot: string[] }>(`
    query ConstructionPortalApprovalSnapshot($projectId: ID!, $requestId: ID!) {
      constructionPortalApprovalSnapshot(projectId: $projectId, requestId: $requestId)
    }
  `, { projectId, requestId });
  if (!response.success) return { success: false as const, error: response.error };
  return { success: true as const, context: response.data.constructionPortalApprovalSnapshot };
}

export type OwnerProjectSummary = {
  currencyCode: string;
  contracts: Array<{ id: string; number: string; title: string; status: string; originalMinor: string; approvedChangesMinor: string; revisedMinor: string; billedMinor: string; paidMinor: string }>;
  changeOrders: Array<{ id: string; number: string; title: string; status: string; totalMinor: string }>;
  claims: Array<{ id: string; claimNumber: string; status: string; dueMinor: string; dueAt: string | null }>;
  payments: Array<{ id: string; paymentNumber: string; status: string; amountMinor: string; paidAt: string | null }>;
  tasks: Array<{ id: string; name: string; status: string; percentComplete: number; plannedStart: string | null; plannedFinish: string | null }>;
};

/** The client's own contract, changes, bills, payments and schedule. Null for anyone who is not the project's client. */
export async function getOwnerSummary(projectId: string): Promise<OwnerProjectSummary | null> {
  const response = await keystoneClient<{ constructionOwnerSummary: OwnerProjectSummary | null }>(`
    query ConstructionOwnerSummary($projectId: ID!) {
      constructionOwnerSummary(projectId: $projectId) {
        currencyCode
        contracts { id number title status originalMinor approvedChangesMinor revisedMinor billedMinor paidMinor }
        changeOrders { id number title status totalMinor }
        claims { id claimNumber status dueMinor dueAt }
        payments { id paymentNumber status amountMinor paidAt }
        tasks { id name status percentComplete plannedStart plannedFinish }
      }
    }
  `, { projectId });
  return response.success ? response.data.constructionOwnerSummary : null;
}
