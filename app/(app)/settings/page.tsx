import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { auth } from "@/auth";
import { InventoryEditor } from "@/components/inventory-editor";
import { getDb } from "@/lib/db";
import { settings } from "@/lib/db/schema";
import { monthSpendUsd } from "@/lib/integrations/llm";
import { buildInventory, INVENTORY_KEY } from "@/lib/profile/inventory";
import { SheetLinkCard } from "@/components/sheet-link";
import { getSheetToken } from "@/lib/sheet/link";
import { appBaseUrl } from "@/lib/sheet/rows";
import { applyWarmLeads, disableSheetLink, enableSheetLink, saveInventory } from "./actions";
import { envStatus } from "@/lib/env";
import { dbStatus } from "@/lib/status";

function Dot({ ok }: { ok: boolean }) {
  return (
    <span
      aria-hidden
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${ok ? "bg-green-500" : "bg-stone-400"}`}
    />
  );
}

function Row({ ok, label, hint }: { ok: boolean; label: string; hint?: string }) {
  return (
    <li className="flex items-start gap-3 py-2">
      <span className="mt-1.5">
        <Dot ok={ok} />
      </span>
      <span>
        <span className="block">{label}</span>
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
    </li>
  );
}

export default async function SettingsPage() {
  await connection(); // read env at request time, not build time
  const session = await auth();
  const env = envStatus();
  const db = await dbStatus();
  const ready = db.ok && db.migrated;
  const [invRow] = ready ? await getDb().select().from(settings).where(eq(settings.key, INVENTORY_KEY)).limit(1) : [];
  const inventoryMd = (invRow?.value as { markdown?: string } | undefined)?.markdown ?? "";
  const inv = inventoryMd ? buildInventory(inventoryMd, "database") : null;
  const usage = ready ? await monthSpendUsd(getDb()) : null;
  const budget = Number(process.env.LLM_MONTHLY_BUDGET_USD) || null;
  const sheetToken = ready ? await getSheetToken(getDb()) : null;
  const base = appBaseUrl() ?? "";
  const formula = sheetToken ? `=IMPORTDATA("${base}/api/sheet?token=${sheetToken}")` : null;

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold">Settings</h1>

      <div className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="font-medium">Signed in</h2>
        <p className="mt-1 text-muted">{session?.user?.email}</p>
        <p className="mt-3 text-sm text-muted">
          Sending accounts (add or remove any Gmail), your CV, follow-up
          timing and send time arrive in phases 3 and 4.
        </p>
      </div>

      {ready && (
        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="font-medium">Her experience (inventory)</h2>
          <p className="mt-1 text-sm text-muted">
            Every claim in an email must come from here. The “People she has worked with” table marks warm leads.
            {inv ? ` Now: ${inv.workedWith.length} people she has worked with.` : " Not saved yet."}
          </p>
          <div className="mt-3">
            <InventoryEditor initial={inventoryMd} save={saveInventory} applyWarm={applyWarmLeads} />
          </div>
        </div>
      )}

      {ready && (
        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="font-medium">Open the sheet in Google Sheets</h2>
          <div className="mt-3">
            <SheetLinkCard formula={formula} enable={enableSheetLink} disable={disableSheetLink} />
          </div>
        </div>
      )}

      {usage && (
        <div className="rounded-2xl border border-border bg-surface p-5">
          <h2 className="font-medium">AI usage this month</h2>
          <p className="mt-1 text-sm text-muted">
            {usage.calls} calls · {usage.input.toLocaleString("en-IN")} tokens in · {usage.output.toLocaleString("en-IN")} tokens out
            {usage.usd !== null ? ` · about $${usage.usd.toFixed(2)}${budget ? ` of $${budget}` : ""}` : ""}
          </p>
          {usage.usd === null && budget && (
            <p className="mt-1 text-xs text-muted">Set LLM_PRICE_INPUT_PER_MTOK and LLM_PRICE_OUTPUT_PER_MTOK (your model&apos;s price per million tokens) to turn on the ${budget} monthly cap.</p>
          )}
        </div>
      )}

      <div className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="font-medium">System check</h2>
        <ul className="mt-2 divide-y divide-border">
          <Row
            ok={db.ok}
            label={db.ok ? "Database connected" : "Database not connected"}
            hint={db.ok ? undefined : db.reason}
          />
          {db.ok && (
            <Row
              ok={db.migrated}
              label={db.migrated ? "Database tables created" : "Database tables missing"}
              hint={db.migrated ? undefined : "Run npm run db:migrate (see README)."}
            />
          )}
          {env.required.map((v) => (
            <Row key={v.name} ok={v.set} label={v.name} hint={v.set ? undefined : "Not set"} />
          ))}
        </ul>

        <h3 className="mt-5 text-sm font-medium text-muted">
          Needed in later phases
        </h3>
        <ul className="mt-1 divide-y divide-border">
          {env.later.map((v) => (
            <Row key={v.name} ok={v.set} label={v.name} hint={v.set ? undefined : "Not set yet (fine for now)"} />
          ))}
        </ul>
      </div>
    </section>
  );
}
