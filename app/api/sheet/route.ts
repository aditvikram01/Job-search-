import { getDb } from "@/lib/db";
import { listPeople } from "@/lib/roster/queries";
import { getSheetToken, tokensMatch } from "@/lib/sheet/link";
import { appBaseUrl, sheetRow, toCsv } from "@/lib/sheet/rows";

/**
 * CSV for Google Sheets' =IMPORTDATA(). No login (Google fetches it), so the
 * private token is checked instead; a wrong or missing token gets a 404.
 */
export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token");
  const db = getDb();
  if (!tokensMatch(token, await getSheetToken(db))) return new Response("Not found", { status: 404 });
  const base = appBaseUrl();
  const rows = (await listPeople(db)).map((p) => sheetRow(p, base));
  return new Response(toCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
