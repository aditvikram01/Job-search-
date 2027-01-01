import Link from "next/link";
import { PersonForm } from "@/components/person-form";
import { createPerson } from "../actions";

export default async function NewPersonPage({ searchParams }: PageProps<"/roster/new">) {
  const { arena } = await searchParams;
  return (
    <section className="space-y-5">
      <Link href="/roster" className="text-sm text-muted hover:text-foreground">← People</Link>
      <h1 className="text-2xl font-semibold">Add a person</h1>
      <div className="rounded-2xl border border-border bg-surface p-5">
        <PersonForm
          action={createPerson}
          submitLabel="Add person"
          withEmail
          defaults={{
            name: "",
            arena: arena === "legal_tech" ? "legal_tech" : "tech_law",
            orgName: "",
            role: "",
            seniority: "other",
            city: "",
            linkedinUrl: "",
            warmType: "none",
            warmNote: "",
            hook: "",
            focus: "",
            stage: "new",
            notes: "",
          }}
        />
      </div>
    </section>
  );
}
