"use client";

import { useState, useTransition } from "react";
import { useKeptForm } from "./use-kept-form";
import type { SettingsResult } from "@/app/(app)/settings/actions";

export function InventoryEditor({
  initial,
  save,
  applyWarm,
}: {
  initial: string;
  save: (p: SettingsResult | null, fd: FormData) => Promise<SettingsResult>;
  applyWarm: () => Promise<SettingsResult>;
}) {
  const { state, onSubmit, pending } = useKeptForm(save);
  const [warm, setWarm] = useState<SettingsResult | null>(null);
  const [warmPending, start] = useTransition();
  const msg = (r: SettingsResult | null) =>
    r && <p className={`text-sm ${r.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>{r.ok ? r.message : r.error}</p>;

  return (
    <div className="space-y-3">
      <form onSubmit={onSubmit} className="space-y-3">
        <textarea
          name="markdown"
          defaultValue={initial}
          rows={14}
          className="w-full rounded-lg border border-border bg-surface p-3 font-mono text-xs"
          aria-label="Inventory"
          placeholder="Paste profile/inventory.md here"
        />
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={pending} className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {pending ? "Saving…" : "Save inventory"}
          </button>
          {msg(state)}
        </div>
      </form>
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
        <button
          disabled={warmPending}
          onClick={() => start(async () => setWarm(await applyWarm()))}
          className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-50"
        >
          {warmPending ? "Checking…" : "Mark warm leads in my list"}
        </button>
        {msg(warm)}
      </div>
    </div>
  );
}
