import { createHash } from "node:crypto";
import type { KeystoneContext } from "@keystone-6/core/types";
import { hasCompanyPermission, hasProjectPermission, type Session } from "../access";
import { createPayment, getPaymentStatus, handleWebhook } from "../utils/paymentProviderAdapter";
import { isPaymentProviderConfigured } from "../utils/paymentProviderConfig";
import {
  applySettlement, assertProviderResult, assertRequestOwner, claimIdFromPaymentKey, claimPaymentKey,
  processWebhookOnce, requestPaymentKey, type ProviderPaymentResult,
} from "../domain/payment-settlement";
import { allocateProviderSettlement } from "./workflows";
import { bookPaidRequest } from "./request-booking";
import { sendDepositConfirmationOnce } from "../lib/deposit-email";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const PROVIDER_QUERY = "id code isInstalled company { id } credentials createPaymentFunction capturePaymentFunction refundPaymentFunction getPaymentStatusFunction generatePaymentLinkFunction handleWebhookFunction";
const WEBHOOK_SETTLE = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded"]);
const WEBHOOK_FAIL = new Set(["checkout.session.async_payment_failed", "checkout.session.expired"]);
const CLAIM_NO_LONGER_FITS = /^(Claim is not eligible for allocation|Allocation exceeds )/;

function humanSession(context: KeystoneContext) {
  const session = context.session as Session | undefined;
  if (!session?.itemId || session.authType !== "session") throw new Error("Sign in to pay");
  return session;
}

/** The company's installed Stripe provider. Never chosen by the client. */
export async function companyStripeProvider(context: KeystoneContext, companyId: string) {
  const providers = await context.sudo().query.PaymentProvider.findMany({
    where: { company: { id: { equals: companyId } }, isInstalled: { equals: true }, code: { startsWith: "pp_stripe" } },
    orderBy: [{ createdAt: "asc" }], take: 1, query: PROVIDER_QUERY,
  });
  const provider = providers[0];
  if (!provider || provider.company?.id !== companyId || !isPaymentProviderConfigured(provider.code)) throw new Error("Online payment is not set up for this contractor");
  return provider;
}

async function startProviderCheckout(context: KeystoneContext, args: {
  payment: { id: string }; provider: any; amount: number; currency: string; key: string; projectId: string; description: string;
  requestId?: string; claimId?: string; returnPath?: string;
}) {
  const session = await createPayment(args.provider, {
    order: { paymentId: args.payment.id, requestId: args.requestId, projectId: args.projectId, progressClaimId: args.claimId, description: args.description, returnPath: args.returnPath },
    amount: args.amount, currency: args.currency, idempotencyKey: args.key,
  });
  await context.sudo().prisma.payment.update({ where: { id: args.payment.id }, data: { reference: session.id, providerPaymentId: session.id, paymentProviderId: args.provider.id } });
  return { url: String(session.url), paymentId: args.payment.id };
}

/** A pending attempt that already opened a provider session: ask the provider before starting another,
 * so a bank payment that is still clearing is never paid twice or orphaned. Returns the open session to
 * reuse, "expired" when the attempt was retired as failed, or null when there is no session yet. */
async function existingCheckout(context: KeystoneContext, provider: any, payment: { id: string; status: string; reference: string } | null, verifyOpen?: (raw: any) => Promise<void>) {
  if (!payment || payment.status !== "pending" || !payment.reference || payment.reference === "awaiting-provider") return null;
  const raw: any = await getPaymentStatus(provider, payment.reference);
  if (raw.status === "succeeded") {
    await settlePayment(context, payment.id);
    throw new Error("Payment already received");
  }
  if (raw.status === "complete") throw new Error("Your payment is processing. Bank payments can take a few days to clear.");
  if (raw.status === "open" && raw.data?.url) {
    if (verifyOpen) await verifyOpen(raw);
    return { url: String(raw.data.url), paymentId: payment.id };
  }
  if (raw.status === "expired") {
    await context.sudo().prisma.payment.updateMany({ where: { id: payment.id, status: "pending" }, data: { status: "failed" } });
    return "expired" as const;
  }
  return null;
}

/** Customer pays the deposit on their own accepted quote. */
export async function createCustomerPayment(_root: unknown, { requestId }: { requestId: string }, context: KeystoneContext) {
  const session = humanSession(context); const actorId = session.itemId;
  const readRequest = () => context.sudo().query.ServiceRequest.findOne({ where: { id: requestId }, query: "id status version currencyCode quoteMinor acceptedSnapshot customer { id } company { id }" });
  const request = await readRequest();
  assertRequestOwner(request ? { customerId: request.customer?.id, status: request.status } : null, actorId);
  const companyId = request!.company?.id; if (!companyId) throw new Error("Request company unavailable");
  const company = await context.sudo().query.Company.findOne({ where: { id: companyId }, query: "id projects { id }" });
  const projectId = company?.projects?.[0]?.id; if (!projectId) throw new Error("A construction project is required before online receipt processing");
  const provider = await companyStripeProvider(context, companyId);
  const snapshot: any = request!.acceptedSnapshot || {};
  // The accepted deposit is what is collected online; quotes accepted before deposits existed collect the whole quote.
  const total = Number(snapshot.totalMinor || request!.quoteMinor);
  const deposit = Number(snapshot.depositMinor || 0);
  const amount = Number.isSafeInteger(deposit) && deposit > 0 && deposit <= total ? deposit : total;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Payment amount is invalid");
  const key = requestPaymentKey(requestId, actorId);
  const prisma = context.sudo().prisma;
  let payment = await prisma.payment.findUnique({ where: { idempotencyKey: key } });
  if (payment?.status === "settled") throw new Error("Deposit already received");
  if (payment?.status === "reversed") throw new Error("This deposit was refunded. Contact the contractor to rebook.");
  const observed = payment;
  const open = await existingCheckout(context, provider, observed, async raw => {
    // An open URL is an observation, not authority to reuse a superseded receipt.
    // Compare supplied evidence only; older sessions need not carry metadata.
    const hold = () => { throw new Error("Deposit status requires review. Do not pay again. Contact the contractor."); };
    const differs = (value: unknown, expected: unknown) => value != null && value !== expected;
    const wrongCurrency = (value: unknown) => value != null && String(value).toUpperCase() !== request!.currencyCode.toUpperCase();
    const snapshotText = (value: unknown) => JSON.stringify(value, (_key, item) =>
      item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]])) : item);
    const session = raw.data;
    const metadata = session.metadata;
    if (!observed || differs(session.id, observed.reference) || differs(session.status, "open") || session.payment_status === "paid" ||
        differs(raw.amount, amount) || differs(session.amount_total, amount) || wrongCurrency(raw.currency) || wrongCurrency(session.currency) ||
        wrongCurrency(snapshot.currencyCode) || differs(metadata?.paymentId, observed.id) || differs(metadata?.requestId, requestId) ||
        (observed.projectId != null && differs(metadata?.projectId, observed.projectId)) || metadata?.progressClaimId) return hold();

    const route = await companyStripeProvider(context, companyId);
    const current = await readRequest();
    const receipt = await prisma.payment.findUnique({ where: { idempotencyKey: key } });
    // The company's first project is a creation default, not the original checkout binding.
    if (route.id !== provider.id || route.code !== provider.code || route.getPaymentStatusFunction !== provider.getPaymentStatusFunction ||
        !current || current.id !== requestId || current.status !== "payment_pending" || current.customer?.id !== actorId ||
        current.company?.id !== companyId || current.version !== request!.version || current.currencyCode !== request!.currencyCode ||
        current.quoteMinor !== request!.quoteMinor || snapshotText(current.acceptedSnapshot) !== snapshotText(request!.acceptedSnapshot) ||
        !receipt || receipt.id !== observed.id || receipt.reference !== observed.reference || receipt.status !== "pending" ||
        receipt.companyId !== observed.companyId || receipt.projectId !== observed.projectId || receipt.amountMinor !== observed.amountMinor ||
        receipt.currencyCode !== observed.currencyCode || receipt.paymentProviderId !== observed.paymentProviderId ||
        receipt.providerPaymentId !== observed.providerPaymentId) return hold();
    for (const row of [observed, receipt]) {
      if (row.idempotencyKey !== key || differs(row.direction, "receipt") || differs(row.companyId, companyId) ||
          differs(row.paymentProviderId, provider.id) || differs(row.providerPaymentId, row.reference) ||
          differs(row.amountMinor, BigInt(amount)) || wrongCurrency(row.currencyCode)) return hold();
    }
  });
  if (open === "expired") {
    const observedId = payment?.id;
    payment = await prisma.payment.findUnique({ where: { idempotencyKey: key } });
    if (!payment || payment.id !== observedId) throw new Error("Deposit status requires review. Do not pay again. Contact the contractor.");
  } else if (open) return open;
  const receipt = { paymentNumber: `RCPT-${requestId.slice(-10)}`, direction: "receipt", status: "pending", amountMinor: BigInt(amount), currencyCode: request!.currencyCode, paymentMethod: "card", idempotencyKey: key, companyId, projectId, paymentProviderId: provider.id, reference: "awaiting-provider" } as const;
  let providerKey = key;
  if (payment && (payment.status === "failed" || payment.status === "voided")) {
    const prior = payment;
    // Retire only the observed generation. Never publish a vacant active key.
    payment = await context.transaction(async tx => {
      const db = tx.sudo().prisma;
      const retired = await db.payment.updateMany({
        where: { id: prior.id, idempotencyKey: key, status: prior.status },
        data: { idempotencyKey: `${key}:retired:${prior.id}` },
      });
      if (retired.count !== 1) throw new Error("Deposit status requires review. Do not pay again. Contact the contractor.");
      return db.payment.create({ data: receipt });
    });
    providerKey = `${key}:after:${prior.id}`;
  } else {
    if (payment !== null) throw new Error("Deposit status requires review. Do not pay again. Contact the contractor.");
    payment = await prisma.payment.create({ data: receipt });
  }
  return startProviderCheckout(context, { payment, provider, amount, currency: request!.currencyCode, key: providerKey, projectId, requestId, description: `${amount < total ? "Deposit for" : "Payment for"} ${snapshot.serviceTitle || "accepted quote"}` });
}

/** Return from Checkout: settle the customer's payment for this request, idempotently. */
export async function reconcileCustomerPayment(_root: unknown, { requestId, sessionId }: { requestId: string; sessionId: string }, context: KeystoneContext) {
  const session = humanSession(context);
  const request = await context.sudo().query.ServiceRequest.findOne({ where: { id: requestId }, query: "id status customer { id }" });
  if (!request || request.customer?.id !== session.itemId) throw new Error("Request not found");
  const payment = await context.sudo().prisma.payment.findUnique({ where: { idempotencyKey: requestPaymentKey(requestId, session.itemId) } });
  if (!payment) throw new Error("Payment not found");
  if (payment.status !== "settled" && payment.reference !== sessionId) throw new Error("Payment session does not match");
  return { status: await settlePayment(context, payment.id) };
}

/** Pull the provider's truth, assert it, settle, and allocate. Safe to repeat. */
export async function settlePayment(context: KeystoneContext, paymentId: string): Promise<string> {
  const prisma = context.sudo().prisma;
  const payment = await prisma.payment.findUnique({ where: { id: paymentId }, include: { paymentProvider: true } });
  if (!payment || !payment.paymentProviderId || !payment.companyId) throw new Error("Payment not found");
  if (payment.status === "failed" || payment.status === "voided" || payment.status === "reversed") return payment.status;
  const provider = await context.sudo().query.PaymentProvider.findOne({ where: { id: payment.paymentProviderId }, query: PROVIDER_QUERY });
  if (!provider || provider.company?.id !== payment.companyId) throw new Error("Payment provider unavailable");
  const raw: any = await getPaymentStatus(provider, payment.reference);
  const result: ProviderPaymentResult = { status: raw.status, amount: Number(raw.amount), currency: String(raw.currency || ""), paymentIntentId: raw.paymentIntentId, metadata: raw.data?.metadata ?? null };
  assertProviderResult({ id: payment.id, amountMinor: payment.amountMinor, currencyCode: payment.currencyCode }, result);
  if (result.status === "expired") {
    await prisma.payment.updateMany({ where: { id: payment.id, status: { in: ["pending", "authorized"] } }, data: { status: "failed" } });
    return "failed";
  }
  if (result.status !== "succeeded") return payment.status === "settled" ? "settled" : "pending";
  const claimId = claimIdFromPaymentKey(payment.idempotencyKey);
  await applySettlement({
    markSettled: async () => {
      const done = await prisma.payment.updateMany({ where: { id: payment.id, status: { in: ["pending", "authorized"] } }, data: { status: "settled", settledAt: new Date(), paidAt: new Date(), paymentMethod: raw.data?.payment_method_types?.includes("us_bank_account") && !raw.data?.payment_method_types?.includes("card") ? "ach" : "card", ...(result.paymentIntentId ? { providerPaymentId: result.paymentIntentId } : {}) } });
      return done.count === 1;
    },
    // The receipt is settled either way. If the claim no longer takes it (paid another way, or closed),
    // it stays an unallocated receipt for staff to apply or reverse, instead of failing every webhook retry.
    allocateOnce: () => allocateProviderSettlement(context as any, { projectId: payment.projectId!, paymentId: payment.id, claimId: claimId!, amountMinor: payment.amountMinor.toString() })
      .catch((error: Error) => {
        if (!CLAIM_NO_LONGER_FITS.test(String(error?.message))) throw error;
        console.warn(`[payments] settled payment ${payment.id} left unallocated: ${error.message}`);
        return false;
      }),
  }, claimId);
  // A paid quote deposit books the job: won opportunity + project + owner portal.
  // Then the customer's receipt, once per request, whichever path got here first.
  if (!claimId) {
    await bookPaidRequest(context, payment.id);
    await sendDepositConfirmationOnce(context, payment.id);
  }
  return "settled";
}

async function loadClaim(context: KeystoneContext, projectId: string, claimId: string) {
  const claim = await context.sudo().prisma.progressClaim.findUnique({ where: { id: claimId } });
  if (!claim || claim.projectId !== projectId || !claim.companyId) throw new Error("Claim not found");
  if (claim.claimType !== "owner" || !["approved", "partially_paid"].includes(claim.status)) throw new Error("Claim is not payable online");
  const settled = await context.sudo().prisma.paymentAllocation.aggregate({ _sum: { amountMinor: true }, where: { progressClaimId: claimId, payment: { status: "settled" } } });
  const remaining: bigint = BigInt(claim.currentPaymentDueMinor ?? 0) - BigInt(settled._sum.amountMinor ?? 0);
  if (remaining <= BigInt(0)) throw new Error("Claim has nothing left to pay");
  return { claim, remaining };
}

async function startClaimPayment(context: KeystoneContext, actorId: string, projectId: string, claimId: string) {
  const { claim, remaining } = await loadClaim(context, projectId, claimId);
  const amount = Number(remaining);
  if (!Number.isSafeInteger(amount)) throw new Error("Payment amount is invalid");
  const provider = await companyStripeProvider(context, claim.companyId!);
  const prisma = context.sudo().prisma;
  const base = claimPaymentKey(claimId, remaining);
  let attempt = 0; let payment = await prisma.payment.findUnique({ where: { idempotencyKey: `${base}:${attempt}` } });
  for (;;) {
    while (payment && ["failed", "voided", "reversed"].includes(payment.status)) payment = await prisma.payment.findUnique({ where: { idempotencyKey: `${base}:${++attempt}` } });
    const open = await existingCheckout(context, provider, payment);
    if (open === "expired") { payment = await prisma.payment.findUnique({ where: { idempotencyKey: `${base}:${attempt}` } }); continue; }
    if (open) return open;
    break;
  }
  const key = `${base}:${attempt}`;
  if (!payment) payment = await prisma.payment.create({ data: { paymentNumber: `RCPT-${claimId.slice(-8)}-${attempt}`, direction: "receipt", status: "pending", amountMinor: remaining, currencyCode: claim.currencyCode, paymentMethod: "ach", idempotencyKey: key, companyId: claim.companyId, projectId, tradePartnerId: claim.tradePartnerId, paymentProviderId: provider.id, recordedById: actorId, reference: "awaiting-provider" } });
  return startProviderCheckout(context, { payment, provider, amount, currency: claim.currencyCode, key, projectId, claimId, description: `Progress claim ${claim.claimNumber}`, returnPath: `/portal/projects/${encodeURIComponent(projectId)}/billing?paymentId=${encodeURIComponent(payment.id)}` });
}

/** Project owner/client pays an approved owner claim from the portal. */
export async function createClaimPayment(_root: unknown, { projectId, claimId }: { projectId: string; claimId: string }, context: KeystoneContext) {
  const session = humanSession(context);
  const membership = await context.sudo().prisma.projectMembership.findFirst({ where: { userId: session.itemId, projectId, status: "active", portalType: "owner", accessLevel: { not: "viewer" } } });
  if (!membership) throw new Error("Only the project owner can pay this claim");
  return startClaimPayment(context, session.itemId, projectId, claimId);
}

/** Staff create a payable link for an approved owner claim. */
export async function createClaimPaymentLink(_root: unknown, { projectId, claimId }: { projectId: string; claimId: string }, context: KeystoneContext) {
  const session = humanSession(context);
  const claim = await context.sudo().prisma.progressClaim.findUnique({ where: { id: claimId }, select: { projectId: true, companyId: true } });
  if (!claim || claim.projectId !== projectId || !claim.companyId || !hasProjectPermission(session, claim.companyId, projectId, "canManageBilling", true)) throw new Error("Not authorized to send payment links for this project");
  return startClaimPayment(context, session.itemId, projectId, claimId);
}

/** "Check status": staff with billing authority or the project's owner portal user. */
export async function checkPaymentStatus(_root: unknown, { projectId, paymentId }: { projectId: string; paymentId: string }, context: KeystoneContext) {
  const session = humanSession(context);
  const payment = await context.sudo().prisma.payment.findUnique({ where: { id: paymentId }, select: { projectId: true, companyId: true } });
  if (!payment || payment.projectId !== projectId || !payment.companyId) throw new Error("Payment not found");
  const staff = hasProjectPermission(session, payment.companyId, projectId, "canManageBilling", false);
  const owner = staff ? null : await context.sudo().prisma.projectMembership.findFirst({ where: { userId: session.itemId, projectId, status: "active", portalType: "owner" } });
  if (!staff && !owner) throw new Error("Payment not found");
  return { status: await settlePayment(context, paymentId) };
}

/** Provider webhook: verified, deduped durably on (provider, event id), correlated by metadata.paymentId. */
export async function handlePaymentProviderWebhook(context: KeystoneContext, providerId: string, rawBody: string, headers: Record<string, string>): Promise<"processed" | "duplicate" | "ignored"> {
  const sudo = context.sudo();
  const provider = await sudo.query.PaymentProvider.findOne({ where: { id: providerId }, query: PROVIDER_QUERY });
  if (!provider?.isInstalled || !provider.company?.id) throw Object.assign(new Error("Provider unavailable"), { status: 404 });
  // Settlement never depends on webhooks (open sessions are reconciled on read), and the Stripe account is shared
  // with other sites: an event this server cannot verify is acknowledged with 200 and never acted on.
  const verified: any = await handleWebhook(provider, { event: undefined, rawBody, headers }).catch((error: unknown) => {
    console.warn("[payment-webhook] unverified event ignored:", (error as Error)?.message);
    return null;
  });
  if (!verified?.isValid) return "ignored";
  const eventId = String(verified.event?.id || ""); const type = String(verified.type || "");
  if (!eventId) throw Object.assign(new Error("Event id missing"), { status: 400 });
  const settle = WEBHOOK_SETTLE.has(type); const fail = WEBHOOK_FAIL.has(type);
  if (!settle && !fail) return "ignored";
  const resource = verified.resource || {};
  const paymentId = String(resource.metadata?.paymentId || "");
  const payment = paymentId ? await sudo.prisma.payment.findUnique({ where: { id: paymentId }, select: { id: true, companyId: true, paymentProviderId: true, reference: true } }) : null;
  // The Stripe test account is shared by several sites: an event for a payment that is not ours is acknowledged and ignored.
  if (!payment || payment.companyId !== provider.company.id || payment.paymentProviderId !== provider.id || (resource.id && payment.reference !== resource.id && payment.reference !== "awaiting-provider")) return "ignored";
  const fingerprint = digest(`payment-webhook\u001f${provider.id}\u001f${eventId}`);
  const idem = sudo.prisma.idempotencyKey;
  const outcome = await processWebhookOnce({
    claim: async () => {
      try {
        await idem.create({ data: { fingerprint, key: eventId, operation: "paymentWebhook", requestHash: digest(rawBody), status: "started", resourceType: "Payment", resourceId: payment.id, expiresAt: new Date(Date.now() + 30 * 86400000), companyId: provider.company.id } });
        return "new";
      } catch (error: any) {
        if (error?.code !== "P2002") throw error;
        const existing = await idem.findUnique({ where: { fingerprint } });
        if (existing?.status === "completed") return "done";
        const reclaimed = await idem.updateMany({ where: { fingerprint, OR: [{ status: "failed" }, { status: "started", updatedAt: { lt: new Date(Date.now() - 5 * 60000) } }] }, data: { status: "started", updatedAt: new Date() } });
        if (reclaimed.count === 1) return "retry";
        throw Object.assign(new Error("Event is being processed"), { status: 409 });
      }
    },
    handle: async () => {
      if (settle) await settlePayment(context, payment.id);
      else await sudo.prisma.payment.updateMany({ where: { id: payment.id, status: { in: ["pending", "authorized"] } }, data: { status: "failed" } });
    },
    complete: async () => { await idem.update({ where: { fingerprint }, data: { status: "completed" } }); },
    fail: async () => { await idem.update({ where: { fingerprint }, data: { status: "failed" } }).catch(() => undefined); },
  });
  return outcome;
}

export type PayableClaim = { id: string; claimNumber: string; status: string; currencyCode: string; retainageMinor: string; netMinor: string; remainingMinor: string; paymentId: string | null; paymentStatus: string | null };

/** Owner claims the caller may pay (owner portal member), or all payable claims for billing staff. */
export async function constructionPayableClaims(_root: unknown, { projectId }: { projectId: string }, context: KeystoneContext): Promise<PayableClaim[]> {
  const session = humanSession(context);
  const prisma = context.sudo().prisma;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { companyId: true } });
  if (!project?.companyId) return [];
  const staff = hasProjectPermission(session, project.companyId, projectId, "canManageBilling", false);
  const owner = staff ? null : await prisma.projectMembership.findFirst({ where: { userId: session.itemId, projectId, status: "active", portalType: "owner" } });
  if (!staff && !owner) return [];
  const claims = await prisma.progressClaim.findMany({ where: { projectId, claimType: "owner", status: { in: ["approved", "partially_paid"] } }, orderBy: { createdAt: "asc" }, take: 50 });
  const out: PayableClaim[] = [];
  for (const claim of claims) {
    const settled = await prisma.paymentAllocation.aggregate({ _sum: { amountMinor: true }, where: { progressClaimId: claim.id, payment: { status: "settled" } } });
    const remaining = BigInt(claim.currentPaymentDueMinor ?? 0) - BigInt(settled._sum.amountMinor ?? 0);
    if (remaining <= BigInt(0)) continue;
    const pending = await prisma.payment.findFirst({ where: { idempotencyKey: { startsWith: `construction-claim:${claim.id}:` }, status: "pending" }, orderBy: { createdAt: "desc" }, select: { id: true, status: true } });
    out.push({ id: claim.id, claimNumber: claim.claimNumber, status: claim.status, currencyCode: claim.currencyCode, retainageMinor: String(claim.retainageMinor ?? 0), netMinor: String(claim.currentPaymentDueMinor ?? 0), remainingMinor: remaining.toString(), paymentId: pending?.id ?? null, paymentStatus: pending?.status ?? null });
  }
  return out;
}

export type OwnerProjectSummary = {
  currencyCode: string;
  contracts: Array<{ id: string; number: string; title: string; status: string; originalMinor: string; approvedChangesMinor: string; revisedMinor: string; billedMinor: string; paidMinor: string }>;
  changeOrders: Array<{ id: string; number: string; title: string; status: string; totalMinor: string }>;
  claims: Array<{ id: string; claimNumber: string; status: string; dueMinor: string; dueAt: string | null }>;
  payments: Array<{ id: string; paymentNumber: string; status: string; amountMinor: string; paidAt: string | null }>;
  tasks: Array<{ id: string; name: string; status: string; percentComplete: number; plannedStart: string | null; plannedFinish: string | null }>;
};

type SummaryRow = Record<string, unknown> & { id: string; number: string; title: string; name: string; status: string; claimNumber: string; paymentNumber: string; percentComplete: number | null; dueAt: Date | null; paidAt: Date | null; settledAt: Date | null; plannedStart: Date | null; plannedFinish: Date | null };
const minor = (value: unknown) => String(value ?? 0);
const iso = (value: Date | null | undefined) => value ? value.toISOString() : null;

/** What the client of a project sees about their own job: contract value and agreed changes,
 * what has been billed and paid, and published schedule progress. Only an active owner-portal
 * member of this project (or billing staff previewing it) gets anything; never cost or margin. */
export async function constructionOwnerSummary(_root: unknown, { projectId }: { projectId: string }, context: KeystoneContext): Promise<OwnerProjectSummary | null> {
  const session = humanSession(context);
  const prisma = context.sudo().prisma;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { companyId: true, currencyCode: true } });
  if (!project?.companyId) return null;
  const staff = hasProjectPermission(session, project.companyId, projectId, "canManageBilling", false);
  const owner = staff ? null : await prisma.projectMembership.findFirst({ where: { userId: session.itemId, projectId, status: "active", portalType: "owner" } });
  if (!staff && !owner) return null;
  const [contracts, changeOrders, claims, payments, tasks] = await Promise.all([
    prisma.primeContract.findMany({ where: { projectId, status: { in: ["approved", "executed", "closed"] } }, orderBy: { createdAt: "asc" }, take: 20 }),
    prisma.changeOrder.findMany({ where: { projectId, direction: "owner", status: { in: ["pending_approval", "approved", "executed", "posted"] } }, orderBy: { createdAt: "asc" }, take: 50 }),
    prisma.progressClaim.findMany({ where: { projectId, claimType: "owner", status: { in: ["submitted", "under_review", "approved", "partially_paid", "paid", "closed"] } }, orderBy: { createdAt: "asc" }, take: 50 }),
    prisma.payment.findMany({ where: { projectId, direction: "receipt", status: { in: ["settled", "reversed"] } }, orderBy: { createdAt: "asc" }, take: 50 }),
    prisma.scheduleTask.findMany({ where: { projectId, schedule: { status: "published" } }, orderBy: [{ plannedStart: "asc" }, { createdAt: "asc" }], take: 50 }),
  ]);
  return {
    currencyCode: project.currencyCode || "USD",
    contracts: contracts.map((row: SummaryRow) => ({ id: row.id, number: row.number, title: row.title, status: row.status, originalMinor: minor(row.originalContractMinor), approvedChangesMinor: minor(row.approvedChangesMinor), revisedMinor: minor(row.revisedContractMinor), billedMinor: minor(row.billedToDateMinor), paidMinor: minor(row.paidToDateMinor) })),
    changeOrders: changeOrders.map((row: SummaryRow) => ({ id: row.id, number: row.number, title: row.title, status: row.status, totalMinor: minor(row.totalMinor) })),
    claims: claims.map((row: SummaryRow) => ({ id: row.id, claimNumber: row.claimNumber, status: row.status, dueMinor: minor(row.currentPaymentDueMinor), dueAt: iso(row.dueAt) })),
    payments: payments.map((row: SummaryRow) => ({ id: row.id, paymentNumber: row.paymentNumber, status: row.status, amountMinor: minor(row.amountMinor), paidAt: iso(row.settledAt ?? row.paidAt) })),
    tasks: tasks.map((row: SummaryRow) => ({ id: row.id, name: row.name, status: row.status, percentComplete: row.percentComplete ?? 0, plannedStart: iso(row.plannedStart), plannedFinish: iso(row.plannedFinish) })),
  };
}

const STRIPE_FUNCTIONS = { createPaymentFunction: "stripe", capturePaymentFunction: "stripe", refundPaymentFunction: "stripe", getPaymentStatusFunction: "stripe", generatePaymentLinkFunction: "stripe", handleWebhookFunction: "stripe" };

function companyBillingAdmin(context: KeystoneContext, companyId: string) {
  const session = humanSession(context);
  if (!hasCompanyPermission(session, companyId, "canManageBilling")) throw new Error("Not authorized to manage payment providers");
  return session;
}

/** Install the company's Stripe provider record (credentials stay in server env). */
export async function installStripePaymentProvider(_root: unknown, { companyId }: { companyId: string }, context: KeystoneContext) {
  companyBillingAdmin(context, companyId);
  const sudo = context.sudo();
  const existing = await sudo.prisma.paymentProvider.findFirst({ where: { companyId, code: { startsWith: "pp_stripe" } } });
  if (existing) return { id: existing.id, isInstalled: existing.isInstalled, configured: isPaymentProviderConfigured(existing.code) };
  const code = `pp_stripe_${companyId.slice(-12).replace(/[^a-zA-Z0-9]/g, "")}`;
  const created = await sudo.prisma.paymentProvider.create({ data: { name: "Stripe (card and US bank account)", code, isInstalled: true, companyId, ...STRIPE_FUNCTIONS } });
  return { id: created.id, isInstalled: true, configured: isPaymentProviderConfigured(code) };
}

export async function setPaymentProviderInstalled(_root: unknown, { providerId, isInstalled }: { providerId: string; isInstalled: boolean }, context: KeystoneContext) {
  const sudo = context.sudo();
  const provider = await sudo.prisma.paymentProvider.findUnique({ where: { id: providerId } });
  if (!provider?.companyId) throw new Error("Provider not found");
  companyBillingAdmin(context, provider.companyId);
  const updated = await sudo.prisma.paymentProvider.update({ where: { id: providerId }, data: { isInstalled } });
  return { id: updated.id, isInstalled: updated.isInstalled, configured: isPaymentProviderConfigured(updated.code) };
}

/** Settle request deposits Stripe has already taken, without waiting for the customer to come back.
 *  Called when anyone reads those requests (customer account, request page, staff queue), so a paid
 *  deposit shows as paid even if the customer closed the tab on Stripe. Same idempotent path as the
 *  return page; never throws into the read. */
export async function reconcileOpenRequestPayments(context: KeystoneContext, requests: Array<{ id: string; customerId: string | null }>): Promise<void> {
  const keys = requests.filter(request => request.customerId).map(request => requestPaymentKey(request.id, String(request.customerId)));
  if (!keys.length) return;
  const open = await context.sudo().prisma.payment.findMany({
    where: { idempotencyKey: { in: keys }, status: { in: ["pending", "authorized"] }, reference: { startsWith: "cs_" } },
    select: { id: true }, take: 10,
  });
  await Promise.all(open.map((payment: { id: string }) => settlePayment(context, payment.id).catch((error: Error) => {
    console.warn(`[payments] open deposit ${payment.id} not reconciled: ${error.message}`);
  })));
}

let lastSweepAt = 0;
/** Any public or customer page view settles deposits and claim payments Stripe already took (closed-tab payments), at most once a
 *  minute per server and never blocking the page. Checkout sessions live 24 hours, so only those are asked about. */
export function sweepOpenRequestPayments(context: KeystoneContext): void {
  const now = Date.now();
  if (now - lastSweepAt < 60_000) return;
  lastSweepAt = now;
  void (async () => {
    const open = await context.sudo().prisma.payment.findMany({
      where: { status: { in: ["pending", "authorized"] }, reference: { startsWith: "cs_" }, OR: [{ idempotencyKey: { startsWith: "construction-request:" } }, { idempotencyKey: { startsWith: "construction-claim:" } }], createdAt: { gte: new Date(now - 25 * 3600_000) } },
      select: { id: true }, orderBy: { createdAt: "desc" }, take: 20,
    });
    for (const payment of open) {
      await settlePayment(context, payment.id).catch((error: Error) => console.warn(`[payments] sweep ${payment.id}: ${error.message}`));
    }
  })().catch((error: Error) => console.warn(`[payments] sweep failed: ${error.message}`));
}
