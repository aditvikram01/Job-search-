import Link from "next/link";
import { Suspense } from "react";
import { WarmBadge } from "@/components/badges";
import { MatchBadge } from "@/components/fit-badge";
import { RosterFilters } from "@/components/roster-filters";
import { RankNowButton, StatusSelect } from "@/components/sheet-controls";
import { getDb } from "@/lib/db";
import { countUnmatched } from "@/lib/people/match";
import { loadInventory } from "@/lib/profile/inventory";
import {
  ARENAS,
  EMAIL_STATUS_LABELS,
  EMAIL_STATUSES,
  safeHref,
  STAGES,
  type Arena,
  type EmailStatus,
  type Stage,
} from "@/lib/roster/normalize";
import { listCities, listPeople } from "@/lib/roster/queries";
import { dbStatus } from "@/lib/status";
import { rankNow, setStatus } from "./actions";

// "Rank up to 10 now" runs inside the request.
export const maxDuration = 120;

const TABS: { label: string; arena?: Arena }[] = [
  { label: "All" },
  { label: "TMT firms", arena: "tech_law" },
  { label: "Legal tech", arena: "legal_tech" },
];

function pick<T extends string>(value: string | string[] | undefined, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

const EMAIL_DOT: Record<EmailStatus, string> = {
  verified: "bg-green-500",
  found: "bg-green-500",
  pattern: "bg-amber-500",
  unknown: "bg-stone-400",
};

export default async function SheetPage({ searchParams }: PageProps<"/roster">) {
  const sp = await searchParams;
  const status = await dbStatus();
  if (!status.ok || !status.migrated) {
    return (
      <section className="space-y-4">
        <h1 className="text-2xl font-semibold">People</h1>
        <p className="rounded-2xl border border-dashed border-border bg-surface p-6">
          The database isn&apos;t set up yet. See{" "}
          <Link href="/settings" className="font-medium text-accent">Settings → System check</Link>.
        </p>
      </section>
    );
  }

  const arena = pick<Arena>(sp.arena, ARENAS);
  const sort = sp.sort === "warm" ? "warm" : "closeness";
  const filters = {
    arena,
    sort: sort as "warm" | "closeness",
    warmOnly: sp.warm === "1",
    stage: pick<Stage>(sp.stage, STAGES),
    emailStatus: pick<EmailStatus | "none">(sp.email, [...EMAIL_STATUSES, "none"]),
    city: typeof sp.city === "string" ? sp.city : undefined,
    q: typeof sp.q === "string" && sp.q ? sp.q.slice(0, 100) : undefined,
  };
  const db = getDb();
  const [list, cities, inventory] = await Promise.all([listPeople(db, filters), listCities(db), loadInventory(db)]);
  const toRank = await countUnmatched(db, inventory);
  const filtered = Boolean(filters.warmOnly || filters.stage || filters.emailStatus || filters.city || filters.q);

  const link = (change: Record<string, string | undefined>) => {
    const next = new URLSearchParams(
      Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
    for (const [k, v] of Object.entries(change)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const q = next.toString();
    return q ? `/roster?${q}` : "/roster";
  };

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-semibold">People</h1>
        <Link href="/roster/import" className="rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium hover:border-accent">
          Import Excel
        </Link>
        <a href="/api/export" className="rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium hover:border-accent">
          Download Excel
        </a>
        <Link href="/roster/new" className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:opacity-90">
          + Add person
        </Link>
      </div>

      <nav className="flex gap-1 border-b border-border" aria-label="Arena">
        {TABS.map((t) => {
          const active = t.arena === arena;
          return (
            <Link
              key={t.label}
              href={link({ arena: t.arena })}
              aria-current={active ? "page" : undefined}
              className={`-mb-px border-b-2 px-3 py-2 text-sm ${active ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-foreground"}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Order:</span>
        {(
          [
            ["closeness", "Closest to her work"],
            ["warm", "Warm leads first"],
          ] as const
        ).map(([value, label]) => (
          <Link
            key={value}
            href={link({ sort: value === "closeness" ? undefined : value })}
            aria-pressed={sort === value}
            className={`rounded-full border px-3 py-1 ${sort === value ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface text-muted hover:text-foreground"}`}
          >
            {label}
          </Link>
        ))}
      </div>

      <Suspense>
        <RosterFilters cities={cities} />
      </Suspense>

      {toRank > 0 && list.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-sm">
          <span className="flex-1">
            {toRank} {toRank === 1 ? "person isn't" : "people aren't"} ranked yet by how close their work is to hers
            {inventory ? "" : ". Paste her inventory in Settings first"}.
          </span>
          {inventory && <RankNowButton action={rankNow} />}
        </div>
      )}

      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface p-6">
          {filtered ? (
            <p>No one matches these filters. Clear a filter to see more people.</p>
          ) : (
            <>
              <p className="font-medium">No one here yet.</p>
              <p className="mt-1 text-sm text-muted">
                Import her Excel sheet, run a search on the Find page, or add someone by hand.
              </p>
              <div className="mt-4 flex gap-3">
                <Link href="/roster/import" className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">Import Excel</Link>
                <Link href="/discover" className="rounded-lg border border-border px-4 py-2 text-sm font-medium">Find people</Link>
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          <p className="text-sm text-muted">
            {list.length} {list.length === 1 ? "person" : "people"}. Scroll sideways on a phone.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
            <table className="w-full min-w-[960px] border-collapse text-left text-sm">
              <thead className="bg-background text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="sticky left-0 z-10 bg-background px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Position</th>
                  <th className="px-3 py-2 font-medium">Email</th>
                  <th className="px-3 py-2 font-medium">Company</th>
                  <th className="px-3 py-2 font-medium">Team and work</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border align-top">
                {list.map((p) => {
                  const li = safeHref(p.linkedinUrl);
                  return (
                    <tr key={p.id} className={p.warmType !== "none" ? "bg-warm-row" : undefined}>
                      <td className={`sticky left-0 z-10 max-w-[180px] px-3 py-3 ${p.warmType !== "none" ? "bg-warm-row" : "bg-surface"}`}>
                        <Link href={`/roster/${p.id}`} className="font-medium hover:text-accent">
                          {p.name}
                        </Link>
                        <span className="mt-1 flex flex-wrap items-center gap-1">
                          <WarmBadge type={p.warmType} />
                          {li && (
                            <a href={li} target="_blank" rel="noopener noreferrer" className="text-xs text-accent">
                              LinkedIn ↗
                            </a>
                          )}
                          {p.conflicts.length > 0 && (
                            <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800 dark:bg-red-950 dark:text-red-300">to check</span>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-3">{p.role ?? <span className="text-muted">—</span>}</td>
                      <td className="max-w-[220px] px-3 py-3">
                        {p.bestEmail ? (
                          <span className="flex flex-col gap-0.5">
                            <span className="break-all font-mono text-xs">{p.bestEmail.address}</span>
                            <span className="flex items-center gap-1 text-xs text-muted">
                              <span className={`inline-block h-2 w-2 rounded-full ${EMAIL_DOT[p.bestEmail.status]}`} aria-hidden />
                              {EMAIL_STATUS_LABELS[p.bestEmail.status]}
                            </span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted">No email yet</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {p.org?.name ?? <span className="text-muted">—</span>}
                        {(p.city ?? p.org?.city) && <span className="block text-xs text-muted">{p.city ?? p.org?.city}</span>}
                      </td>
                      <td className="max-w-[300px] px-3 py-3">
                        {p.focus && <span className="block font-medium">{p.focus}</span>}
                        {p.hook && (
                          <span className="line-clamp-3 block text-muted" title={p.hook}>
                            {p.hook}
                          </span>
                        )}
                        <span className="mt-1 block">
                          <MatchBadge score={p.matchScore} />
                        </span>
                        {p.matchReason && (
                          <span className="mt-1 line-clamp-2 block text-xs text-muted" title={p.matchReason}>
                            {p.matchReason}
                          </span>
                        )}
                        {p.matchRefs.length > 0 && (
                          <span className="block text-xs text-muted" title="Her projects this rests on">
                            Based on: {p.matchRefs.join(", ")}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <StatusSelect stage={p.stage} action={setStatus.bind(null, p.id)} />
                      </td>
                      <td className="px-3 py-3">
                        <span className="flex flex-col gap-1.5">
                          {p.bestEmail ? (
                            <>
                              <Link
                                href={`/draft/${p.id}?kind=first`}
                                target="_blank"
                                className="rounded-lg bg-accent px-2.5 py-1.5 text-center text-xs font-medium text-white hover:opacity-90"
                              >
                                Draft mail
                              </Link>
                              <Link
                                href={`/draft/${p.id}?kind=follow_up`}
                                target="_blank"
                                className="rounded-lg border border-border px-2.5 py-1.5 text-center text-xs font-medium hover:border-accent"
                              >
                                Draft follow-up
                              </Link>
                            </>
                          ) : (
                            <Link href={`/roster/${p.id}`} className="text-xs text-muted hover:text-foreground">
                              Add an email first
                            </Link>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
