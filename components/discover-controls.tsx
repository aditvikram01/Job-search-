"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useKeptForm } from "./use-kept-form";
import type { DiscoverResult } from "@/app/(app)/discover/actions";

export function RunButton({
  action,
  label,
  primary = false,
  disabled = false,
}: {
  action: () => Promise<DiscoverResult>;
  label: string;
  primary?: boolean;
  disabled?: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<DiscoverResult | null>(null);
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        disabled={pending || disabled}
        onClick={() => start(async () => setResult(await action()))}
        className={
          primary
            ? "rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            : "rounded-lg border border-border bg-surface px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-50"
        }
      >
        {pending ? "Starting…" : label}
      </button>
      {result && (
        <span role="status" className={`text-xs ${result.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
          {result.ok ? result.message : result.error}
        </span>
      )}
    </span>
  );
}

export function AddFirmForm({ action }: { action: (p: DiscoverResult | null, fd: FormData) => Promise<DiscoverResult> }) {
  const { state, onSubmit, pending } = useKeptForm(action);
  return (
    <form onSubmit={onSubmit} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
      <input name="name" required placeholder="Firm name" className="rounded-lg border border-border bg-surface px-3 py-2 text-sm" aria-label="Firm name" />
      <input name="website" placeholder="Website (optional)" className="rounded-lg border border-border bg-surface px-3 py-2 text-sm" aria-label="Website" />
      <button disabled={pending} className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-50">
        {pending ? "Adding…" : "+ Add firm"}
      </button>
      {state && (
        <span className={`text-xs sm:col-span-3 ${state.ok ? "text-green-700" : "text-red-700"}`}>{state.ok ? state.message : state.error}</span>
      )}
    </form>
  );
}

/** Refresh the page every few seconds while something is running. */
export function AutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [active, router]);
  return null;
}
