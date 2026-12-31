import { Inngest } from "inngest";

/** Background jobs (CLAUDE.md section 4). Keys: INNGEST_EVENT_KEY, INNGEST_SIGNING_KEY. */
export const inngest = new Inngest({ id: "outreach-desk" });

export type RunRequested = {
  runId: string;
  kind: "firms" | "founders" | "opportunities";
  orgId?: string;
};
