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
import { CvUpload, SignatureForm } from "@/components/drafting-settings";
import { listAccounts } from "@/lib/gmail/accounts";
import { activeCvInfo, getSignature } from "@/lib/profile/cv";
import {
  applyWarmLeads,
  disableSheetLink,
  enableSheetLink,
  makeDefaultSender,
  removeSender,
  saveInventory,
  saveSignatureAction,
  uploadCv,
} from "./actions";

const GMAIL_RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Gmail connected. Draft buttons now work." },
  denied: { ok: false, text: "Gmail wasn't connected: the permission was declined." },
  noscope: { ok: false, text: "Gmail wasn't connected: the “Manage drafts” permission was left unticked. Connect again and tick it." },
  expired: { ok: false, text: "That connection attempt expired. Click Connect Gmail again." },
  failed: { ok: false, text: "Google didn't complete the connection. Try again; if it keeps failing, check the Google Cloud setup." },
};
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

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const { gmail } = await searchParams;
  const gmailResult = typeof gmail === "string" ? GMAIL_RESULT[gmail] : undefined;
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
  const [accounts, cv, signature] = ready
    ? await Promise.all([listAccounts(getDb()), activeCvInfo(getDb()), getSignature(getDb())])
    : [[], null, ""];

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
        <div id="gmail" className="space-y-4 rounded-2xl border border-border bg-surface p-5">
          <div>
            <h2 className="font-medium">Gmail (for drafts)</h2>
            <p className="mt-1 text-sm text-muted">
              The app only creates drafts in Gmail. It can&apos;t send anything or read her inbox; she reviews each draft and presses Send herself.
            </p>
          </div>
          {gmailResult && (
            <p role="status" className={`rounded-lg p-3 text-sm ${gmailResult.ok ? "bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-300" : "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-300"}`}>
              {gmailResult.text}
            </p>
          )}
          {accounts.length > 0 && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {accounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                  <span className="min-w-0 flex-1 break-all">
                    {a.email}
                    {a.isDefault && <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs text-accent">Used for drafts</span>}
                    {a.status === "needs_reconnect" && (
                      <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800 dark:bg-red-950 dark:text-red-300">Needs reconnecting</span>
                    )}
                  </span>
                  {a.status === "needs_reconnect" && (
                    <a href={`/api/gmail/connect?hint=${encodeURIComponent(a.email)}`} className="text-xs font-medium text-accent">Reconnect</a>
                  )}
                  {!a.isDefault && (
                    <form action={makeDefaultSender.bind(null, a.id)}>
                      <button className="text-xs text-muted hover:text-foreground">Use for drafts</button>
                    </form>
                  )}
                  <form action={removeSender.bind(null, a.id)}>
                    <button className="text-xs text-muted hover:text-red-700">Remove</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <a href="/api/gmail/connect" className="inline-block rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:opacity-90">
            {accounts.length ? "+ Connect another Gmail" : "Connect Gmail"}
          </a>

          <div className="border-t border-border pt-4">
            <h3 className="text-sm font-medium">Her CV</h3>
            <p className="mt-1 text-sm text-muted">
              {cv
                ? `Attached to first emails: ${cv.filename} (${Math.round(cv.size / 1024)} KB), uploaded ${cv.createdAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`
                : "No CV yet. Upload the PDF to attach to first emails."}
            </p>
            <div className="mt-2">
              <CvUpload action={uploadCv} />
            </div>
          </div>

          <div className="border-t border-border pt-4">
            <h3 className="text-sm font-medium">Email signature</h3>
            <p className="mt-1 text-sm text-muted">Goes under “Kind regards,” in every draft.</p>
            <div className="mt-2">
              <SignatureForm initial={signature} action={saveSignatureAction} />
            </div>
          </div>
        </div>
      )}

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
