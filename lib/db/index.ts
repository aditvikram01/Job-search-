import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

/**
 * node-postgres pool: Neon's recommended driver on Vercel (Fluid compute),
 * and the same driver works against a local Postgres for development.
 * Use the pooled (-pooler) Neon URL here; migrations use the direct URL
 * (see drizzle.config.ts).
 */
function createDb(url: string) {
  const pool = new Pool({ connectionString: url, max: 5 });
  // Lets Vercel close idle connections before a function is suspended.
  attachDatabasePool(pool);
  return drizzle(pool, { schema });
}

export type Db = ReturnType<typeof createDb>;

let db: Db | undefined;

/** Lazily connects so builds and pages work before DATABASE_URL is set. */
export function getDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  db ??= createDb(url);
  return db;
}

export { schema };
