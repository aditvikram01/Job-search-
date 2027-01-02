import { readFile } from "node:fs/promises";
import path from "node:path";

const cache = new Map<string, Promise<string>>();

/** System prompt for a pipeline stage, from prompts/<name>.md (CLAUDE.md section 9). */
export function prompt(name: "scout-people" | "enricher" | "scout-founders" | "scout-opportunity" | "fit-scorer" | "match-scorer" | "writer" | "critic"): Promise<string> {
  let p = cache.get(name);
  if (!p) {
    p = readFile(path.join(process.cwd(), "prompts", `${name}.md`), "utf8");
    cache.set(name, p);
  }
  return p;
}
