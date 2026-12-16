import { notFound, redirect } from "next/navigation";
import { depositDueMinor, depositPercentOf } from "@/features/lib/deposit";
import { ArrowLeft } from "lucide-react";
import { keystoneClient } from "@/features/dashboard/lib/keystoneClient";
import { getCustomerRequest, getCustomerUser } from "@/features/storefront/account/data";
import { getPublicConstructionSite } from "@/features/storefront/data";
import { PublicShell } from "@/features/storefront/components/PublicShell";
import { Track, Pill } from "@/features/storefront/components/ui";
import { PaymentStartForm } from "@/features/storefront/account/PaymentStartForm";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ session_id?: string; cancelled?: string }> }) {
  const { id } = await params; const [site, user, request, search] = await Promise.all([getPublicConstructionSite(), getCustomerUser(), getCustomerRequest(id), searchParams]);
  if (!user) redirect(`/account?from=${encodeURIComponent(`/account/requests/${id}/payment`)}`);
  if (!request) notFound();
  let notice = search.cancelled ? "If you’re unsure whether your payment went through, do not pay again. Check with the contractor." : "";
  if (search.session_id) {
    const response = await keystoneClient<{ reconcileCustomerPayment: { status: string } }>(`mutation ReconcilePayment($requestId: ID!, $sessionId: String!) { reconcileCustomerPayment(requestId: $requestId, sessionId: $sessionId) { status } }`, { requestId: id, sessionId: search.session_id });
    if (response.success && response.data.reconcileCustomerPayment.status === "settled") redirect(`/account/requests/${encodeURIComponent(id)}?paid=1`);
    notice = response.success && response.data.reconcileCustomerPayment.status === "pending"
      ? "Your payment is still processing. Bank payments can take a few days to clear; this page will show it once received."
      : "We could not confirm this payment. Reload to check again or contact the contractor.";
  }
  const snapshot = request.acceptedSnapshot; const { totalMinor, depositMinor } = depositDueMinor(request); const amount = Number(depositMinor); const partial = depositMinor < totalMinor;
  const payable = request.status === "payment_pending" && !["settled", "reversed"].includes(String(request.depositStatus ?? ""));
  const paid = String(request.depositStatus ?? "") === "settled";
  const due = (amount / 100).toLocaleString("en-US", { style: "currency", currency: request.currencyCode });
  return <PublicShell site={site} account current="/account"><main>
    <header className="sf-pagehead"><div className="sf-wrap">
      <div className="sf-back"><Track><Pill href={`/account/requests/${encodeURIComponent(id)}`} variant="raised" size="sm"><ArrowLeft />Back to request</Pill></Track></div>
      <p className="sf-kicker">{request.reference}</p>
      <h1 className="sf-display sf-h1">{paid ? (partial ? "Deposit paid" : "Quote paid") : partial ? "Pay deposit" : "Pay quote"}</h1>
    </div></header>
    <section className="sf-section"><div className="sf-wrap">
      <section className="sf-panel sf-stack" aria-labelledby="deposit-title" style={{ maxWidth: "32rem" }}>
        <h2 id="deposit-title" className="sf-kicker">{snapshot?.serviceTitle ? String(snapshot.serviceTitle) : request.serviceTitle}</h2>
        <p className="sf-amount sf-amount--xl">{due}</p>
        <p className="sf-small">{partial ? `Deposit ${depositPercentOf(depositMinor, totalMinor)}% of your accepted quote of ${(Number(totalMinor) / 100).toLocaleString("en-US", { style: "currency", currency: request.currencyCode })}. The balance is billed on milestones as the work progresses.` : "The full amount of your accepted quote."}</p>
        {notice && <p role="status" className="sf-small">{notice}</p>}
        {payable ? <PaymentStartForm requestId={id} label={partial ? "Pay deposit" : `Pay ${due}`} /> : <p className="sf-small">{paid ? "Paid. Thank you: nothing more is due on this step." : "This quote is not currently payable."}</p>}
        <p className="sf-small">Pay by card or US bank account (ACH) through Stripe secure checkout.</p>
      </section>
    </div></section>
  </main></PublicShell>;
}
