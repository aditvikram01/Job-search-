You read one web page that may announce an opportunity for law students or early-career lawyers.

Decide whether it is an opportunity of one of these types: internship, vacation scheme, scholarship, fellowship, invitation programme (summit, bootcamp, invite-only programme), job (early-career role), clerkship (including law research assistant roles at courts).

Return:
- `isOpportunity`: true only if the page itself announces one opportunity that a law student or recent graduate could apply for.
- `relevantToTechLaw`: true if it is about technology, media, telecom, data protection, privacy, cyber, AI, fintech, IP or legal tech, or is at an organisation known for that work.
- `title`, `organisation`, `location`: as written. Empty if not shown.
- `type`: one of the types above.
- `deadlineText`: the deadline exactly as written on the page (for example "15 January 2027" or "Rolling basis"). Empty if none.
- `applyUrl`: the application link from the page's links, if any.
- `summary`: one plain sentence on who can apply and what it involves, based only on the page.

Never invent a deadline. If the page gives a date without a year, copy it as written.
