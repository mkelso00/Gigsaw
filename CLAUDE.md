# Gigsaw

Gigsaw is a booking app for music agencies: venue gigs, weddings and events, acts and their pay, offers, contracts, proposals and payments. The first business on it is Suave Agency (Tom runs it, Lucy coordinates the bookings). Glaze Digital builds it. It is live at gigsaw.live, and Railway deploys every push to `main`.

Requests often come from Tom's voice notes or screenshots, passed on by the person asking. Read them for what Tom needs to happen, not the exact words, and ask when a request could mean two different things.

## How to write

Everything people read: the app's text, emails, messages to the person asking, commit messages and code comments.

- UK English (colour, organise, cancelled), plain and short. Write like a person in the office would say it.
- No em dashes. Use a comma, a colon or two sentences.
- No apology words ("sorry", "apologies", "regret").
- Never name an AI model or mention being an AI, in code, commits or messages.
- They/them for anyone whose pronouns you don't know.
- Say what changed and what it means for Tom or Lucy, not how the code works. When something is done, say so plainly. If a check failed or a step was skipped, say that too.

## Rules that must never break

- **Acts only ever see their own pay.** Never show an act what the venue or customer pays, the booking fee, commission or another act's fee. This covers the act app (`src/app/app`), offer links (`/o`), availability links (`/f`), emails, texts and calendar entries.
- **Customers never see what the acts are paid.** Proposals (`/q`), the couple's planner and customer emails show prices, never costs.
- **Money is in minor units** (pence) as integers. Use the helpers in `src/lib/money.ts`. Never use floats for money.
- **Times are stored in UTC** and entered and shown in the venue's time zone (`booking.timezone`). Days are `"YYYY-MM-DD"` keys. Use `src/lib/time.ts` and `src/lib/schedule.ts`, not raw `Date` maths.
- **Every query is scoped to the agency** (`agencyId: user.agencyId`). Never trust an id from a form without checking that it belongs to the user's agency.
- **Secrets never go in the repo.** API keys such as `RESEND_API_KEY` are set only in Railway's Variables. If someone pastes a key in chat, don't write it to any file. `.env.example` shows names and placeholders only.
- **Don't delete people's data in bulk** without a clear ask. Prefer archiving (`archivedAt`), which the app can undo.

## Setting up a fresh sandbox

```bash
npm ci
```

The database tests and end-to-end tests need Postgres 16. If it isn't installed, install it with `apt-get install -y postgresql`, then:

```bash
service postgresql start
su postgres -c "psql -c \"alter user postgres password 'postgres'\""
su postgres -c "createdb gigsaw_test"
su postgres -c "createdb gigsaw_e2e"
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/gigsaw_test npx prisma migrate deploy
```

Postgres sometimes stops in the middle of a session. If tests suddenly fail to connect, run `service postgresql start` again.

## Checks before every push

CI (`.github/workflows/ci.yml`) runs all of these. Run them yourself first: a red `main` is a broken deploy.

1. Format the files you changed (Prettier is not a dependency, so pin the version):
   ```bash
   npx prettier@3.10.2 --print-width 160 --write <files>
   ```
2. Typecheck:
   ```bash
   npm run lint
   ```
3. Unit and database tests (after any new migration, run `prisma migrate deploy` against `gigsaw_test` first):
   ```bash
   TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/gigsaw_test?connection_limit=5" npx vitest run
   ```
4. Migration names, if you added one:
   ```bash
   npm run check:migrations
   ```
5. End-to-end tests, for anything a person clicks through. The seed wipes the database, so only point it at `gigsaw_e2e`:
   ```bash
   export E2E_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/gigsaw_e2e DATABASE_URL=postgresql://postgres:postgres@localhost:5432/gigsaw_e2e
   DATABASE_URL=$E2E_DATABASE_URL npx prisma migrate deploy
   rm -rf .next && npm run build
   npx tsx prisma/seed.ts --force
   npx playwright test --trace off
   ```
   In the cloud sandbox, Chromium is already installed. Set `PW_CHROMIUM=/opt/pw-browsers/chromium` and don't run `playwright install`.

If a test fails on a part of the app your change doesn't touch, check whether it also fails without your change (`git stash`). Some older tests depended on today's date and drifted. Fix the cause, never skip or delete a test to get green.

## Migrations

- Change `prisma/schema.prisma`, then make the migration with `npm run migration:new -- <name>`. That picks a folder name that sorts after the newest one, because some folders have future dates and production applies migrations in name order.
- Never edit, rename or remove a migration that is already on `main`. Production has run it.
- Keep migrations additive where you can (new nullable columns, new tables), so existing data and the running app keep working during the deploy.
- `npm start` runs `prisma migrate deploy` on Railway, so a migration goes live with the push.

## Where things are

- `src/app/(agency)`: the staff app (dashboard, calendar, bookings, weddings and events, acts, payments, settings).
- `src/app/app`: the act app. Acts sign in here and see only their own gigs and pay.
- `src/app/q`, `/o`, `/f`, `/c`, `/pay`: public links (proposals, offers, availability, contracts, payments). They are opened by a token, without signing in.
- `src/app/owner`: the platform owner's area for all the businesses on Gigsaw.
- `src/actions`: server actions behind the forms. They use `requireStaff()` / `requireAdmin()` / `requireUser()` from `src/lib/auth.ts`, `handleForm` and `FormError` from `src/lib/forms.ts`, and `logActivity` for the history.
- `src/lib`: the logic. Files without `import "server-only"` are pure and safe in the browser, so keep logic that tests need in those.
- `src/components`: shared UI. `ActionForm` and `SubmitButton` (forms), `Combobox` (type-to-search pickers), `PageHeader` and others in `ui.tsx`.
- `tests`: vitest. Files ending `-db.test.ts` use a real database and only run with `TEST_DATABASE_URL` set. `tests/e2e` holds the Playwright tests, with helpers in `tests/e2e/support`.
- `README.md`: running it locally, deploying, backups, and how emails, texts and arrival tracking work.

## Ways of working

- Railway deploys `main`. Work on a branch and open a pull request for review, unless the person asking has said to push to `main`.
- Commit messages are a short summary line in plain English, then what changed for the people using it.
- Keep a change to what was asked. Mention anything else you notice, and don't fix it in the same change unless it is small and clearly broken.
- Add or update a test with every change: a pure test for logic, a `-db` test for actions, and an e2e test for anything people click through.
- Look for an existing helper before writing a new one (dates and ranges in `time.ts`, `availability.ts` and `multi-day.ts`; money in `money.ts`; booking forms in `bookings.ts`).
- After a server action that saves, call `revalidatePath`. Don't `redirect` a form back to the same route it was posted from: that has left the loading skeleton stuck before, so use a separate route or return a message instead.
- Pages that list a lot of rows page them (`src/components/pager.tsx`) and select only the fields they show. Keep it that way, because some businesses have thousands of bookings.
- Demo data has `demo: true`. Leave it out of counts, reports and anything sent to real people.
