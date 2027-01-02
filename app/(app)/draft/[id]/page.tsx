import Link from "next/link";
import { notFound } from "next/navigation";
import { DraftRunner } from "@/components/draft-runner";
import { getDb } from "@/lib/db";
import { getPerson } from "@/lib/roster/queries";
import { makeDraft } from "../actions";

// Writing, checking and creating the draft happens inside this request.
export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function DraftPage({ params, searchParams }: PageProps<"/draft/[id]">) {
  const { id } = await params;
  const { kind } = await searchParams;
  if (!UUID.test(id)) notFound();
  const person = await getPerson(getDb(), id);
  if (!person) notFound();
  const k = kind === "follow_up" ? "follow_up" : "first";

  return (
    <section className="mx-auto max-w-lg space-y-5">
      <Link href="/roster" className="text-sm text-muted hover:text-foreground">← People</Link>
      <div>
        <h1 className="text-2xl font-semibold">{k === "first" ? "Draft mail" : "Draft follow-up"}</h1>
        <p className="mt-1 text-muted">
          To {person.name}
          {person.org ? `, ${person.org.name}` : ""}. The draft opens in Gmail: read it, edit anything, and press Send yourself.
        </p>
      </div>
      <DraftRunner action={makeDraft.bind(null, id, k)} personId={id} />
    </section>
  );
}
