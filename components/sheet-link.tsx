"use client";

import { useState, useTransition } from "react";
import type { SettingsResult } from "@/app/(app)/settings/actions";

export function SheetLinkCard({
  formula,
  enable,
  disable,
}: {
  formula: string | null;
  enable: () => Promise<SettingsResult>;
  disable: () => Promise<SettingsResult>;
}) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<SettingsResult | null>(null);
  const [copied, setCopied] = useState(false);
  const run = (fn: () => Promise<SettingsResult>) => start(async () => setMsg(await fn()));
  const btn = "rounded-lg border border-border px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-50";

  return (
    <div className="space-y-3">
      {formula ? (
        <>
          <p className="text-sm">In a new Google Sheet, paste this into cell A1. It refreshes about every hour.</p>
          <div className="flex flex-wrap gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-background p-2 text-xs">{formula}</code>
            <button
              className={btn}
              onClick={async () => {
                await navigator.clipboard.writeText(formula);
                setCopied(true);
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="text-xs text-muted">Anyone who has this link can read the sheet. Don&apos;t share it; reset it if it leaks.</p>
          <div className="flex flex-wrap gap-2">
            <button disabled={pending} className={btn} onClick={() => run(enable)}>Reset link</button>
            <button disabled={pending} className={btn} onClick={() => run(disable)}>Turn off</button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">Off. Turn it on to view the sheet in Google Sheets, kept up to date automatically.</p>
          <button disabled={pending} className={btn} onClick={() => run(enable)}>Turn on Google Sheets link</button>
        </>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700 dark:text-green-400" : "text-red-700"}`}>{msg.ok ? msg.message : msg.error}</p>}
    </div>
  );
}
