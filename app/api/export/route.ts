import { requireUser } from "@/lib/auth/require";
import { getDb } from "@/lib/db";
import { buildWorkbook } from "@/lib/excel/export";
import { listOpportunities, listPeople } from "@/lib/roster/queries";

export async function GET() {
  try {
    await requireUser();
  } catch {
    return new Response("Not signed in", { status: 401 });
  }
  const db = getDb();
  const file = await buildWorkbook(await listPeople(db), await listOpportunities(db, { includeArchived: true }));
  const date = new Date().toISOString().slice(0, 10);
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="Outreach-Desk-${date}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
