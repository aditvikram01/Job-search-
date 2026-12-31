"use client";

import { useActionState } from "react";
import type { ActionResult } from "@/app/(app)/roster/actions";
import {
  ARENA_LABELS,
  SENIORITY_LABELS,
  STAGE_LABELS,
  WARM_LABELS,
  type Arena,
  type Seniority,
  type Stage,
  type WarmType,
} from "@/lib/roster/normalize";

export type PersonFormDefaults = {
  name: string;
  arena: Arena;
  orgName: string;
  role: string;
  seniority: Seniority;
  city: string;
  linkedinUrl: string;
  warmType: WarmType;
  warmNote: string;
  hook: string;
  focus: string;
  stage: Stage;
  notes: string;
};

const input = "mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2";
const label = "block text-sm font-medium";

function Field({ name, title, hint, defaultValue, type = "text", required }: {
  name: string; title: string; hint?: string; defaultValue?: string; type?: string; required?: boolean;
}) {
  return (
    <label className={label}>
      {title}
      <input name={name} type={type} defaultValue={defaultValue} required={required} className={input} />
      {hint && <span className="mt-1 block text-xs font-normal text-muted">{hint}</span>}
    </label>
  );
}

function Select<T extends string>({ name, title, options, defaultValue }: {
  name: string; title: string; options: Record<T, string>; defaultValue: T;
}) {
  return (
    <label className={label}>
      {title}
      <select name={name} defaultValue={defaultValue} className={input}>
        {(Object.entries(options) as [T, string][]).map(([v, l]) => (
          <option key={v} value={v}>{l || "Not a warm lead"}</option>
        ))}
      </select>
    </label>
  );
}

export function PersonForm({
  action,
  defaults,
  submitLabel,
  withEmail = false,
}: {
  action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;
  defaults: PersonFormDefaults;
  submitLabel: string;
  withEmail?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, null);

  return (
    <form action={formAction} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="name" title="Name" defaultValue={defaults.name} required />
        <Select name="arena" title="List" options={ARENA_LABELS} defaultValue={defaults.arena} />
        <Field name="orgName" title="Firm / company" defaultValue={defaults.orgName} />
        <Field name="role" title="Role" defaultValue={defaults.role} hint="e.g. Partner, TMT" />
        <Select name="seniority" title="Seniority" options={SENIORITY_LABELS} defaultValue={defaults.seniority} />
        <Field name="city" title="City" defaultValue={defaults.city} />
        <Field name="linkedinUrl" title="LinkedIn link" type="url" defaultValue={defaults.linkedinUrl} hint="Paste the profile link. The app never opens LinkedIn itself." />
        {withEmail && <Field name="email" title="Email" type="email" hint="Saved as “Not checked” until verified." />}
        <Select name="warmType" title="Warm lead" options={WARM_LABELS} defaultValue={defaults.warmType} />
        <Field name="warmNote" title="How she knows them" defaultValue={defaults.warmNote} />
        <Select name="stage" title="Stage" options={STAGE_LABELS} defaultValue={defaults.stage} />
      </div>
      <label className={label}>
        Hook
        <textarea name="hook" rows={2} defaultValue={defaults.hook} className={input} />
        <span className="mt-1 block text-xs font-normal text-muted">One specific line about their work. Emails open with it.</span>
      </label>
      <Field name="focus" title="Focus" defaultValue={defaults.focus} hint="A short phrase, e.g. telecom licensing" />
      <label className={label}>
        Notes
        <textarea name="notes" rows={3} defaultValue={defaults.notes} className={input} />
      </label>

      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="rounded-lg bg-accent px-4 py-2.5 font-medium text-white hover:opacity-90 disabled:opacity-50">
          {pending ? "Saving…" : submitLabel}
        </button>
        {state && (
          <p role="status" className={`text-sm ${state.ok ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>
            {state.ok ? state.message : state.error}
          </p>
        )}
      </div>
    </form>
  );
}
