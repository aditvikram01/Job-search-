"use client";

import { useState, useTransition } from "react";
import type { ActionResult } from "@/app/(app)/roster/actions";
import { STAGE_LABELS, type Stage } from "@/lib/roster/normalize";

// What she picks from in the sheet; "Queued" is an internal step, not offered.
const OPTIONS: Stage[] = ["new", "drafted", "sent", "following_up", "replied", "meeting", "closed", "do_not_contact"];

export function StatusSelect({
  stage,
  action,
}: {
  stage: Stage;
  action: (stage: string) => Promise<ActionResult>;
}) {
  const [value, setValue] = useState(stage);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col gap-0.5">
      <select
        value={value}
        disabled={pending}
        aria-label="Status"
        onChange={(e) => {
          const next = e.target.value as Stage;
          const prev = value;
          setValue(next);
          start(async () => {
            const r = await action(next);
            if (!r.ok) {
              setValue(prev);
              setError(r.error);
            } else setError(null);
          });
        }}
        className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm disabled:opacity-60"
      >
        {(OPTIONS.includes(value) ? OPTIONS : [value, ...OPTIONS]).map((s) => (
          <option key={s} value={s}>
            {STAGE_LABELS[s]}
          </option>
        ))}
      </select>
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

export function RankNowButton({ action }: { action: () => Promise<ActionResult> }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        disabled={pending}
        onClick={() => start(async () => setResult(await action()))}
        className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        {pending ? "Ranking… (about 30 seconds)" : "Rank up to 10 now"}
      </button>
      {result && (
        <span role="status" className={`text-xs ${result.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
          {result.ok ? result.message : result.error}
        </span>
      )}
    </span>
  );
}
