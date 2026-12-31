import Link from "next/link";
import { DeadlineBadge } from "@/components/badges";
import { getDb } from "@/lib/db";
import { OPPORTUNITY_TYPE_LABELS, safeHref } from "@/lib/roster/normalize";
import { listOpportunities } from "@/lib/roster/queries";
import { dbStatus } from "@/lib/status";
import { setOpportunityArchived } from "../roster/actions";

export default async function OpportunitiesPage({ searchParams }: PageProps<"/opportunities">) {
  const { archived } = await searchParams;
  const showArchived = archived === "1";
  const db = await dbStatus();
  const list = db.ok && db.migrated ? await listOpportunities(getDb(), { includeArchived: showArchived }) : [];
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold">Opportunities</h1>
        <Link href={showArchived ? "/opportunities" : "/opportunities?archived=1"} className="text-sm text-muted hover:text-foreground">
          {showArchived ? "Hide archived" : "Show archived"}
        </Link>
      </div>
      <p className="text-sm text-muted">
        New ones are found daily from Lawctopus, SCC Online, LiveLaw and others. <Link href="/discover" className="font-medium text-accent">Check now →</Link>
      </p>

      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface p-6">
          <p>No opportunities yet. Check the sources now, or import an “Opportunities” sheet.</p>
          <div className="mt-3 flex gap-4 text-sm font-medium">
            <Link href="/discover" className="text-accent">Check sources →</Link>
            <Link href="/roster/import" className="text-muted">Import Excel</Link>
          </div>
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {list.map((o) => {
            const href = safeHref(o.url);
            return (
              <li key={o.id} className={`rounded-2xl border border-border bg-surface p-4 ${o.archived ? "opacity-60" : ""}`}>
                <p className="text-xs font-medium uppercase tracking-wide text-muted">{OPPORTUNITY_TYPE_LABELS[o.type]}</p>
                <p className="mt-1 font-medium">{o.title}</p>
                <p className="text-sm text-muted">{[o.orgName, o.location].filter(Boolean).join(" · ")}</p>
                <div className="mt-2">
                  <DeadlineBadge deadline={o.deadline} text={o.deadlineText} today={today} />
                </div>
                {o.note && <p className="mt-2 text-sm">{o.note}</p>}
                <div className="mt-3 flex items-center gap-4 text-sm">
                  {href && (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium text-accent">Open ↗</a>
                  )}
                  <form action={setOpportunityArchived.bind(null, o.id, !o.archived)}>
                    <button className="text-muted hover:text-foreground">{o.archived ? "Unarchive" : "Archive"}</button>
                  </form>
                  {o.source && <span className="ml-auto text-xs text-muted">via {o.source}</span>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
