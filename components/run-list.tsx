import type { RunRow } from "@/lib/pipelines/queries";

const KIND: Record<RunRow["kind"], string> = { firms: "Firm", founders: "Legal-tech founders", opportunities: "Opportunities" };
const STATUS: Record<RunRow["status"], { label: string; style: string }> = {
  queued: { label: "Waiting to start", style: "bg-stone-100 text-muted dark:bg-stone-900" },
  running: { label: "Running", style: "bg-accent-soft text-accent" },
  done: { label: "Done", style: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300" },
  failed: { label: "Stopped", style: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
};

export function summarise(r: RunRow): string {
  const s = r.stats;
  const parts = [
    s.peopleNew ? `${s.peopleNew} new ${s.peopleNew === 1 ? "person" : "people"}` : null,
    s.emailsFound ? `${s.emailsFound} emails found` : null,
    s.emailsPattern ? `${s.emailsPattern} guessed (drafts only)` : null,
    s.linkedinFound ? `${s.linkedinFound} LinkedIn` : null,
    s.opportunitiesNew ? `${s.opportunitiesNew} new ${s.opportunitiesNew === 1 ? "opportunity" : "opportunities"}` : null,
    s.archived ? `${s.archived} archived` : null,
  ].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  return r.status === "done" ? "Nothing new this time" : "";
}

function when(d: Date) {
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export function RunList({ runs }: { runs: RunRow[] }) {
  if (runs.length === 0) {
    return <p className="rounded-2xl border border-dashed border-border bg-surface p-5 text-sm text-muted">No searches yet. Start one above; results show up here.</p>;
  }
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
      {runs.map((r) => (
        <li key={r.id} className="p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{r.target ?? KIND[r.kind]}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[r.status].style}`}>{STATUS[r.status].label}</span>
            <span className="ml-auto text-xs text-muted">
              {when(r.createdAt)}
              {r.trigger === "schedule" ? " · scheduled" : ""}
            </span>
          </div>
          {summarise(r) && <p className="mt-1 text-muted">{summarise(r)}</p>}
          {r.error && <p className="mt-1 text-red-700 dark:text-red-400">{r.error}</p>}
          {r.log.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-xs text-muted">What happened ({r.log.length})</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted">
                {r.log.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </details>
          )}
        </li>
      ))}
    </ul>
  );
}
