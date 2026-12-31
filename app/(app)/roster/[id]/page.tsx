import Link from "next/link";
import { notFound } from "next/navigation";
import { EmailBadge, StagePill, WarmBadge } from "@/components/badges";
import { AddEmailForm, ConfirmButton } from "@/components/email-panel";
import { PersonForm } from "@/components/person-form";
import { getDb } from "@/lib/db";
import { FIELD_LABELS } from "@/lib/excel/merge";
import { safeHref, SENIORITY_LABELS, WARM_LABELS, type Seniority, type WarmType } from "@/lib/roster/normalize";
import { getPerson } from "@/lib/roster/queries";
import { addEmail, removeEmail, resolveConflict, updatePerson } from "../actions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function showValue(field: string, value: string) {
  if (field === "warmType") return WARM_LABELS[value as WarmType] || "Not a warm lead";
  if (field === "seniority") return SENIORITY_LABELS[value as Seniority] ?? value;
  return value;
}

export default async function PersonPage({ params }: PageProps<"/roster/[id]">) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const p = await getPerson(getDb(), id);
  if (!p) notFound();

  return (
    <section className="space-y-5">
      <Link href="/roster" className="text-sm text-muted hover:text-foreground">← People</Link>

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{p.name}</h1>
          <WarmBadge type={p.warmType} />
        </div>
        <p className="mt-1 text-muted">{[p.role, p.org?.name, p.city ?? p.org?.city].filter(Boolean).join(" · ")}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <StagePill stage={p.stage} />
          <EmailBadge status={p.bestEmail?.status ?? null} />
          {safeHref(p.linkedinUrl) && (
            <a href={safeHref(p.linkedinUrl)!} target="_blank" rel="noopener noreferrer" className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
              Open LinkedIn ↗
            </a>
          )}
        </div>
      </div>

      {p.conflicts.length > 0 && (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-5 dark:border-red-900 dark:bg-red-950/40">
          <h2 className="font-medium">An import disagreed with your edits</h2>
          <p className="mt-1 text-sm text-muted">Your version was kept. Pick which one to use.</p>
          <ul className="mt-3 space-y-3">
            {p.conflicts.map((c, i) => (
              <li key={`${c.field}-${i}`} className="rounded-xl border border-border bg-surface p-3">
                <p className="text-sm font-medium">{FIELD_LABELS[c.field] ?? c.field}</p>
                <dl className="mt-1 grid gap-1 text-sm sm:grid-cols-[auto_1fr]">
                  <dt className="text-muted">Yours:</dt>
                  <dd>{showValue(c.field, c.kept)}</dd>
                  <dt className="text-muted">From {c.source}:</dt>
                  <dd>{showValue(c.field, c.incoming)}</dd>
                </dl>
                <div className="mt-2 flex gap-2">
                  <form action={resolveConflict.bind(null, p.id, i, "keep")}>
                    <button className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white">Keep mine</button>
                  </form>
                  <form action={resolveConflict.bind(null, p.id, i, "use")}>
                    <button className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium">Use the sheet&apos;s</button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="font-medium">Email</h2>
        {p.emails.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No email yet. Discovery (phase 2) will look on the firm&apos;s site, or add one below.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {p.emails.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-mono text-sm break-all">{e.address}</span>
                <EmailBadge status={e.status} />
                <span className="w-full text-xs text-muted">
                  Source:{" "}
                  {safeHref(e.sourceUrl) && /^https?:\/\//i.test(e.sourceUrl ?? "") ? (
                    <a href={safeHref(e.sourceUrl)!} target="_blank" rel="noopener noreferrer" className="text-accent break-all">{e.sourceUrl}</a>
                  ) : (
                    (e.sourceUrl ?? "unknown")
                  )}
                </span>
                <ConfirmButton
                  action={removeEmail.bind(null, p.id, e.id)}
                  label="Remove"
                  confirmText={`Remove ${e.address}?`}
                  className="ml-auto text-xs text-muted hover:text-red-700"
                />
              </li>
            ))}
          </ul>
        )}
        <AddEmailForm action={addEmail.bind(null, p.id)} />
      </div>

      <div className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="mb-4 font-medium">Details</h2>
        <PersonForm
          action={updatePerson.bind(null, p.id)}
          submitLabel="Save changes"
          defaults={{
            name: p.name,
            arena: p.arena,
            orgName: p.org?.name ?? "",
            role: p.role ?? "",
            seniority: p.seniority,
            city: p.city ?? "",
            linkedinUrl: p.linkedinUrl ?? "",
            warmType: p.warmType,
            warmNote: p.warmNote ?? "",
            hook: p.hook ?? "",
            focus: p.focus ?? "",
            stage: p.stage,
            notes: p.notes ?? "",
          }}
        />
        <p className="mt-4 text-xs text-muted">
          Fields you change here are yours: a later Excel import will never overwrite them, it will ask you instead.
        </p>
      </div>

      {p.sourceUrls.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="font-medium">Sources</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {p.sourceUrls.map((u) => (
              <li key={u}>
                <a href={safeHref(u) ?? "#"} target="_blank" rel="noopener noreferrer" className="text-accent break-all">{u}</a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
