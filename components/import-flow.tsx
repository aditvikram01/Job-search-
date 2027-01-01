"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { ImportResult } from "@/app/(app)/roster/actions";
import type { ImportItem, ImportReport } from "@/lib/excel/import";
import { FIELD_LABELS } from "@/lib/excel/merge";

const ACTION_LABEL: Record<ImportItem["action"], string> = {
  new: "New",
  updated: "Updated",
  unchanged: "No change",
  conflict: "Needs your choice",
};

function Summary({ report }: { report: ImportReport }) {
  const c = report.counts;
  const parts = [
    `${c.new} new`,
    `${c.updated} updated`,
    c.conflict ? `${c.conflict} to check` : null,
    `${c.unchanged} unchanged`,
  ].filter(Boolean);
  return <p className="text-lg font-medium">{parts.join(", ")}</p>;
}

function ItemList({ items }: { items: ImportItem[] }) {
  const shown = items.filter((i) => i.action !== "unchanged");
  if (shown.length === 0) return <p className="text-sm text-muted">Nothing would change.</p>;
  return (
    <ul className="max-h-96 divide-y divide-border overflow-y-auto rounded-xl border border-border">
      {shown.map((i) => (
        <li key={i.ref} className="p-3 text-sm">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{i.label}</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs ${
                i.action === "conflict"
                  ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                  : i.action === "new"
                    ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"
                    : "bg-accent-soft text-accent"
              }`}
            >
              {ACTION_LABEL[i.action]}
            </span>
            {i.kind === "opportunity" && <span className="text-xs text-muted">Opportunity</span>}
          </span>
          {i.fields.length > 0 && (
            <span className="mt-1 block text-xs text-muted">
              Changes: {i.fields.map((f) => FIELD_LABELS[f] ?? f).join(", ")}
            </span>
          )}
          {i.conflicts.map((c) => (
            <span key={c.field} className="mt-1 block text-xs">
              {FIELD_LABELS[c.field] ?? c.field}: keeping your “{c.kept}”, sheet says “{c.incoming}”
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

function Notes({ report }: { report: ImportReport }) {
  if (report.issues.length === 0 && report.ignoredColumns.length === 0) return null;
  return (
    <details className="rounded-xl border border-border p-3 text-sm" open={report.issues.length <= 5}>
      <summary className="cursor-pointer font-medium">
        {report.issues.length} note{report.issues.length === 1 ? "" : "s"} about the file
      </summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
        {report.issues.map((i, n) => (
          <li key={n}>
            <span className="text-foreground">{i.ref}:</span> {i.message}
          </li>
        ))}
        {report.ignoredColumns.map((c) => (
          <li key={c.sheet}>
            <span className="text-foreground">{c.sheet}:</span> ignored column{c.columns.length === 1 ? "" : "s"} {c.columns.map((x) => `“${x}”`).join(", ")}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ImportFlow({
  preview,
  apply,
}: {
  preview: (fd: FormData) => Promise<ImportResult>;
  apply: (fd: FormData) => Promise<ImportResult>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportReport | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: typeof preview, after: (r: ImportResult) => void) => {
    if (!file) return;
    const fd = new FormData();
    fd.set("file", file);
    start(async () => after(await fn(fd)));
  };

  if (done) {
    return (
      <div className="space-y-4 rounded-2xl border border-border bg-surface p-5">
        <p className="text-sm font-medium uppercase tracking-wide text-green-700 dark:text-green-400">Imported</p>
        <Summary report={done} />
        {done.counts.conflict > 0 && (
          <p className="text-sm">People marked “to check” on the list need you to pick between your edit and the sheet.</p>
        )}
        <Link href="/roster" className="inline-block rounded-lg bg-accent px-4 py-2 font-medium text-white">See the list</Link>
      </div>
    );
  }

  const report = result?.ok ? result.report : null;
  const changes = report ? report.counts.new + report.counts.updated + report.counts.conflict : 0;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-surface p-5">
        <label className="block text-sm font-medium">
          Excel file (.xlsx)
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setResult(null);
            }}
            className="mt-2 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-accent-soft file:px-3 file:py-2 file:font-medium file:text-accent"
          />
        </label>
        <button
          disabled={!file || pending}
          onClick={() => run(preview, setResult)}
          className="mt-4 rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          {pending && !report ? "Reading…" : "Preview changes"}
        </button>
        <p className="mt-3 text-xs text-muted">
          Nothing is saved until you confirm. Fields you edited in the app are never overwritten.
        </p>
      </div>

      {result && !result.ok && (
        <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          {result.error}
        </p>
      )}

      {report && (
        <div className="space-y-4 rounded-2xl border border-border bg-surface p-5">
          <p className="text-sm font-medium uppercase tracking-wide text-muted">Preview</p>
          <Summary report={report} />
          <ItemList items={report.items} />
          <Notes report={report} />
          <button
            disabled={pending || changes === 0}
            onClick={() =>
              run(apply, (r) => {
                if (r.ok) setDone(r.report);
                else setResult(r);
              })
            }
            className="rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Importing…" : changes === 0 ? "Nothing to import" : `Import ${changes} change${changes === 1 ? "" : "s"}`}
          </button>
        </div>
      )}
    </div>
  );
}
