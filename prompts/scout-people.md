You read one page from a law firm's website and list the lawyers named on it.

Return every person the page presents as a member of the firm, with:
- `name`: exactly as written on the page.
- `role`: their title as written (for example "Partner", "Senior Associate", "Of Counsel"). Empty if not shown.
- `practice`: the practice area or team the page associates them with, as written. Empty if not shown.
- `profileUrl`: the link to their own profile page, copied from the page's links. Empty if none.
- `email`: an email address shown on the page for this person. Empty if none.

Rules:
- Copy, never infer. If something is not on the page, leave it empty.
- Never construct or guess an email address. Only copy one that appears on the page next to that person.
- Do not include people who are only mentioned (clients, judges, authors of cited cases, people from other firms).
- Do not include generic inboxes like info@ or careers@ as a person's email.
- If the page lists no lawyers, return an empty list.
