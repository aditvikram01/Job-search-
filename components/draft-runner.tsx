"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { DraftActionResult } from "@/app/(app)/draft/actions";

const STEPS = ["Writing the email from her experience…", "Checking every claim against her CV…", "Creating the Gmail draft…"];

export function DraftRunner({ action, personId }: { action: () => Promise<DraftActionResult>; personId: string }) {
  const started = useRef(false);
  const [result, setResult] = useState<DraftActionResult | null>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (started.current) return; // run once, even in development's double render
    started.current = true;
    const t = setInterval(() => setStep((s) => Math.min(s + 1, STEPS.length - 1)), 6000);
    action()
      .then((r) => {
        setResult(r);
        // Straight to Gmail when there's nothing to warn about.
        if (r.ok && !r.warning) window.location.assign(r.url);
      })
      .catch(() => setResult({ ok: false, error: "The connection dropped. Try again." }))
      .finally(() => clearInterval(t));
  }, [action]);

  if (!result) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-5" role="status">
        <p className="font-medium">{STEPS[step]}</p>
        <p className="mt-1 text-sm text-muted">This takes about 20 to 40 seconds.</p>
      </div>
    );
  }

  if (result.ok) {
    return (
      <div className="space-y-3 rounded-2xl border border-border bg-surface p-5">
        <p className="font-medium">{result.reused ? "Her draft is already in Gmail." : "Draft ready in Gmail."}</p>
        <p className="text-sm text-muted">
          To {result.to} · “{result.subject}”
        </p>
        {result.warning && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/40">{result.warning}</p>
        )}
        <a href={result.url} className="inline-block rounded-lg bg-accent px-4 py-2.5 font-medium text-white">
          Open in Gmail
        </a>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-red-300 bg-red-50 p-5 dark:border-red-900 dark:bg-red-950/40" role="alert">
      <p className="font-medium">{result.error}</p>
      {result.problems && result.problems.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {result.problems.map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-3 text-sm font-medium">
        {result.reconnect && <Link href="/settings#gmail" className="text-accent">Reconnect Gmail →</Link>}
        <Link href={`/roster/${personId}`} className="text-accent">Open their page →</Link>
        <button onClick={() => window.location.reload()} className="text-muted hover:text-foreground">Try again</button>
      </div>
    </div>
  );
}
