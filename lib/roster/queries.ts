import { and, asc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { emails, opportunities, organizations, people } from "@/lib/db/schema";
import type { Arena, EmailStatus, Stage } from "./normalize";

export type EmailRecord = typeof emails.$inferSelect;
export type RosterPerson = typeof people.$inferSelect & {
  org: typeof organizations.$inferSelect | null;
  emails: EmailRecord[];
  bestEmail: EmailRecord | null;
};

const EMAIL_RANK: Record<EmailStatus, number> = { verified: 0, found: 1, pattern: 2, unknown: 3 };

export function bestEmail(list: EmailRecord[]): EmailRecord | null {
  return [...list].sort((a, b) => EMAIL_RANK[a.status] - EMAIL_RANK[b.status])[0] ?? null;
}

export type RosterFilters = {
  arena?: Arena;
  warmOnly?: boolean;
  stage?: Stage;
  emailStatus?: EmailStatus | "none";
  city?: string;
  q?: string;
  /** "closeness" (default): adjacency to her projects first. "warm": warm leads first. */
  sort?: "closeness" | "warm";
};

/**
 * Default order: closest work to her projects first (CLAUDE.md section 15,
 * decision 3), warm leads breaking ties. "warm" keeps the old warm-first order.
 */
const warmRank = sql`case when ${people.warmType} = 'worked_with' then 0 when ${people.warmType} <> 'none' then 1 else 2 end`;

export async function listPeople(db: Db, f: RosterFilters = {}): Promise<RosterPerson[]> {
  const where: SQL[] = [];
  if (f.arena) where.push(eq(people.arena, f.arena));
  if (f.warmOnly) where.push(sql`${people.warmType} <> 'none'`);
  if (f.stage) where.push(eq(people.stage, f.stage));
  if (f.city) where.push(sql`coalesce(${people.city}, ${organizations.city}) ilike ${f.city}`);
  if (f.q) {
    const like = `%${f.q.replace(/[%_\\]/g, "\\$&")}%`;
    where.push(or(ilike(people.name, like), ilike(organizations.name, like), ilike(people.role, like))!);
  }

  const rows = await db
    .select({ person: people, org: organizations })
    .from(people)
    .leftJoin(organizations, eq(people.orgId, organizations.id))
    .where(where.length ? and(...where) : undefined)
    .orderBy(
      ...(f.sort === "warm"
        ? [warmRank, sql`${people.matchScore} desc nulls last`]
        : [sql`${people.matchScore} desc nulls last`, warmRank]),
      asc(organizations.name),
      asc(people.name),
    );

  const ids = rows.map((r) => r.person.id);
  const emailRows = ids.length
    ? await db.select().from(emails).where(inArray(emails.personId, ids))
    : [];
  const byPerson = new Map<string, EmailRecord[]>();
  for (const e of emailRows) {
    byPerson.set(e.personId, [...(byPerson.get(e.personId) ?? []), e]);
  }

  let result = rows.map(({ person, org }) => {
    const list = byPerson.get(person.id) ?? [];
    return { ...person, org, emails: list, bestEmail: bestEmail(list) };
  });

  if (f.emailStatus === "none") result = result.filter((p) => !p.bestEmail);
  else if (f.emailStatus) result = result.filter((p) => p.bestEmail?.status === f.emailStatus);
  return result;
}

export async function getPerson(db: Db, id: string): Promise<RosterPerson | null> {
  const [row] = await db
    .select({ person: people, org: organizations })
    .from(people)
    .leftJoin(organizations, eq(people.orgId, organizations.id))
    .where(eq(people.id, id))
    .limit(1);
  if (!row) return null;
  const list = await db.select().from(emails).where(eq(emails.personId, id));
  return { ...row.person, org: row.org, emails: list, bestEmail: bestEmail(list) };
}

export async function listCities(db: Db): Promise<string[]> {
  const rows = await db
    .selectDistinct({ city: sql<string>`coalesce(${people.city}, ${organizations.city})` })
    .from(people)
    .leftJoin(organizations, eq(people.orgId, organizations.id));
  return rows
    .map((r) => r.city)
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

export async function listOpportunities(
  db: Db,
  opts: { includeArchived?: boolean; sort?: "fit" | "deadline"; minFit?: number } = {},
) {
  const where: SQL[] = [];
  if (!opts.includeArchived) where.push(eq(opportunities.archived, false));
  if (opts.minFit) where.push(sql`${opportunities.fitScore} >= ${opts.minFit}`);
  const byDeadline = sql`${opportunities.deadline} asc nulls last`;
  const byFit = sql`${opportunities.fitScore} desc nulls last`;
  return db
    .select()
    .from(opportunities)
    .where(where.length ? and(...where) : undefined)
    .orderBy(...(opts.sort === "deadline" ? [byDeadline, byFit] : [byFit, byDeadline]), asc(opportunities.title));
}
