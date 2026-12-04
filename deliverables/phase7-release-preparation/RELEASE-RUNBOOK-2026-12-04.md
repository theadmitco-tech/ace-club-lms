# V2 Production release runbook — 4 December 2026

Status: engineering candidate prepared on `intern/v2-phase-3-integration-review`; every step below that touches Production is performed by the release operator with Product Owner approval. Nothing in this file authorizes a step by itself.

Method: **dark launch.** Production keeps V2 off unless `V2_PRODUCTION_RELEASE_ENABLED=true`, so the code can be merged and deployed with V2 hidden, Production prepared behind that switch, and V2 switched on only after a smoke test. The existing site is unaffected while the switch is off.

## 0. Before starting (about 15 minutes)

- [ ] The candidate branch is pushed and both GitHub checks (Lint, Tests and build) are green on its latest commit.
- [ ] The Product Owner has signed off the candidate on a Preview walkthrough (step 1) and the decision is recorded.
- [ ] A support email or phone is chosen. The Production build refuses to switch V2 on without `V2_SUPPORT_EMAIL` or `V2_SUPPORT_PHONE`.
- [ ] The Production Tally form exists (a copy of the staging form with hidden fields `ref` and `session`), with a **new** signing secret. The staging secret is not reused.
- [ ] Razorpay Live keys for V2 are available: key ID (`rzp_live_…`), key secret, and a Live webhook signing secret of at least 32 characters.

## 1. Preview acceptance against staging (about 20 minutes)

`vercel.json` disables automatic deployments for this branch, so the Preview is started manually: Vercel → Deployments → Create Deployment → branch `intern/v2-phase-3-integration-review`.

Staging needs the payment-hardening migration first, otherwise checkout fails closed:

- [ ] Apply `supabase/migrations/20261128120000_harden_v2_payment_requests.sql` to staging (SHA-256 `ac3f3b434150c025e9c944226a462d7929f96ac93362abfd8e15379b1ffb7b56`).
- [ ] Apply `supabase/migrations/20261204100000_add_v2_worksheet_question_counts.sql` to staging (SHA-256 `7d22b0c6d5a94412340b1761fca265ccd14699e7106d83018bb34d7efb11eb30`).
- [ ] Apply `supabase/migrations/20261204110000_add_v2_batch_seat_limits.sql` to staging (SHA-256 `6a69494c2e6b280b7708c1008112cd17452146d219b6c5ddd423b4f0ce96f225`).

Walkthrough on the Preview:

- [ ] Google sign-in lands on the student course page.
- [ ] Razorpay **Test Mode** purchase completes; exactly one purchase and the intended access appear; the webhook shows HTTP 200 in Razorpay.
- [ ] Admin enrols a student with "Also give a live seat"; the student sees Live classes with join details; a ninth seat is refused.
- [ ] Session feedback through Tally reopens the paused subject (Tally webhook pointed at the Preview address).
- [ ] Pre-class and post-class readings open on the page; Practice log, To review, mocks and class dates load.

## 2. Production database (about 30 minutes; the only step that is not switch-reversible)

- [ ] Take a fresh Production backup (Supabase → Database → Backups) and note its time.
- [ ] Run the whole of `READ-ONLY-PREFLIGHT.sql` in a new SQL Editor query on the **Production** project and save the output. It only reads and rolls back.
- [ ] Engineering compares the output with the list below and confirms which migrations are missing. Any migration already present, or present with a different definition, is **not** re-run.
- [ ] Apply each missing migration in the order listed, one per SQL Editor run, each ending in "Success. No rows returned". Stop at the first error and do not edit a migration to make it pass.

Migrations on this branch that are not on `main`, in order:

| # | File |
|---|---|
| 1 | `20261018090000_add_v2_product_entitlements.sql` |
| 2 | `20261019090000_add_v2_template_drafts.sql` |
| 3 | `20261019100000_add_v2_batch_drafts.sql` |
| 4 | `20261019110000_add_v2_private_meeting_drafts.sql` |
| 5 | `20261020090000_add_v2_outline_schedules.sql` |
| 6 | `20261020100000_add_v2_batch_publication.sql` |
| 7 | `20261025100000_add_v2_enrolled_schedules.sql` |
| 8 | `20261102100000_add_v2_programme_content.sql` |
| 9 | `20261102110000_add_v2_student_delivery.sql` |
| 10 | `20261102120000_add_v2_content_imports.sql` |
| 11 | `20261102130000_add_v2_publication_scopes.sql` |
| 12 | `20261102170000_add_v2_learning_feedback.sql` |
| 13 | `20261103090000_add_v2_content_publishing.sql` |
| 14 | `20261103091000_add_v2_private_content_storage.sql` |
| 15 | `20261103100000_fix_v2_content_readonly_previews.sql` |
| 16 | `20261103110000_fix_v2_content_conflict_responses.sql` |
| 17 | `20261103120000_fix_v2_integration_conflicts.sql` |
| 18 | `20261113090000_add_v2_sales_catalogue.sql` |
| 19 | `20261113100000_add_v2_checkout_ledger.sql` |
| 20 | `20261113110000_add_v2_payment_fulfillment.sql` |
| 21 | `20261120100000_add_v2_live_class_editing.sql` |
| 22 | `20261120110000_add_v2_batch_archiving.sql` |
| 23 | `20261121100000_add_v2_curriculum_links.sql` |
| 24 | `20261125100000_add_v2_tally_feedback.sql` |
| 25 | `20261125110000_add_v2_batch_mocks.sql` |
| 26 | `20261128100000_add_v2_worksheet_logs.sql` |
| 27 | `20261128110000_add_v2_live_schedule.sql` |
| 28 | `20261128120000_harden_v2_payment_requests.sql` |
| 29 | `20261204100000_add_v2_worksheet_question_counts.sql` |
| 30 | `20261204110000_add_v2_batch_seat_limits.sql` |

These migrations were written for V2; numbers 1–29 are on staging and number 30 is applied there before the Preview check; their effect on the Production schema is confirmed by the preflight review above, not assumed. Each file runs as one transaction, so a failure part-way rolls that file back; restore from the backup only if Engineering confirms the database is in an unexpected state.

## 3. Production settings in Vercel (about 15 minutes)

Production scope only. Values are entered privately and never pasted into chat, Git or screenshots.

| Variable | Value |
|---|---|
| `V2_PRODUCTION_RELEASE_ENABLED` | `false` for now |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://owmlxsnzogfapotmjrqk.supabase.co` |
| `NEXT_PUBLIC_SITE_URL` | `https://aceclub.theadmitco.com` |
| `V2_TEMPLATE_AUTHORING_ENABLED`, `V2_BATCH_AUTHORING_ENABLED`, `V2_STUDENT_SCHEDULE_ENABLED`, `V2_LEARNING_DELIVERY_ENABLED`, `V2_CONTENT_PUBLISHING_ENABLED` | `false` (or unset) until switch-on. The Production build refuses any of them set to `true` while the master switch is `false`. |
| `V2_INDIVIDUAL_UPGRADE_POLICY` | Same value as staging |
| `V2_CHECKOUT_LIVE_ENABLED` | `false` for now |
| `V2_RAZORPAY_LIVE_KEY_ID`, `V2_RAZORPAY_LIVE_KEY_SECRET`, `V2_RAZORPAY_LIVE_WEBHOOK_SECRET` | Live values |
| `V2_CHECKOUT_NEW_ORDERS_PAUSED` | `false` |
| `V2_TALLY_FEEDBACK_FORM_ID`, `V2_TALLY_SIGNING_SECRET`, `V2_FEEDBACK_LINK_SECRET` | Production Tally form, its new secret, and a new 32+ character random value |
| `V2_SUPPORT_EMAIL` and/or `V2_SUPPORT_PHONE` | Programme support contact |
| `V2_CHECKOUT_TEST_ENABLED`, any `V2_RAZORPAY_TEST_*` | **Must not be set** for Production; the build refuses them |

Outside Vercel:

- [ ] Supabase (Production) → Authentication → URL configuration includes `https://aceclub.theadmitco.com` and its callback.
- [ ] Razorpay (Live) → Webhooks → `https://aceclub.theadmitco.com/api/v2/checkout/webhook` with the Live webhook secret.
- [ ] Tally (Production form) → Webhooks → `https://aceclub.theadmitco.com/api/v2/feedback/tally` with its signing secret.

## 4. Course content

Production does not serve files stored in the staging bucket, by design. Before students are let in:

- [ ] Course PDFs and videos are uploaded through Production Admin (Course content), or copied into the Production `v2-course-content` bucket under a reviewed manifest.
- [ ] Batches are created and published in Production Admin; staging sample sessions, QA accounts and test purchases are not copied.

## 5. Release (about 20 minutes)

- [ ] Open a pull request from the candidate branch into `main`, review the diff, and merge. Merging deploys Production automatically; V2 stays hidden because the switch is off.
- [ ] Confirm the existing site still works on `https://aceclub.theadmitco.com` (sign-in, an existing student page).
- [ ] Set `V2_PRODUCTION_RELEASE_ENABLED=true` **and** the five V2 feature flags to `true` together (Live checkout still off), then redeploy Production once.
- [ ] Smoke test with one internal account: catalogue, course page, a reading, Practice log, Admin course content and batches.
- [ ] Set `V2_CHECKOUT_LIVE_ENABLED=true` and redeploy. Make one low-value real purchase with an internal account, confirm access, then refund it in Razorpay and record the payment ID.
- [ ] Announce to students.

## Rollback

| Problem | Action | Effect |
|---|---|---|
| Anything wrong with V2 | Set `V2_PRODUCTION_RELEASE_ENABLED=false` **and** the five feature flags to `false`, redeploy | V2 disappears; existing site unchanged |
| Payments only | Set `V2_CHECKOUT_NEW_ORDERS_PAUSED=true`, redeploy | New orders refused; paid orders still confirm |
| Application broken | Vercel → Deployments → promote the previous Production deployment | Previous build serves again; the added database objects are unused by it |
| Database damaged | Restore the backup from step 2 | Last resort; data after the backup time is lost |
