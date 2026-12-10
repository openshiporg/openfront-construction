import { Status, readableStatus, statusDot } from "@/features/storefront/components/ui";
import { ViewerTime } from "@/features/dashboard/components/ViewerTime";
import type { OwnerProjectSummary } from "@/features/portal/data";

const money = (minor: string, currency: string) => (Number(minor) / 100).toLocaleString("en-US", { style: "currency", currency });

/** The client's own view of their job: what was agreed, what changed, what was billed and paid, and progress. */
export function OwnerSummary({ summary, show }: { summary: OwnerProjectSummary; show: "overview" | "billing" | "schedule" }) {
  const currency = summary.currencyCode;
  const contract = summary.contracts[0];
  const paid = summary.payments.filter(payment => payment.status === "settled").reduce((total, payment) => total + Number(payment.amountMinor), 0);
  return (
    <>
      {show !== "schedule" && contract && (
        <section aria-labelledby="owner-contract-title" className="sf-stack">
          <h2 id="owner-contract-title" className="sf-panel__title">Your contract</h2>
          <ul className="sf-list">
            {summary.contracts.map(row => (
              <li key={row.id} className="sf-list__item sf-list__item--split">
                <span className="sf-stack" style={{ gap: "0.25rem" }}>
                  <span className="sf-list__ref">Contract · {row.number}</span>
                  <span className="sf-list__title">{row.title}<Status tone={statusDot(row.status)}>{readableStatus(row.status)}</Status></span>
                  <span className="sf-small">Agreed {money(row.originalMinor, currency)}{Number(row.approvedChangesMinor) !== 0 && <> · changes {money(row.approvedChangesMinor, currency)}</>} · billed {money(row.billedMinor, currency)}</span>
                </span>
                <span className="sf-list__title sf-mono">{money(row.revisedMinor, currency)}</span>
              </li>
            ))}
            <li className="sf-list__item sf-list__item--split">
              <span className="sf-stack" style={{ gap: "0.25rem" }}>
                <span className="sf-list__ref">Paid so far</span>
                <span className="sf-small">Every payment received on this project, deposit included</span>
              </span>
              <span className="sf-list__title sf-mono">{money(String(paid), currency)}</span>
            </li>
          </ul>
        </section>
      )}

      {show !== "schedule" && summary.changeOrders.length > 0 && (
        <section aria-labelledby="owner-changes-title" className="sf-stack">
          <h2 id="owner-changes-title" className="sf-panel__title">Changes to the contract <span className="sf-mono sf-small">{summary.changeOrders.length}</span></h2>
          <ul className="sf-list">
            {summary.changeOrders.map(row => (
              <li key={row.id} className="sf-list__item sf-list__item--split">
                <span className="sf-stack" style={{ gap: "0.25rem" }}>
                  <span className="sf-list__ref">Change order · {row.number}</span>
                  <span className="sf-list__title">{row.title}<Status tone={statusDot(row.status)}>{row.status === "posted" ? "Added to contract" : readableStatus(row.status)}</Status></span>
                </span>
                <span className="sf-list__title sf-mono">{money(row.totalMinor, currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {show === "billing" && (summary.claims.length > 0 || summary.payments.length > 0) && (
        <section aria-labelledby="owner-billing-title" className="sf-stack">
          <h2 id="owner-billing-title" className="sf-panel__title">Bills and payments</h2>
          <ul className="sf-list">
            {summary.claims.map(row => (
              <li key={row.id} className="sf-list__item sf-list__item--split">
                <span className="sf-stack" style={{ gap: "0.25rem" }}>
                  <span className="sf-list__ref">Bill · {row.claimNumber}</span>
                  <span className="sf-list__title">Progress bill<Status tone={statusDot(row.status)}>{readableStatus(row.status)}</Status></span>
                  {row.dueAt && <span className="sf-small">Due <ViewerTime value={row.dueAt} style="date" /></span>}
                </span>
                <span className="sf-list__title sf-mono">{money(row.dueMinor, currency)}</span>
              </li>
            ))}
            {summary.payments.map(row => (
              <li key={row.id} className="sf-list__item sf-list__item--split">
                <span className="sf-stack" style={{ gap: "0.25rem" }}>
                  <span className="sf-list__ref">Receipt · {row.paymentNumber}</span>
                  <span className="sf-list__title">{row.status === "reversed" ? "Payment refunded" : "Payment received"}<Status tone={statusDot(row.status)}>{row.status === "reversed" ? "Refunded" : "Received"}</Status></span>
                  {row.paidAt && <span className="sf-small"><ViewerTime value={row.paidAt} style="date" /></span>}
                </span>
                <span className="sf-list__title sf-mono">{money(row.amountMinor, currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {show !== "billing" && summary.tasks.length > 0 && (
        <section aria-labelledby="owner-schedule-title" className="sf-stack">
          <h2 id="owner-schedule-title" className="sf-panel__title">Schedule <span className="sf-mono sf-small">{summary.tasks.length}</span></h2>
          <ul className="sf-list">
            {summary.tasks.map(row => (
              <li key={row.id} className="sf-list__item sf-list__item--split">
                <span className="sf-stack" style={{ gap: "0.25rem" }}>
                  <span className="sf-list__title">{row.name}<Status tone={statusDot(row.status)}>{readableStatus(row.status)}</Status></span>
                  {(row.plannedStart || row.plannedFinish) && (
                    <span className="sf-small">
                      {row.plannedStart && <ViewerTime value={row.plannedStart} style="date" />}
                      {row.plannedStart && row.plannedFinish && " to "}
                      {row.plannedFinish && <ViewerTime value={row.plannedFinish} style="date" />}
                    </span>
                  )}
                </span>
                <span className="sf-list__title sf-mono">{row.percentComplete}%</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
