import Link from "next/link";
import { auth } from "@/auth";

const COUNTERS = [
  { label: "Drafts to review", href: "/review" },
  { label: "LinkedIn steps", href: "/linkedin" },
  { label: "New opportunities", href: "/opportunities" },
];

export default async function TodayPage() {
  const session = await auth();
  const firstName = session?.user?.name?.split(" ")[0];

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">
          {firstName ? `Hi ${firstName}` : "Today"}
        </h1>
        <p className="mt-1 text-muted">Here&apos;s what needs you today.</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {COUNTERS.map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="rounded-2xl border border-border bg-surface p-5 hover:border-accent"
          >
            <span className="block text-3xl font-semibold">0</span>
            <span className="text-sm text-muted">{c.label}</span>
          </Link>
        ))}
      </div>

      <div className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="font-medium">Getting set up</h2>
        <p className="mt-1 text-sm text-muted">
          Your list of people and the Excel import are ready. Next up:
          finding new firms, founders and opportunities automatically.
        </p>
        <div className="mt-3 flex gap-4 text-sm font-medium">
          <Link href="/roster/import" className="text-accent">Import Excel →</Link>
          <Link href="/settings" className="text-muted">System status</Link>
        </div>
      </div>
    </section>
  );
}
