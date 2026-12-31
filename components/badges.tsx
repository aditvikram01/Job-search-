import {
  EMAIL_STATUS_LABELS,
  STAGE_LABELS,
  WARM_LABELS,
  type EmailStatus,
  type Stage,
  type WarmType,
} from "@/lib/roster/normalize";

const pill = "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap";

export function WarmBadge({ type }: { type: WarmType }) {
  if (type === "none") return null;
  return <span className={`${pill} bg-warm-soft text-warm`}>★ {WARM_LABELS[type]}</span>;
}

const EMAIL_STYLE: Record<EmailStatus, string> = {
  verified: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  found: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  pattern: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  unknown: "bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300",
};

export function EmailBadge({ status }: { status: EmailStatus | null }) {
  if (!status) return <span className={`${pill} bg-stone-100 text-muted dark:bg-stone-900`}>No email yet</span>;
  return <span className={`${pill} ${EMAIL_STYLE[status]}`}>{EMAIL_STATUS_LABELS[status]}</span>;
}

export function StagePill({ stage }: { stage: Stage }) {
  const style =
    stage === "replied" || stage === "meeting"
      ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"
      : stage === "do_not_contact"
        ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
        : stage === "new"
          ? "bg-stone-100 text-muted dark:bg-stone-900"
          : "bg-accent-soft text-accent";
  return <span className={`${pill} ${style}`}>{STAGE_LABELS[stage]}</span>;
}

/** Red within 7 days (CLAUDE.md section 10). `today` is YYYY-MM-DD. */
export function DeadlineBadge({ deadline, text, today }: { deadline: string | null; text: string | null; today: string }) {
  if (!deadline) {
    return <span className={`${pill} bg-stone-100 text-muted dark:bg-stone-900`}>{text ?? "No deadline listed"}</span>;
  }
  const days = Math.round((Date.parse(deadline) - Date.parse(today)) / 86_400_000);
  const label = new Date(`${deadline}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const style =
    days < 0
      ? "bg-stone-200 text-muted line-through dark:bg-stone-800"
      : days <= 7
        ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
        : "bg-stone-100 text-foreground dark:bg-stone-900";
  const suffix = days < 0 ? " (closed)" : days === 0 ? " (today)" : days <= 7 ? ` (${days} day${days === 1 ? "" : "s"})` : "";
  return <span className={`${pill} ${style}`}>Closes {label}{suffix}</span>;
}
