import Link from "next/link";
import { ImportFlow } from "@/components/import-flow";
import { applyImport, previewImport } from "../actions";

export default function ImportPage() {
  return (
    <section className="space-y-5">
      <Link href="/roster" className="text-sm text-muted hover:text-foreground">← People</Link>
      <div>
        <h1 className="text-2xl font-semibold">Import Excel</h1>
        <p className="mt-1 text-muted">
          Sheets named like “TMT Firms”, “Legal Tech Founders” and “Opportunities” are read automatically. Column names can vary: Name, Firm, Role, Email, LinkedIn, Warm lead and so on.
        </p>
      </div>
      <ImportFlow preview={previewImport} apply={applyImport} />
    </section>
  );
}
