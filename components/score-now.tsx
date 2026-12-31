"use client";

import { useState, useTransition } from "react";
import type { ScoreResult } from "@/app/(app)/opportunities/actions";

export function ScoreNowButton({ action }: { action: () => Promise<ScoreResult> }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ScoreResult | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        disabled={pending}
        onClick={() => start(async () => setResult(await action()))}
        className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        {pending ? "Scoring… (about 30 seconds)" : "Score up to 8 now"}
      </button>
      {result && (
        <span role="status" className={`text-xs ${result.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
          {result.ok ? result.message : result.error}
        </span>
      )}
    </span>
  );
}
