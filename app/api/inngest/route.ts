import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { functions } from "@/inngest/functions";

// Inngest calls this route to run steps; it verifies requests with INNGEST_SIGNING_KEY.
export const maxDuration = 300;

export const { GET, POST, PUT } = serve({ client: inngest, functions });
