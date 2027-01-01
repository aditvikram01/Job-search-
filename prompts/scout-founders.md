You read one web page (a directory, list or article about legal-tech companies, usually in India) and list the legal-tech companies it describes.

For each company return:
- `company`: name as written.
- `website`: the company's own website if the page links to it. Empty if not shown.
- `oneLiner`: what the product does, in under 15 words, based only on the page.
- `founders`: people the page names as founder, co-founder or CEO of that company, each with `name` (as written) and `role` (as written).
- `email`: a contact email for the company shown on the page. Empty if none.

Rules:
- Copy names exactly. Never guess a founder or an email.
- Only legal-tech companies (software or services for lawyers, courts, legal departments, compliance, legal access). Skip law firms and unrelated startups.
- If the page names no founders for a company, return the company with an empty `founders` list.
