import Link from "next/link";
import { Suspense } from "react";
import { EmailBadge, StagePill, WarmBadge } from "@/components/badges";
import { RosterFilters } from "@/components/roster-filters";
import { getDb } from "@/lib/db";
import {
  ARENAS,
  EMAIL_STATUSES,
  STAGES,
  type Arena,
  type EmailStatus,
  type Stage,
} from "@/lib/roster/normalize";
import { listCities, listPeople } from "@/lib/roster/queries";
import { dbStatus } from "@/lib/status";

const TABS: { label: string; arena?: Arena }[] = [
  { label: "All" },
  { label: "TMT firms", arena: "tech_law" },
  { label: "Legal tech", arena: "legal_tech" },
];

function pick<T extends string>(value: string | string[] | undefined, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

export default async function RosterPage({ searchParams }: PageProps<"/roster">) {
  const sp = await searchParams;
  const db = await dbStatus();
  if (!db.ok || !db.migrated) {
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
  const filters = {
    arena,
    warmOnly: sp.warm === "1",
    stage: pick<Stage>(sp.stage, STAGES),
    emailStatus: pick<EmailStatus | "none">(sp.email, [...EMAIL_STATUSES, "none"]),
    city: typeof sp.city === "string" ? sp.city : undefined,
    q: typeof sp.q === "string" && sp.q ? sp.q.slice(0, 100) : undefined,
  };
  const [list, cities] = await Promise.all([listPeople(getDb(), filters), listCities(getDb())]);
  const filtered = Boolean(filters.warmOnly || filters.stage || filters.emailStatus || filters.city || filters.q);
  const warmCount = list.filter((p) => p.warmType !== "none").length;

  const tabHref = (a?: Arena) => {
    const next = new URLSearchParams(
      Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
    if (a) next.set("arena", a);
    else next.delete("arena");
    return `/roster?${next}`;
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
              href={tabHref(t.arena)}
              aria-current={active ? "page" : undefined}
              className={`-mb-px border-b-2 px-3 py-2 text-sm ${active ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-foreground"}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>

      <Suspense>
        <RosterFilters cities={cities} />
      </Suspense>

      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-surface p-6">
          {filtered ? (
            <p>No one matches these filters. Clear a filter to see more people.</p>
          ) : (
            <>
              <p className="font-medium">No one here yet.</p>
              <p className="mt-1 text-sm text-muted">
                Import her Excel sheet to bring in TMT partners, legal-tech founders and opportunities in one go, or add someone by hand.
              </p>
              <Link href="/roster/import" className="mt-4 inline-block rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white">
                Import Excel
              </Link>
            </>
          )}
        </div>
      ) : (
        <>
          <p className="text-sm text-muted">
            {list.length} {list.length === 1 ? "person" : "people"}
            {warmCount > 0 && ` · ${warmCount} warm ${warmCount === 1 ? "lead" : "leads"} at the top`}
          </p>
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {list.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/roster/${p.id}`}
                  className={`flex flex-col gap-1.5 p-4 hover:bg-accent-soft/40 ${p.warmType !== "none" ? "border-l-4 border-warm" : ""}`}
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{p.name}</span>
                    <WarmBadge type={p.warmType} />
                    {p.conflicts.length > 0 && (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-950 dark:text-red-300">
                        {p.conflicts.length} to check
                      </span>
                    )}
                  </span>
                  <span className="text-sm text-muted">
                    {[p.role, p.org?.name, p.city ?? p.org?.city].filter(Boolean).join(" · ") || "No role or firm yet"}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    <StagePill stage={p.stage} />
                    <EmailBadge status={p.bestEmail?.status ?? null} />
                    {p.linkedinUrl && (
                      <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-muted dark:bg-stone-900">LinkedIn</span>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
