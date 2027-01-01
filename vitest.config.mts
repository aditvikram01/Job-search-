import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // Database tests share one database and truncate it, so run files one at a time.
    fileParallelism: !process.env.TEST_DATABASE_URL,
  },
});
