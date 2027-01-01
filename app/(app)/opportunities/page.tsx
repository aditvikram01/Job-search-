import Link from "next/link";
import { DeadlineBadge } from "@/components/badges";
import { FitBadge } from "@/components/fit-badge";
import { ScoreNowButton } from "@/components/score-now";
import { getDb } from "@/lib/db";
import { countUnscored, inventoryHash } from "@/lib/opportunities/fit";
import { loadInventory } from "@/lib/profile/inventory";
import { OPPORTUNITY_TYPE_LABELS, safeHref } from "@/lib/roster/normalize";
import { listOpportunities } from "@/lib/roster/queries";
import { dbStatus } from "@/lib/status";
import { setOpportunityArchived } from "../roster/actions";
import { scoreNow } from "./actions";

// Scoring runs inside the "Score now" request.
export const maxDuration = 120;

type Search = { archived?: string; sort?: string; worth?: string };

function href(current: Search, change: Partial<Search>) {
  const next = new URLSearchParams(
    Object.entries({ ...current, ...change }).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""),
  );
  const q = next.toString();
  return q ? `/opportunities?${q}` : "/opportunities";
}

function Toggle({ on, to, children }: { on: boolean; to: string; children: React.ReactNode }) {
  return (
    <Link
      href={to}
      aria-pressed={on}
      className={`rounded-full border px-3 py-1.5 text-sm ${on ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface text-muted hover:text-foreground"}`}
    >
      {children}
    </Link>
  );
}

export default async function OpportunitiesPage({ searchParams }: PageProps<"/opportunities">) {
  const raw = await searchParams;
  const sp: Search = {
    archived: raw.archived === "1" ? "1" : undefined,
    sort: raw.sort === "deadline" ? "deadline" : undefined,
    worth: raw.worth === "1" ? "1" : undefined,
  };
  const status = await dbStatus();
  const ready = status.ok && status.migrated;
  const db = ready ? getDb() : null;
  const [list, inventory] = db
    ? await Promise.all([
        listOpportunities(db, { includeArchived: Boolean(sp.archived), sort: sp.sort === "deadline" ? "deadline" : "fit", minFit: sp.worth ? 3 : undefined }),
        loadInventory(db),
      ])
    : [[], null];
  const toScore = db ? await countUnscored(db, inventory) : 0;
  const currentHash = inventory ? inventoryHash(inventory) : null;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold">Opportunities</h1>
        <Link href={href(sp, { archived: sp.archived ? "" : "1" })} className="text-sm text-muted hover:text-foreground">
          {sp.archived ? "Hide archived" : "Show archived"}
        </Link>
      </div>
      <p className="text-sm text-muted">
        New ones are found daily and scored against her experience: 4.5 and up means apply now, under 3 means skip.{" "}
        <Link href="/discover" className="font-medium text-accent">Check sources →</Link>
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Toggle on={sp.sort !== "deadline"} to={href(sp, { sort: "" })}>Best fit first</Toggle>
        <Toggle on={sp.sort === "deadline"} to={href(sp, { sort: "deadline" })}>Closing soonest</Toggle>
        <Toggle on={Boolean(sp.worth)} to={href(sp, { worth: sp.worth ? "" : "1" })}>Worth applying (3+)</Toggle>
      </div>

      {toScore > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-sm">
          <span className="flex-1">
            {toScore} {toScore === 1 ? "opportunity needs" : "opportunities need"} a score: new, or scored before her experience list changed
            {inventory ? "" : ". Paste her inventory in Settings first, since scores are judged against it"}.
          </span>
          {inventory && <ScoreNowButton action={scoreNow} />}
        </div>
      )}

      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface p-6">
          {sp.worth ? (
            <p>Nothing scores 3 or more yet. <Link href={href(sp, { worth: "" })} className="font-medium text-accent">Show all</Link></p>
          ) : (
            <>
              <p>No opportunities yet. Check the sources now, or import an “Opportunities” sheet.</p>
              <div className="mt-3 flex gap-4 text-sm font-medium">
                <Link href="/discover" className="text-accent">Check sources →</Link>
                <Link href="/roster/import" className="text-muted">Import Excel</Link>
              </div>
            </>
          )}
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {list.map((o) => {
            const link = safeHref(o.url);
            return (
              <li key={o.id} className={`rounded-2xl border border-border bg-surface p-4 ${o.archived ? "opacity-60" : ""}`}>
                <p className="text-xs font-medium uppercase tracking-wide text-muted">{OPPORTUNITY_TYPE_LABELS[o.type]}</p>
                <p className="mt-1 font-medium">{o.title}</p>
                <p className="text-sm text-muted">{[o.orgName, o.location].filter(Boolean).join(" · ")}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <FitBadge score={o.fitScore} />
                  {o.fitScore != null && currentHash && o.fitInventoryHash !== currentHash && (
                    <span className="self-center text-xs text-muted">older score</span>
                  )}
                  <DeadlineBadge deadline={o.deadline} text={o.deadlineText} today={today} />
                </div>
                {o.fitReason && <p className="mt-2 text-sm">{o.fitReason}</p>}
                {o.fitGap && (
                  <p className="mt-1 text-sm">
                    <span className="font-medium">Biggest gap:</span> <span className="text-muted">{o.fitGap}</span>
                  </p>
                )}
                {o.fitRefs.length > 0 && (
                  <p className="mt-1 text-xs text-muted" title="Items from her inventory this score rests on">
                    Based on: {o.fitRefs.join(", ")}
                  </p>
                )}
                {o.note && !o.fitReason && <p className="mt-2 text-sm">{o.note}</p>}
                <div className="mt-3 flex items-center gap-4 text-sm">
                  {link && (
                    <a href={link} target="_blank" rel="noopener noreferrer" className="font-medium text-accent">Open ↗</a>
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
