# Runtime prompts

Each file is the system prompt for one pipeline stage (CLAUDE.md section 9).
The output shape is a zod schema next to the code that calls it, in
`lib/pipelines/`. Code then checks the model's answer against the page: names,
emails and quotes that don't appear literally on the page are dropped.

| File | Used by | Tier |
|---|---|---|
| `scout-people.md` | 1a, firm team pages | fast |
| `enricher.md` | 1a/1b, one person's profile page | fast |
| `scout-founders.md` | 1b, directories and articles | fast |
| `scout-opportunity.md` | 1c, one listing page | fast |
| `fit-scorer.md` | strict 1 to 5 fit of an opportunity against the inventory | fast |
| `match-scorer.md` | how close a person's work is to her past projects (adjacency) | fast |
| `writer.md` | the tailored paragraph and subject of a first email or follow-up | draft |
| `critic.md` | checks that paragraph against the inventory items it cites; fails closed | draft |

`verifier` and `warm-matcher` are deterministic code, not prompts:
`lib/pipelines/verify.ts` and `lib/profile/inventory.ts`.
The greeting, CV line, sign-off, signature and opt-out line are added by code
(`lib/outreach/writer.ts`), never by the model.
