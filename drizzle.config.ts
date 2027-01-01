import "dotenv/config";
import { defineConfig } from "drizzle-kit";

// Migrations need a direct (unpooled) connection: PgBouncer's transaction
// mode breaks session-level statements. Neon's `env pull` writes both.
export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "",
  },
});
