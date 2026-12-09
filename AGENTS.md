# AGENTS.md: ImHereTravels admin

Rules for coding agents (Codex, Claude Code and others) working in this repo.
Read the whole file before changing code. When in doubt, stop and ask in the PR
rather than guess: this app handles real bookings and real money.

## What this is

Staff admin and booking backend for imheretravels.com: bookings sheet,
payments (Stripe), late fees, cancellations and refunds, email templates,
tour packages, reviews, reports. Public routes under `client/src/app/api/public/*`
and `/reservation-booking-form` serve customers.

- App: `client/`, Next.js 16 (App Router, `next dev --webpack`), React 19,
  Tailwind **v3** (JS config, unlike www which is v4), Firebase Admin + client SDK.
- Cloud Functions: `client/functions/` (Node 22, TypeScript), separate npm project.
- Firestore rules and indexes: `client/firestore.rules`, `client/firestore.indexes.json`.
- Migrations: `client/migrations/NNN-*.ts`, run with `tsx`.

## Commands (run from `client/`)

```bash
npm ci
npm run build          # must pass before you open a PR
npm test               # vitest; must pass
npm run lint
npm run test:rules     # Firestore rules tests (needs the Firebase emulator)
cd functions && npm ci && npm run build   # if you touched functions/
```

## Deploys: read this

- **Merging to `main` deploys the web app to production** (Vercel, via
  `.github/workflows/deploy-vercel.yml`). There is no staging step. Keep PRs
  small, building and tested.
- **Cloud Functions, Firestore rules and migrations are NOT deployed by CI.**
  A human runs them. Never run `firebase deploy`, a migration or a script with
  `--production`/`--prod`. If your change needs one, say so in the PR
  description with the exact command (always `-P dev` first).
- `client/.firebaserc` default is the PROD project `imheretravels-a3f81`. A bare
  `firebase deploy` hits production; always pass `-P dev` (`imheretravels-dev`).
- Never commit `.env*`, `client/keys/`, service account JSON or `rollback-*.json`.

## Rules that have caused real incidents

**Money**
- All finance math lives in `client/src/lib/finance/booking-finance.ts` (pure, tested).
  Never compute revenue, refunds or balances inside a component; add a function there
  with a test. Net Revenue (Gross − Refunded) is the headline figure.
- Paid late fees are **never refunded** on cancellation, and the 10% admin fee is
  not charged on them. Full Payment refund base is Paid − reservation fee.
- Paid add-ons are refunded under the same tier as the booking (T&C §12).

**Late fees**
- Policy lives in `client/src/lib/late-fee-policy.ts`, mirrored in
  `client/functions/src/late-fee-policy.ts`. **Change both together.**
- A fee applies only when today ≥ the term's due date + grace days (2 days for
  bookings reserved from 24 Sep 2026, else 3), the term is unpaid, and it is due on
  or after `config/late-fees.chargeDueFrom`. Don't bypass these guards.
- The `p{N}-late-fees-penalty` columns are read-only by design; staff use the
  Waive button. Don't make them editable.
- "On Hold" bookings are skipped by late fees, reminders and elapse jobs.

**Email templates**
- Live templates are in **Firestore `emailTemplates/<docId>`**, not in
  `client/functions/emails/*.html` (those are stale dev copies that have drifted).
  Editing a repo HTML file changes nothing in production.
- Ship template changes as a migration that reads the live content and patches it
  surgically, anchored on markers, idempotent, and throws if an anchor is missing
  (see `migrations/070-reservation-confirmed-template.ts`). Never overwrite a
  template's `content` with a repo file.

**Reviews**
- `client/src/components/reviews/public/` are copies of the www review components.
  Don't hand-edit them; put admin behaviour in the wrappers. After a www review UI
  change, run `npm run check:reviews-ui`.
- TourRadar sync: never weaken `complete = total > 0 && reviews.length >= total` in
  `functions/src/tourradar-reviews-fetch.ts`. The prune depends on it.

**Payments**
- Stripe is the only provider; Revolut was removed. Don't reintroduce it.
- The Stripe webhook must stay retry-safe (idempotent on the payment id).

## Analytics

GTM container `GTM-K29G5GPR` is shared with www and loads on the reservation form.
The form pushes `reservation_confirmed` (with `payment_id`, `value`, `currency: GBP`).
Don't rename dataLayer events or URLs under `/reservation-booking-form`: Meta ads
conversions depend on them. Production builds fail on purpose without
`NEXT_PUBLIC_GTM_ID` (`next.config.ts`).

## PRs

- One concern per PR. Describe what changed, why, how you tested it, and any
  manual step a human must run (functions deploy, migration, rules deploy).
- Never change Firestore data from a PR or a test. Tests run against mocks or the
  emulator, never a real project.
