import { fitBand } from "@/lib/opportunities/fit";
import { matchBand } from "@/lib/people/match";

const TONE = {
  great: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  good: "bg-green-50 text-green-800 dark:bg-green-950/50 dark:text-green-300",
  maybe: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  skip: "bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300",
} as const;

export function FitBadge({ score }: { score: number | null }) {
  if (score == null) {
    return <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-muted dark:bg-stone-900">Not scored yet</span>;
  }
  const band = fitBand(score);
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${TONE[band.tone]}`}>
      <span className="font-semibold">{score.toFixed(1)}</span>
      <span aria-hidden>·</span>
      {band.label}
    </span>
  );
}

/** Closeness of a person's work to her projects. */
export function MatchBadge({ score }: { score: number | null }) {
  if (score == null) {
    return <span className="rounded-full bg-stone-100 px-2 py-0.5 text-xs text-muted dark:bg-stone-900">Not ranked yet</span>;
  }
  const band = matchBand(score);
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${TONE[band.tone]}`}>
      <span className="font-semibold">{score.toFixed(1)}</span>
      <span aria-hidden>·</span>
      {band.label}
    </span>
  );
}
