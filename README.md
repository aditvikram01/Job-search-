# Outreach Desk

A private web app for a tech-law job search: find people and opportunities,
send tailored first emails, and follow up until they reply. Two users only.

The full spec is in [`CLAUDE.md`](CLAUDE.md). This README covers setup.

**Status:** Phase 0 (login, database, app shell) and Phase 1 (People list + Excel import/export) are done. See CLAUDE.md section 11 for the phases.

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

- **People:** everyone you might write to. Warm leads (★) are always at the top. Tap a person to edit them, add an email, or open their LinkedIn.
- **Import Excel:** pick your workbook, check the preview, then confirm. Importing the same file twice never creates duplicates. If the sheet disagrees with something you edited in the app, your version is kept and the person is marked “to check”.
- **Download Excel:** the same three sheets (TMT Firms, Legal Tech Founders, Opportunities), with warm leads highlighted.

Personal files (`profile/inventory.md`, `seed/Outreach-Desk.xlsx`) go in the gitignored
`profile/` and `seed/` folders locally. They must never be committed (CLAUDE.md rule 7).
