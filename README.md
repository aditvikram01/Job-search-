# Outreach Desk

A private web app for a tech-law job search: find people and opportunities,
send tailored first emails, and follow up until they reply. Two users only.

The full spec is in [`CLAUDE.md`](CLAUDE.md). This README covers setup.

**Status:** Phases 0 to 2 are done: login, the People list with Excel import/export, and discovery (Find). See CLAUDE.md section 11 for the phases.

## Deploy to Vercel (about 20 minutes, all free tiers)

### 1. Database: Neon
The project already exists: **Rasleen job search** (`cool-fog-03603433`), with all tables created.

1. In the [Neon console](https://console.neon.tech), open the project and click **Connect**.
2. Copy both connection strings from **Connect**: the **pooled** one (host contains `-pooler`) is `DATABASE_URL`, the **direct** one is `DATABASE_URL_UNPOOLED`.
3. Create the tables from your machine (run again after pulling new migrations):
   ```bash
   npm install
   DATABASE_URL_UNPOOLED="postgres://..." npm run db:migrate
   ```

### 2. Google login: Google Cloud
1. At [console.cloud.google.com](https://console.cloud.google.com), create a project called "Outreach Desk".
2. **APIs & Services → OAuth consent screen:** choose External, fill in the app name and your email, and add both of your emails as test users.
3. **Credentials → Create credentials → OAuth client ID → Web application.**
   - Authorised JavaScript origins: `https://<your-app>.vercel.app` and `http://localhost:3000`
   - Authorised redirect URIs:
     - `https://<your-app>.vercel.app/api/auth/callback/google`
     - `http://localhost:3000/api/auth/callback/google`
4. Copy the client ID and secret. These are `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.

Phase 3 adds the Gmail scopes and the "In production" publishing step (CLAUDE.md section 7). Login alone needs neither.

### 3. Vercel
1. **Add New → Project**, then import this GitHub repo. The framework is detected as Next.js.
2. Add the Phase 0 variables from [`.env.example`](.env.example) under **Environment Variables**:
   `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ALLOWED_EMAILS`, `TOKEN_ENCRYPTION_KEY`.
   Generate the two secrets with `openssl rand -base64 32`.
3. Deploy, then put the real Vercel URL into the Google redirect URIs from step 2.
4. Open the app, sign in, and go to **Settings → System check**. Everything under "System check" should be green.

**Phase 0 is done when** both of you can sign in and any other Google account gets "This app is private".

### 4. Discovery (Find page)
All free tiers except a little OpenAI usage.
1. **Web search:** make a free account with [Tavily](https://tavily.com) (or Brave Search API / Exa) and set `SEARCH_PROVIDER` and `SEARCH_API_KEY`.
2. **AI:** set `OPENAI_API_KEY`, and `LLM_MODEL_FAST` to a small, cheap model from OpenAI's model list. For the budget cap, also set `LLM_PRICE_INPUT_PER_MTOK` and `LLM_PRICE_OUTPUT_PER_MTOK` from OpenAI's pricing page.
3. **Background jobs:** in Vercel, add the **Inngest** integration from the Marketplace. It sets `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` and syncs `/api/inngest`. Weekly firm and founder searches and the daily opportunities check then run on their own.
4. Optional: `HUNTER_API_KEY` (free tier) for partners' and warm leads' emails, `JINA_API_KEY` for script-heavy sites.
5. Open **Find**, tap **Add suggested firms**, then **Find people** on one firm to try it.

## Every key, by step

| When | Key | Where it comes from | Cost |
|---|---|---|---|
| Now (login + database) | `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | Neon console → project → Connect (pooled and direct) | Free |
| Now | `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Google Cloud → Credentials → OAuth client ID (Web) | Free |
| Now | `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY` | Generate: `openssl rand -base64 32` (one each) | Free |
| Now | `ALLOWED_EMAILS` | Your Gmail and hers, comma-separated | — |
| Now (Find, scores) | `OPENAI_API_KEY`, `LLM_MODEL_FAST` | platform.openai.com; a small, cheap model name | A few $/month |
| Now | `SEARCH_PROVIDER`, `SEARCH_API_KEY` | tavily.com (or Brave / Exa) | Free tier |
| Now | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Vercel Marketplace → Inngest (set automatically) | Free tier |
| Optional | `LLM_PRICE_INPUT_PER_MTOK`, `LLM_PRICE_OUTPUT_PER_MTOK` | OpenAI pricing page; turns on the monthly cap | — |
| Optional | `APP_URL` | Your app's URL, for links in the sheets | — |
| Step 2 (drafts) | `LLM_MODEL_DRAFT` | A stronger OpenAI model name, for writing | A few $/month |
| Step 2 | none new | Her CV is uploaded in Settings and stored in the database. In Google Cloud: enable the Gmail API, add the `gmail.compose` scope, and add the redirect URI `https://<your-app>/api/gmail/callback` | Free |
| Step 3 (wider search) | `APOLLO_API_KEY` | apollo.io → Settings → API | Credits per email |
| Step 3 | `FIRECRAWL_API_KEY` | firecrawl.dev | Free credits, then paid |
| Step 3 | `TINYFISH_API_KEY` | TinyFish | Free credits, then paid |
| Step 3 | `JOBSPY_INGEST_TOKEN` | Generate; also saved as a GitHub Actions secret | Free |

## Local development

```bash
cp .env.example .env.local   # fill in the Phase 0 values
npm install
npm run dev                  # http://localhost:3000
npm run check                # typecheck + lint + unit tests
```

Any local Postgres works for development (`DATABASE_URL=postgres://user:pass@localhost:5432/outreach`).
The import tests run against a real database when you point them at an empty one:

```bash
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/outreach_test npm test
```

## Using it (for Rasleen)

- **People:** a sheet with Name, Position, Email, Company, Team and work, Status and Action. People whose work is closest to her own projects come first (each with the reason and the CV items it rests on); “Warm leads first” switches the order. Change Status straight from the sheet. Tap a name to edit, add an email or open LinkedIn.
- **Google Sheets:** Settings → “Open the sheet in Google Sheets” gives a formula to paste into a sheet; it stays up to date. Reset or turn it off any time.
- **Import Excel:** pick your workbook, check the preview, then confirm. Importing the same file twice never creates duplicates. If the sheet disagrees with something you edited in the app, your version is kept and the person is marked “to check”.
- **Find:** searches firm websites, legal-tech directories and job boards. Emails are only ever ones printed on a public page (“Found on a public page”) or guessed from the firm's confirmed pattern (“Guessed”, which can only become a draft). LinkedIn links come from search results; the app never opens LinkedIn.
- **Opportunities:** each one is scored 1 to 5 against her experience, strictly: 4.5 and up “Apply now”, under 3 “Skip”, with the biggest gap and the CV items the score rests on. “Best fit first” and “Worth applying (3+)” sort and filter. Scores refresh when her experience list changes.
- **Settings → Her experience:** paste the inventory once. People in its “worked with” table are marked as warm leads, here and in every search.
- **Download Excel:** the same three sheets (TMT Firms, Legal Tech Founders, Opportunities), with warm leads highlighted.

Personal files (`profile/inventory.md`, `seed/Outreach-Desk.xlsx`) go in the gitignored
`profile/` and `seed/` folders locally. They must never be committed (CLAUDE.md rule 7).
