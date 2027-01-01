import { desc, eq, sql } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { discoveryRuns, organizations, people } from "@/lib/db/schema";
import { normOrg } from "@/lib/roster/normalize";
import { loadSuggestedFirms } from "./common";

export async function listFirmsForDiscovery(db: Db) {
  const firms = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      website: organizations.website,
      domain: organizations.domain,
      emailPattern: organizations.emailPattern,
      boutique: sql<boolean>`'boutique' = any(${organizations.practiceTags})`,
      people: sql<number>`(select count(*)::int from ${people} where ${people.orgId} = ${organizations.id})`,
    })
    .from(organizations)
    .where(eq(organizations.type, "law_firm"))
    .orderBy(organizations.name);
  const runs = await recentRuns(db, 200);
  const last = new Map<string, (typeof runs)[number]>();
  for (const r of runs) if (r.kind === "firms" && r.target && !last.has(r.target)) last.set(r.target, r);
  return firms.map((f) => ({ ...f, lastRun: last.get(f.name) ?? null }));
}

/** Suggested firms (config/firms.yml) not yet in the database, by name. */
export async function missingSuggestedFirms(db: Db): Promise<string[]> {
  const have = new Set((await db.select({ k: organizations.nameKey }).from(organizations)).map((r) => r.k));
  return (await loadSuggestedFirms()).filter((f) => !have.has(normOrg(f.name))).map((f) => f.name);
}

export async function recentRuns(db: Db, limit = 20) {
  return db.select().from(discoveryRuns).orderBy(desc(discoveryRuns.createdAt)).limit(limit);
}
export type RunRow = Awaited<ReturnType<typeof recentRuns>>[number];
