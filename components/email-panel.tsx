"use client";

import { useActionState } from "react";
import type { ActionResult } from "@/app/(app)/roster/actions";
import { EMAIL_STATUS_LABELS, type EmailStatus } from "@/lib/roster/normalize";

const input = "rounded-lg border border-border bg-surface px-3 py-2 text-sm";

export function AddEmailForm({ action }: { action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult> }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="mt-4 space-y-2 border-t border-border pt-4">
      <p className="text-sm font-medium">Add an email</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input name="address" type="email" required placeholder="name@firm.com" className={`${input} w-full`} aria-label="Email address" />
        <select name="status" defaultValue="unknown" className={input} aria-label="How sure">
          {(Object.entries(EMAIL_STATUS_LABELS) as [EmailStatus, string][]).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
      </div>
      <input name="source" placeholder="Where you found it (link), optional" className={`${input} w-full`} aria-label="Source" />
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-50">
          {pending ? "Adding…" : "Add email"}
        </button>
        {state && <span className={`text-sm ${state.ok ? "text-green-700" : "text-red-700"}`}>{state.ok ? state.message : state.error}</span>}
      </div>
      <p className="text-xs text-muted">Only “Verified” or “Found on a public page” emails can ever be sent automatically.</p>
    </form>
  );
}

export function ConfirmButton({ action, label, confirmText, className }: {
  action: () => Promise<void>; label: string; confirmText: string; className?: string;
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(confirmText)) e.preventDefault();
      }}
    >
      <button className={className ?? "text-sm text-muted hover:text-red-700"}>{label}</button>
    </form>
  );
}
