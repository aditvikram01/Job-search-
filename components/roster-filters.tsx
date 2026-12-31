"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useTransition } from "react";
import { EMAIL_STATUS_LABELS, STAGE_LABELS, type EmailStatus, type Stage } from "@/lib/roster/normalize";

const field = "rounded-lg border border-border bg-surface px-3 py-2 text-sm";

/** Filters apply as soon as they change; state lives in the URL. */
export function RosterFilters({ cities }: { cities: string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const typing = useRef<ReturnType<typeof setTimeout>>(undefined);

  function set(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    start(() => router.replace(`${pathname}?${next}`));
  }

  return (
    <div className={`flex flex-wrap items-center gap-2 ${pending ? "opacity-60" : ""}`}>
      <input
        type="search"
        placeholder="Search name, firm, role"
        defaultValue={params.get("q") ?? ""}
        onChange={(e) => {
          const value = e.target.value.trim();
          clearTimeout(typing.current);
          typing.current = setTimeout(() => set("q", value), 300);
        }}
        className={`${field} w-full sm:w-56`}
        aria-label="Search"
      />
      <label className={`${field} flex items-center gap-2`}>
        <input
          type="checkbox"
          checked={params.get("warm") === "1"}
          onChange={(e) => set("warm", e.target.checked ? "1" : "")}
        />
        Warm leads only
      </label>
      <select className={field} value={params.get("stage") ?? ""} onChange={(e) => set("stage", e.target.value)} aria-label="Stage">
        <option value="">Any stage</option>
        {(Object.entries(STAGE_LABELS) as [Stage, string][]).map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
      <select className={field} value={params.get("email") ?? ""} onChange={(e) => set("email", e.target.value)} aria-label="Email">
        <option value="">Any email</option>
        <option value="none">No email yet</option>
        {(Object.entries(EMAIL_STATUS_LABELS) as [EmailStatus, string][]).map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
      {cities.length > 0 && (
        <select className={field} value={params.get("city") ?? ""} onChange={(e) => set("city", e.target.value)} aria-label="City">
          <option value="">Any city</option>
          {cities.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      )}
    </div>
  );
}
