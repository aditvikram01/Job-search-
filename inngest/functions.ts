import { getDb } from "@/lib/db";
import { createRuns, runUnit, unitsFor } from "@/lib/pipelines/run";
import { inngest, type RunRequested } from "./client";

/**
 * One discovery run. Each unit (a firm, the founders search, one opportunity
 * source) is its own step: retried on its own and never repeated once done.
 * All side effects happen inside steps, because Inngest replays the function
 * body for every new step.
 */
export const discoveryRun = inngest.createFunction(
  {
    id: "discovery-run",
    triggers: [{ event: "discovery/run.requested" }],
    concurrency: { limit: 2 },
    retries: 2,
  },
  async ({ event, step }) => {
    const data = event.data as RunRequested;
    const units = await step.run("plan", () => unitsFor(data.kind, data.orgId));
    for (const [i, unit] of units.entries()) {
      await step.run(`unit ${i} ${unit.kind}`, () => runUnit(data.runId, unit));
    }
  },
);

async function schedule(kind: RunRequested["kind"]) {
  const runs = await createRuns(getDb(), kind, "schedule");
  if (runs.length) {
    await inngest.send(runs.map((r) => ({ name: "discovery/run.requested", data: r satisfies RunRequested })));
  }
  return runs.length;
}

// Section 6.1: people weekly, opportunities daily. Times in IST, off the hour.
export const weeklyFirms = inngest.createFunction(
  { id: "weekly-firms", triggers: [{ cron: "TZ=Asia/Kolkata 17 6 * * 1" }] },
  async ({ step }) => step.run("queue firms", () => schedule("firms")),
);

export const weeklyFounders = inngest.createFunction(
  { id: "weekly-founders", triggers: [{ cron: "TZ=Asia/Kolkata 47 6 * * 1" }] },
  async ({ step }) => step.run("queue founders", () => schedule("founders")),
);

export const dailyOpportunities = inngest.createFunction(
  { id: "daily-opportunities", triggers: [{ cron: "TZ=Asia/Kolkata 13 7 * * *" }] },
  async ({ step }) => step.run("queue opportunities", () => schedule("opportunities")),
);

export const functions = [discoveryRun, weeklyFirms, weeklyFounders, dailyOpportunities];
