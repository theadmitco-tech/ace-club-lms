# V2 Production release — operator handoff (4 December 2026)

For the release operator (the account owner) and the coding agent assisting them. Follow the steps in order. Each step lists what success looks like and when to stop. Engineering is on the call; stop and ask whenever a result differs from what is written here.

## 0. Ground rules

1. **Secrets never leave their dashboard or terminal.** Do not paste passwords, API secrets, signing secrets or connection strings into chat, Git, files in the repository, screenshots or command arguments. Read them with `read -rs` and pipe them; never `echo` them.
2. **No database migration before the backup file exists** (step 2).
3. **Stop at the first error** in any step and report the message (with secrets removed). Do not edit a migration, retry with changes, skip a step, or force anything (`--force`, `git push -f`, re-running migrations already present).
4. **Do not merge PR #29** (`codex/admin-enrollment-shared-library`). It is a later release and needs staging acceptance first.
5. Merging into `main` deploys Production. V2 stays hidden at merge because the master switch is off; that is intended.

## 1. Facts

| Item | Value |
|---|---|
| Repository | `theadmitco-tech/ace-club-lms` |
| Release branch | `intern/v2-phase-3-integration-review` (merge its tip; Engineering confirms the SHA on the call) |
| Target branch | `main` (deploys Production on merge) |
| Production site | `https://aceclub.theadmitco.com` |
| Production Supabase project | `owmlxsnzogfapotmjrqk` (Tokyo, `ap-northeast-1`) |
| Production database host (session pooler) | `aws-1-ap-northeast-1.pooler.supabase.com:5432`, user `postgres.owmlxsnzogfapotmjrqk`, database `postgres` |
| Staging Supabase project | `eyphkkginlgoaxflauog` (never used by Production) |
| Vercel project | `ace-club-lms` |
| Release files | `deliverables/phase7-release-preparation/` on the release branch |

Tools on the operator's machine: `git`, `psql` and `pg_dump` (PostgreSQL 15 or newer), `openssl`. Optional: GitHub CLI `gh`, Vercel CLI (`npx vercel@latest`).

## 2. Get the release files

```bash
git clone https://github.com/theadmitco-tech/ace-club-lms.git ace-club-release   # skip if already cloned
cd ace-club-release
git fetch origin
git checkout intern/v2-phase-3-integration-review
git pull --ff-only
git log --oneline -1          # read this SHA out to Engineering
ls supabase/migrations/ | tail -3
```

Success: the last migration listed is `20261204110000_add_v2_batch_seat_limits.sql`.

## 3. Back up the Production database (required before step 5)

The Free plan has no restorable dashboard backups, so take one locally. It contains student names and emails: keep it private and out of the repository.

```bash
read -rsp "Production database password: " PGPASSWORD; echo; export PGPASSWORD
export PROD_DB="postgresql://postgres.owmlxsnzogfapotmjrqk@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres"
pg_dump "$PROD_DB" --format=custom --no-owner --file ~/prod-backup-2026-12-04.dump
ls -lh ~/prod-backup-2026-12-04.dump
pg_restore --list ~/prod-backup-2026-12-04.dump | head -5
```

Success: the file exists, is larger than a few hundred KB, and `pg_restore --list` prints a table of contents without errors. Keep `PGPASSWORD` and `PROD_DB` set in this terminal for steps 4–6.

Stop if: `pg_dump` reports a server version mismatch (install PostgreSQL 17 client tools), authentication fails, or the file is empty.

## 4. Check which release migrations Production already has (read-only)

```bash
psql "$PROD_DB" -v ON_ERROR_STOP=1 -X -f deliverables/phase7-release-preparation/MIGRATION-PRESENCE-CHECK.sql
```

The SQL Editor works too: Production project → SQL Editor → New query → paste the file → Run.

It lists all 30 migrations with `PRESENT`, `missing` or `with neighbours` (number 29 also shows `safe to re-run`), and one decision for the whole list:

Migration 29 (`20261204100000_add_v2_worksheet_question_counts.sql`) was applied to Production early, on 4 December, and is expected to show `PRESENT (safe to re-run)`. It replaces only its own functions and adds its one row only when absent, so running it again in step 5 is harmless and does not change the decision.

| Decision column says | Action |
|---|---|
| `All markers missing: apply all 30 in order.` | Continue to step 5. |
| `All markers present: nothing to apply.` | Skip step 5. |
| `Mixed: stop and send this output to Engineering.` | **Stop.** Send the output. Engineering names the exact files to run. |

Also run the broader metadata preflight and keep its output for the record (read-only). It covers the first 20 migrations and table permissions; the presence check above is what decides step 5:

```bash
psql "$PROD_DB" -X -A -t -f deliverables/phase7-release-preparation/READ-ONLY-PREFLIGHT.sql > ~/prod-preflight.json
```

## 5. Apply the release migrations (only after steps 3 and 4)

Each file is a single transaction: a failure rolls that file back and the loop stops.

```bash
for f in \
  20261018090000_add_v2_product_entitlements.sql \
  20261019090000_add_v2_template_drafts.sql \
  20261019100000_add_v2_batch_drafts.sql \
  20261019110000_add_v2_private_meeting_drafts.sql \
  20261020090000_add_v2_outline_schedules.sql \
  20261020100000_add_v2_batch_publication.sql \
  20261025100000_add_v2_enrolled_schedules.sql \
  20261102100000_add_v2_programme_content.sql \
  20261102110000_add_v2_student_delivery.sql \
  20261102120000_add_v2_content_imports.sql \
  20261102130000_add_v2_publication_scopes.sql \
  20261102170000_add_v2_learning_feedback.sql \
  20261103090000_add_v2_content_publishing.sql \
  20261103091000_add_v2_private_content_storage.sql \
  20261103100000_fix_v2_content_readonly_previews.sql \
  20261103110000_fix_v2_content_conflict_responses.sql \
  20261103120000_fix_v2_integration_conflicts.sql \
  20261113090000_add_v2_sales_catalogue.sql \
  20261113100000_add_v2_checkout_ledger.sql \
  20261113110000_add_v2_payment_fulfillment.sql \
  20261120100000_add_v2_live_class_editing.sql \
  20261120110000_add_v2_batch_archiving.sql \
  20261121100000_add_v2_curriculum_links.sql \
  20261125100000_add_v2_tally_feedback.sql \
  20261125110000_add_v2_batch_mocks.sql \
  20261128100000_add_v2_worksheet_logs.sql \
  20261128110000_add_v2_live_schedule.sql \
  20261128120000_harden_v2_payment_requests.sql \
  20261204100000_add_v2_worksheet_question_counts.sql \
  20261204110000_add_v2_batch_seat_limits.sql
do
  echo "== $f"
  psql "$PROD_DB" -v ON_ERROR_STOP=1 -X -q -f "supabase/migrations/$f" || { echo "STOPPED at $f"; break; }
done
```

Success: 30 `==` lines and no `STOPPED`. Then run step 4's presence check again; it must say `All markers present: nothing to apply.`

Stop if: any file stops. Send Engineering the file name and the error text. Do not re-run earlier files. Restore from the step 3 backup only if Engineering confirms the database is in an unexpected state.

When finished: `unset PGPASSWORD PROD_DB`.

## 6. Production settings in Vercel

Vercel → `ace-club-lms` → Settings → Environment Variables. Scope each to **Production** only unless stated. Mark secrets as **Sensitive**.

**Important:** the Production build refuses any V2 feature flag set to `true` while `V2_PRODUCTION_RELEASE_ENABLED` is `false`. Before the merge, keep all of the following `false` (or unset). They are switched on together in step 10.

| Key | Value before merge | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://owmlxsnzogfapotmjrqk.supabase.co` | Usually already set; must match exactly |
| `NEXT_PUBLIC_SITE_URL` | `https://aceclub.theadmitco.com` | Exactly this, no trailing path |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Production project keys | Usually already set |
| `V2_PRODUCTION_RELEASE_ENABLED` | `false` | `true` in step 10 |
| `V2_TEMPLATE_AUTHORING_ENABLED` | `false` | `true` in step 10 |
| `V2_BATCH_AUTHORING_ENABLED` | `false` | `true` in step 10 |
| `V2_STUDENT_SCHEDULE_ENABLED` | `false` | `true` in step 10 |
| `V2_LEARNING_DELIVERY_ENABLED` | `false` | `true` in step 10 |
| `V2_CONTENT_PUBLISHING_ENABLED` | `false` | `true` in step 10 |
| `V2_INDIVIDUAL_UPGRADE_POLICY` | Copy the Preview value | |
| `V2_CHECKOUT_LIVE_ENABLED` | `false` | `true` in step 12 |
| `V2_CHECKOUT_NEW_ORDERS_PAUSED` | `false` | Emergency pause switch |
| `V2_RAZORPAY_LIVE_KEY_ID` | `rzp_live_…` from step 8 | Production only |
| `V2_RAZORPAY_LIVE_KEY_SECRET` | From step 8 | Sensitive |
| `V2_RAZORPAY_LIVE_WEBHOOK_SECRET` | From step 8 (32+ characters) | Sensitive |
| `V2_TALLY_FEEDBACK_FORM_ID` | `zEYLZR` | **Production and Preview** |
| `V2_TALLY_SIGNING_SECRET` | The signing secret set on the Tally webhook (shared privately by Engineering) | **Production and Preview**, Sensitive |
| `V2_FEEDBACK_LINK_SECRET` | `openssl rand -hex 32` (new value) | **Production and Preview**, Sensitive |
| `V2_SUPPORT_EMAIL` and/or `V2_SUPPORT_PHONE` | Programme support contact | **Required** once V2 is switched on; the build refuses a release without one |

Must **not** exist for Production: `V2_CHECKOUT_TEST_ENABLED` or any `V2_RAZORPAY_TEST_*` (the build refuses them). Preview must **not** have any `V2_RAZORPAY_LIVE_*`, `V2_PRODUCTION_RELEASE_ENABLED=true` or the Production site URL.

CLI alternative (values are read silently and piped, never typed as arguments):

```bash
npx vercel@latest link --project ace-club-lms
set_env() { read -rsp "$1 value: " v; echo; printf '%s' "$v" | npx vercel@latest env add "$1" "$2"; unset v; }
set_env V2_PRODUCTION_RELEASE_ENABLED production      # enter: false
set_env V2_TALLY_FEEDBACK_FORM_ID production          # enter: zEYLZR
set_env V2_TALLY_FEEDBACK_FORM_ID preview             # enter: zEYLZR
# …repeat for each row above
npx vercel@latest env ls production                   # names only; confirm the list
```

## 7. Supabase sign-in redirects

Production project → Authentication → URL Configuration:

- Site URL: `https://aceclub.theadmitco.com`
- Redirect URLs include: `https://aceclub.theadmitco.com/**`

## 8. Razorpay Live

Razorpay Dashboard in **Live** mode:

1. Account & Settings → API Keys → generate a key for V2. Put the key ID and secret straight into Vercel (step 6).
2. Webhooks → Add New Webhook:
   - URL: `https://aceclub.theadmitco.com/api/v2/checkout/webhook`
   - Secret: `openssl rand -hex 24` (also into Vercel as `V2_RAZORPAY_LIVE_WEBHOOK_SECRET`)
   - Active events: `payment.captured`, `payment.failed`, `order.paid`

## 9. Merge into `main`

```bash
gh pr create --base main --head intern/v2-phase-3-integration-review \
  --title "Release V2 course platform (dark launch)" \
  --body-file deliverables/phase7-release-preparation/PR-DESCRIPTION-2026-12-04.md
```

Or open the pull request on GitHub with that file's text as the description. Wait for both checks (**Lint**, **Tests and build**) to pass, then merge.

Vercel then builds Production. Success: the deployment is **Ready** and the existing site at `https://aceclub.theadmitco.com` still works (sign in, open an existing student page). V2 pages are not visible yet.

Stop if the Production build fails. The build log's first lines name the problem without printing values, for example:

| Build message | Fix |
|---|---|
| `V2 feature flags require V2_PRODUCTION_RELEASE_ENABLED=true in Production` | A feature flag is `true`; set it to `false` until step 10 |
| `NEXT_PUBLIC_SITE_URL must be https://aceclub.theadmitco.com` | Correct the site URL exactly |
| `NEXT_PUBLIC_SUPABASE_URL targets the wrong Supabase project` | Use the Production project URL |
| `V2 Test Mode checkout and its credentials are excluded from Production` | Remove `V2_CHECKOUT_TEST_ENABLED` / `V2_RAZORPAY_TEST_*` from Production |
| `Missing required production environment variables: …` | Add the named variables |
| `Releasing V2 in Production requires V2_SUPPORT_EMAIL or V2_SUPPORT_PHONE` | Add a support contact (appears in step 10, when the master switch turns on) |

Then: Deployments → the failed one → Redeploy.

## 10. Switch V2 on (Live checkout still off)

1. Set to `true` **together**: `V2_PRODUCTION_RELEASE_ENABLED`, `V2_TEMPLATE_AUTHORING_ENABLED`, `V2_BATCH_AUTHORING_ENABLED`, `V2_STUDENT_SCHEDULE_ENABLED`, `V2_LEARNING_DELIVERY_ENABLED`, `V2_CONTENT_PUBLISHING_ENABLED`.
2. Deployments → latest Production → Redeploy.
3. Smoke test with one internal Admin and one internal student account:
   - Admin → Course content, Batches, Students and Payments each open without an error.
   - Student → Explore courses shows prices; a purchase button says checkout is not open yet (Live checkout is off).
   - Help shows the support contact.

Stop if any page shows an error. Rollback: set the six values back to `false` and redeploy.

## 11. Course content and batches

Production never serves files stored in staging. In Production Admin:

1. Course content → upload course PDFs and videos (Free plan file storage is 1 GB per project; report early if the files are larger).
2. Set the **Number of questions** on each worksheet.
3. Create and publish batches. Set each live batch's number of live seats on its Students page (eight unless changed). Do not copy staging sample sessions, QA accounts or test purchases.

## 12. Live checkout

1. Set `V2_CHECKOUT_LIVE_ENABLED=true` and redeploy.
2. With an internal account, buy the lowest-priced option with a real card or UPI.
3. Success: access appears in My access; Razorpay → Webhooks shows the event delivered with 200; Admin → Payments shows the purchase.
4. Refund it in Razorpay and record the payment ID.

## 13. Announce

After step 12 succeeds, the Product Owner announces to students.

## Rollback

| Situation | Action | Effect |
|---|---|---|
| Any V2 problem | Set the six step-10 values to `false`, redeploy | V2 hidden; existing site unchanged |
| Payments only | `V2_CHECKOUT_NEW_ORDERS_PAUSED=true`, redeploy | No new orders; paid orders still confirm |
| Broken build in Production | Vercel → Deployments → previous Production → Promote | Previous build serves again |
| Damaged database | Restore `~/prod-backup-2026-12-04.dump` (Engineering decision only) | Data after the backup time is lost |

## Not in this release

- PR #29 (manual enrollment and shared library): separate release after staging acceptance.
- Plan decisions: Vercel Hobby is for non-commercial use under Vercel's terms; Supabase Free has no restorable backups and 1 GB of file storage.
