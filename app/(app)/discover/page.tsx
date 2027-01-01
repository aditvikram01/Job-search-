import Link from "next/link";
import { AddFirmForm, AutoRefresh, RunButton } from "@/components/discover-controls";
import { RunList, summarise } from "@/components/run-list";
import { getDb } from "@/lib/db";
import { listFirmsForDiscovery, missingSuggestedFirms, recentRuns } from "@/lib/pipelines/queries";
import { backgroundJobsReady, missingConfig } from "@/lib/pipelines/run";
import { dbStatus } from "@/lib/status";
import {
  addFirm,
  addSuggestedFirms,
  findAtAllFirms,
  findAtFirm,
  findFounders,
  findOpportunities,
  removeFirmFromSearch,
} from "./actions";

export default async function DiscoverPage() {
  const status = await dbStatus();
  if (!status.ok || !status.migrated) {
    return (
      <section className="space-y-4">
        <h1 className="text-2xl font-semibold">Find</h1>
        <p className="rounded-2xl border border-dashed border-border bg-surface p-6">
          The database isn&apos;t set up yet. See <Link href="/settings" className="font-medium text-accent">Settings → System check</Link>.
        </p>
      </section>
    );
  }
  const db = getDb();
  const [firms, runs, missingSuggested] = await Promise.all([listFirmsForDiscovery(db), recentRuns(db, 25), missingSuggestedFirms(db)]);
  const missing = missingConfig();
  const jobs = backgroundJobsReady();
  const ready = missing.length === 0 && jobs;
  const active = runs.some((r) => r.status === "queued" || r.status === "running");
  const lastOf = (kind: "founders" | "opportunities") => runs.find((r) => r.kind === kind);

  return (
    <section className="space-y-6">
      <AutoRefresh active={active} />
      <div>
        <h1 className="text-2xl font-semibold">Find</h1>
        <p className="mt-1 text-muted">
          Searches public websites for TMT lawyers, legal-tech founders and opportunities, and adds them to your list. It never opens LinkedIn itself and never makes up an email.
        </p>
      </div>

      {!ready && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-sm dark:border-amber-900 dark:bg-amber-950/40">
          <p className="font-medium">Before the first search</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {missing.map((m) => (
              <li key={m}>Add {m} in Vercel.</li>
            ))}
            {!jobs && <li>Connect background jobs: add the Inngest keys (INNGEST_EVENT_KEY, INNGEST_SIGNING_KEY) in Vercel.</li>}
          </ul>
          <p className="mt-2 text-muted">The README has the steps. Everything is free except a little OpenAI usage.</p>
        </div>
      )}

      <div className="space-y-3 rounded-2xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-start gap-3">
          <div className="mr-auto">
            <h2 className="font-medium">TMT law firms</h2>
            <p className="text-sm text-muted">Partners, counsel and senior associates in technology, telecom, data and fintech teams. Runs weekly on Mondays.</p>
          </div>
          {firms.length > 0 && <RunButton action={findAtAllFirms} label={`Find at all ${firms.length} firms`} primary disabled={!ready} />}
        </div>

        {firms.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-4 text-sm">
            <p>No firms yet. Start with the {missingSuggested.length} suggested Indian TMT firms (full-service and boutique), or add your own below.</p>
            <form action={addSuggestedFirms} className="mt-3">
              <button className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white">Add suggested firms</button>
            </form>
          </div>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {firms.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{f.name}</span>
                  {f.boutique && (
                    <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">Boutique</span>
                  )}
                  <span className="block text-xs text-muted">
                    {f.domain ?? "website unknown (a search will look for it)"} · {f.people} on your list
                    {f.emailPattern ? ` · emails look like ${f.emailPattern}@` : ""}
                    {f.lastRun
                      ? ` · last: ${f.lastRun.status === "failed" ? "stopped, see Recent searches" : summarise(f.lastRun) || "running"}`
                      : ""}
                  </span>
                </span>
                <RunButton action={findAtFirm.bind(null, f.id)} label="Find people" disabled={!ready} />
                <form action={removeFirmFromSearch.bind(null, f.id)}>
                  <button className="px-2 text-xs text-muted hover:text-red-700" title="Stop searching this firm (keeps its people)">Remove</button>
                </form>
              </li>
            ))}
          </ul>
        )}
        {firms.length > 0 && missingSuggested.length > 0 && (
          <form action={addSuggestedFirms} className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border p-3 text-sm">
            <span className="flex-1 text-muted">
              {missingSuggested.length} more suggested {missingSuggested.length === 1 ? "firm" : "firms"}: {missingSuggested.slice(0, 4).join(", ")}
              {missingSuggested.length > 4 ? "…" : ""}
            </span>
            <button className="rounded-lg border border-border px-3 py-1.5 font-medium hover:border-accent">Add them</button>
          </form>
        )}
        <AddFirmForm action={addFirm} />
      </div>

      <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-border bg-surface p-5">
        <div className="mr-auto">
          <h2 className="font-medium">Legal-tech founders</h2>
          <p className="text-sm text-muted">Founders of Indian legal-tech companies, from directories and articles. Runs weekly.</p>
          {lastOf("founders") && <p className="mt-1 text-xs text-muted">Last: {summarise(lastOf("founders")!) || lastOf("founders")!.status}</p>}
        </div>
        <RunButton action={findFounders} label="Find founders" disabled={!ready} />
      </div>

      <div className="flex flex-wrap items-start gap-3 rounded-2xl border border-border bg-surface p-5">
        <div className="mr-auto">
          <h2 className="font-medium">Opportunities</h2>
          <p className="text-sm text-muted">Internships, fellowships, scholarships and programmes in tech law from Lawctopus, SCC Online, LiveLaw and others. Runs daily.</p>
          {lastOf("opportunities") && <p className="mt-1 text-xs text-muted">Last: {summarise(lastOf("opportunities")!) || lastOf("opportunities")!.status}</p>}
        </div>
        <RunButton action={findOpportunities} label="Check sources now" disabled={!ready} />
      </div>

      <div className="space-y-2">
        <h2 className="font-medium">Recent searches</h2>
        <RunList runs={runs} />
      </div>
    </section>
  );
}
