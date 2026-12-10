import Link from "next/link";
import { FileSignature, Mail, Phone } from "lucide-react";

import { formatUsdMinor } from "@/features/lib/money";
import { depositDueMinor, depositPercentOf } from "@/features/lib/deposit";
import { ListPager, listHref, pageParam } from "@/features/platform/projects/components/ListPager";
import { EmptyState, PageHeader, PlatformPage, SegmentTabs, TitleStatus, formatDate, type Tone } from "@/features/platform/components/kit";
import { CancelRequestForm, QuoteForm } from "./QuoteForm";
import { getOperatorRequests, OPERATOR_REQUEST_PAGE_SIZE, REQUEST_VIEWS, REQUEST_VIEW_KEYS, type RequestView } from "./data";

const requestStatus: Record<string, { label: string; tone: Tone }> = {
  requested: { label: "Awaiting quote", tone: "amber" },
  quoted: { label: "Quote sent", tone: "blue" },
  payment_pending: { label: "Accepted", tone: "emerald" },
  booked: { label: "Booked", tone: "emerald" },
  cancelled: { label: "Cancelled", tone: "rose" },
};

export async function ServiceRequestsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const page = pageParam(params.page);
  const asked = typeof params.view === "string" ? params.view : "";
  const explicit = (REQUEST_VIEW_KEYS as string[]).includes(asked) ? asked as RequestView : null;
  let view: RequestView = explicit ?? "quote";
  let { rows, counts } = await getOperatorRequests(view, page);
  // With nothing to quote, open on the quotes that are out with customers instead of an empty list.
  if (!explicit && !counts.quote && counts.customer) {
    view = "customer";
    ({ rows, counts } = await getOperatorRequests(view, page));
  }
  const totalPages = Math.max(1, Math.ceil(counts[view] / OPERATOR_REQUEST_PAGE_SIZE));
  const base = "/dashboard/platform/service-requests";
  return (
    <PlatformPage breadcrumbs={[{ type: "link", label: "Portfolio", href: "/platform/portfolio" }, { type: "page", label: "Quote requests" }]}>
      <PageHeader
        icon={FileSignature}
        title="Quote requests"
        meta={counts.quote ? <TitleStatus tone="amber" label={`${counts.quote} to quote`} /> : <span>Nothing waiting for a quote</span>}
        actions={totalPages > 1 ? <ListPager label="Quote request pages" page={page} totalPages={totalPages} hrefFor={next => listHref(base, { view, page: next })} /> : undefined}
      />
      <SegmentTabs label="Quote request status" tabs={REQUEST_VIEW_KEYS.map(key => ({ key, label: REQUEST_VIEWS[key].label, href: listHref(base, { view: key }), active: key === view, count: counts[key] }))} />
      {!rows.length && <EmptyState icon={FileSignature} title={REQUEST_VIEWS[view].empty} />}
      <ul className="grid gap-4">
        {rows.map(({ request, customerName, customerEmail, customerPhone }) => {
          const depositPaid = request.depositStatus === "settled";
          const status = request.status === "booked" && request.depositStatus === "reversed" ? { label: "Booked · deposit refunded", tone: "zinc" as Tone }
            : request.status === "payment_pending"
            ? depositPaid ? { label: "Deposit paid", tone: "emerald" as Tone }
              : request.depositStatus === "reversed" ? { label: "Deposit refunded", tone: "zinc" as Tone }
              : { label: "Awaiting deposit", tone: "amber" as Tone }
            : requestStatus[request.status] ?? { label: request.status.replaceAll("_", " "), tone: "zinc" as Tone };
          const open = ["requested", "quoted"].includes(request.status);
          return (
            <li key={request.id} className="min-w-0 overflow-hidden rounded-[6px] border bg-background">
              <div className={`grid min-w-0 ${open ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:divide-x" : ""}`}>
                <article className="grid min-w-0 content-start gap-4 p-4 md:p-5">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">{request.reference} · {formatDate(request.createdAt)}</p>
                    <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                      <h2 className="min-w-0 break-words text-base font-semibold tracking-tight">{request.serviceTitle}</h2>
                      <TitleStatus tone={status.tone} label={status.label} />
                    </div>
                  </div>
                  <dl className="grid gap-3 rounded-[6px] bg-muted/40 p-3 text-sm sm:grid-cols-3">
                    <div className="min-w-0"><dt className="text-xs text-muted-foreground">Customer</dt><dd className="mt-0.5 break-words font-medium">{customerName || "—"}</dd></div>
                    <div className="min-w-0"><dt className="text-xs text-muted-foreground">Email</dt><dd className="mt-0.5 break-all">{customerEmail ? <a href={`mailto:${customerEmail}`} className="inline-flex min-h-11 items-center gap-1 underline underline-offset-4"><Mail className="size-3.5 shrink-0" aria-hidden="true" />{customerEmail}</a> : "—"}</dd></div>
                    <div className="min-w-0"><dt className="text-xs text-muted-foreground">Phone</dt><dd className="mt-0.5">{customerPhone ? <a href={`tel:${customerPhone}`} className="inline-flex min-h-11 items-center gap-1 underline underline-offset-4"><Phone className="size-3.5 shrink-0" aria-hidden="true" />{customerPhone}</a> : "—"}</dd></div>
                  </dl>
                  <div>
                    <h3 className="text-xs font-medium text-muted-foreground">Scope</h3>
                    <p className={`mt-1 whitespace-pre-wrap break-words text-sm leading-6 ${open ? "" : "line-clamp-3"}`}>{request.scope}</p>
                  </div>
                  {!open && request.acceptedSnapshot && (
                    <div className="rounded-[6px] border p-3">
                      <p className="text-xs text-muted-foreground">Accepted quote</p>
                      <p className="mt-0.5 text-lg font-semibold tabular-nums">{formatUsdMinor(String(request.acceptedSnapshot.totalMinor))}</p>
                      {(() => { const due = depositDueMinor(request); return due.depositMinor < due.totalMinor ? <p className="mt-0.5 text-sm tabular-nums">Deposit {depositPercentOf(due.depositMinor, due.totalMinor)}%: {formatUsdMinor(due.depositMinor.toString())}, balance on milestones</p> : null; })()}
                      <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{String(request.acceptedSnapshot.terms)}</p>
                    </div>
                  )}
                  {request.status === "booked" && request.projectId && (
                    <div className="grid min-w-0 gap-2 rounded-[6px] border border-emerald-600/20 bg-emerald-500/5 p-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:gap-x-4">
                      {request.depositStatus === "reversed"
                        ? <p className="min-w-0">Deposit refunded. Project <strong>{request.reference}</strong> was booked from this request; review whether the job is still going ahead before work starts.</p>
                        : <p className="min-w-0">Deposit paid. The job is booked as project <strong>{request.reference}</strong> with a won opportunity, and the customer can follow it in their portal.</p>}
                      <Link className="inline-flex min-h-11 items-center font-medium underline underline-offset-4" href={`/dashboard/platform/projects/${encodeURIComponent(request.projectId)}`}>Open project</Link>
                      <Link className="inline-flex min-h-11 items-center font-medium underline underline-offset-4" href="/dashboard/platform/pipeline">Pipeline</Link>
                    </div>
                  )}
                  {depositPaid
                    ? <p className="text-sm text-muted-foreground">Deposit received online. To cancel, refund it first from the project&apos;s Billing tab (Reverse payment).</p>
                    : request.status !== "cancelled" && <CancelRequestForm key={`cancel:${request.version}`} request={request} />}
                </article>
                {open && (
                  <div className="min-w-0 border-t bg-muted/20 p-4 md:p-5 lg:border-t-0">
                    <h3 className="mb-3 text-sm font-semibold">{request.status === "quoted" ? "Revise quote" : "Issue quote"}</h3>
                    <QuoteForm key={request.version} request={request} />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </PlatformPage>
  );
}
