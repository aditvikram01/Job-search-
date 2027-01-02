"use client";

import type { SettingsResult } from "@/app/(app)/settings/actions";
import { useKeptForm } from "./use-kept-form";

function Msg({ r }: { r: SettingsResult | null }) {
  if (!r) return null;
  return <p className={`text-sm ${r.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>{r.ok ? r.message : r.error}</p>;
}

export function CvUpload({ action }: { action: (p: SettingsResult | null, fd: FormData) => Promise<SettingsResult> }) {
  const { state, onSubmit, pending } = useKeptForm(action);
  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <input
        type="file"
        name="cv"
        accept="application/pdf,.pdf"
        className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-accent-soft file:px-3 file:py-2 file:font-medium file:text-accent"
      />
      <button disabled={pending} className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
        {pending ? "Uploading…" : "Upload CV"}
      </button>
      <Msg r={state} />
    </form>
  );
}

export function SignatureForm({
  initial,
  action,
}: {
  initial: string;
  action: (p: SettingsResult | null, fd: FormData) => Promise<SettingsResult>;
}) {
  const { state, onSubmit, pending } = useKeptForm(action);
  return (
    <form onSubmit={onSubmit} className="space-y-2">
      <textarea
        name="signature"
        rows={4}
        defaultValue={initial}
        placeholder={"Your name\nFinal-year B.A. LL.B. (Hons.), your university\nPhone number"}
        className="w-full rounded-lg border border-border bg-surface p-3 text-sm"
        aria-label="Email signature"
      />
      <button disabled={pending} className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-50">
        {pending ? "Saving…" : "Save signature"}
      </button>
      <Msg r={state} />
    </form>
  );
}
