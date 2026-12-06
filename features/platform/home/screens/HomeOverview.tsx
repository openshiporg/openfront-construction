import Link from "next/link";
import { ArrowUpRight, Building2, CircleCheck, ListChecks, Plus } from "lucide-react";

import { PageBreadcrumbs } from "@/features/dashboard/components/PageBreadcrumbs";
import { canOpenPlatformPage } from "@/features/dashboard/lib/sidebarAccess";
import { EmptyState, MetricStrip, PageHeader, Panel, PillLink, StatusDot, TitleStatus, Track, formatDay, formatMinor, isOverdue, type Tone } from "@/features/platform/components/kit";
import { plural } from "@/features/platform/lib/plural";
import { ProjectCard } from "@/features/platform/portfolio/screens/PortfolioPage";
import { getConstructionPortfolio } from "@/features/platform/projects/data";
import { getHomeWork, type AttentionItem } from "../data";

const stageLabels: Record<string, string> = { go_no_go: "Go / no-go" };

function AttentionRow({ item }: { item: AttentionItem }) {
  const overdue = isOverdue(item.dueAt, item.timezone);
  return (
    <li>
      <Link href={item.href} className="group grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 transition-colors hover:bg-muted/40">
        <div className="min-w-0">
          <p className="truncate text-xs text-muted-foreground">{item.kind} {item.reference}{item.context ? ` · ${item.context}` : ""}</p>
          <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="min-w-0 break-words text-sm font-medium group-hover:underline group-hover:underline-offset-4">{item.title}</span>
            <TitleStatus status={item.status} label={stageLabels[item.status]} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-right text-xs tabular-nums">
          <div className="grid gap-0.5">
            {item.amountMinor !== null && item.amountMinor !== "0" ? <span className="text-sm font-semibold">{formatMinor(item.amountMinor, item.currencyCode, { whole: true })}</span> : null}
            {item.dueAt ? <span className={overdue ? "font-medium text-rose-700 dark:text-rose-400" : "text-muted-foreground"}>{formatDay(item.dueAt)}{overdue ? " · Overdue" : ""}</span> : null}
          </div>
          <ArrowUpRight className="size-4 text-muted-foreground" aria-hidden="true" />
        </div>
      </Link>
    </li>
  );
}

/** What every staff member lands on: what is waiting, the money in motion, and their projects. */
export async function HomeOverview({ permissions, records }: { permissions: readonly string[]; records?: React.ReactNode }) {
  const [portfolio, work] = await Promise.all([getConstructionPortfolio(1), getHomeWork()]);
  const canQuote = canOpenPlatformPage("service-requests", permissions);
  const canPursue = canOpenPlatformPage("pipeline", permissions);
  const overdueCount = work.items.filter(item => isOverdue(item.dueAt, item.timezone)).length;
  const attention = (value: number): Tone | undefined => (value > 0 ? "amber" : undefined);
  const tiles: Array<{ key: string; label: string; value: React.ReactNode; tone?: Tone; href?: string }> = [];
  if (canQuote) {
    tiles.push({ key: "to-quote", label: "To quote", value: work.counts.toQuote, tone: attention(work.counts.toQuote), href: "/dashboard/platform/service-requests?view=quote" });
    tiles.push({ key: "with-customer", label: "With customer", value: work.counts.withCustomer, href: "/dashboard/platform/service-requests?view=customer" });
  }
  if (canPursue) tiles.push({ key: "pursuits", label: "Active pursuits", value: work.counts.activePursuits, href: "/dashboard/platform/pipeline" });
  tiles.push({ key: "approvals", label: "Approvals waiting", value: work.counts.pendingApprovals, tone: attention(work.counts.pendingApprovals) });
  tiles.push({ key: "claims", label: "Claims awaiting payment", value: work.counts.claimsAwaitingPayment, tone: attention(work.counts.claimsAwaitingPayment) });
  tiles.push({ key: "projects", label: "Projects", value: portfolio.totalCount, href: "/dashboard/platform/portfolio" });

  return (
    <section className="flex min-w-0 flex-col">
      <PageBreadcrumbs items={[{ type: "page", label: "Dashboard" }]} />
      <div className="mx-auto flex w-full min-w-0 max-w-7xl flex-col gap-5 px-4 py-5 md:px-6 md:py-6">
        <PageHeader
          icon={Building2}
          title="Dashboard"
          meta={<span className="tabular-nums">{work.items.length > 0 ? `${plural(work.items.length, "item", "items")} waiting${overdueCount > 0 ? ` · ${overdueCount} overdue` : ""}` : "Nothing waiting"}</span>}
          actions={<Track>{portfolio.canCreateProject ? <PillLink href="/dashboard/platform/projects" variant="primary"><Plus />New project</PillLink> : null}{canPursue ? <PillLink href="/dashboard/platform/pipeline/create"><Plus />New pursuit</PillLink> : null}</Track>}
        />
        <MetricStrip label="Today" items={tiles} />
        <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Panel id="home-attention" title="Needs attention" icon={ListChecks} padded={false} meta={work.items.length > 0 ? "Soonest due first" : undefined}>
            {work.items.length === 0
              ? <div className="p-4"><EmptyState compact icon={CircleCheck} title="Nothing waiting" /></div>
              : <ul className="divide-y">{work.items.slice(0, 12).map(item => <AttentionRow key={item.key} item={item} />)}</ul>}
          </Panel>
          <section aria-labelledby="home-projects-title" className="grid min-w-0 gap-3">
            <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
              <h2 id="home-projects-title" className="flex items-center gap-2 text-[13px] font-semibold">{portfolio.totalCount > 0 ? <StatusDot tone="emerald" /> : null}Projects</h2>
              {portfolio.totalCount > 0 ? <PillLink href="/dashboard/platform/portfolio" size="sm">All projects</PillLink> : null}
            </div>
            {portfolio.projects.length === 0
              ? <EmptyState compact title="No projects" action={portfolio.canCreateProject ? <Track><PillLink href="/dashboard/platform/projects" variant="primary"><Plus />New project</PillLink></Track> : undefined} />
              : <ul className="grid gap-4">{portfolio.projects.slice(0, 4).map(project => <ProjectCard key={project.id} project={project} />)}</ul>}
          </section>
        </div>
        {records}
      </div>
    </section>
  );
}
