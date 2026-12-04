# Owner session checklist — 4 December 2026

For the account owner, about 45 minutes. Secret values are entered directly into each dashboard and are never sent by chat or email. Full detail is in `RELEASE-RUNBOOK-2026-12-04.md`.

## 1. Production database backup (5 minutes)

Supabase project `owmlxsnzogfapotmjrqk` ("theadmitco@gmail.com's Project", PRODUCTION). Requires PostgreSQL `pg_dump` 15 or newer.

```bash
read -rsp "Database password: " PGPASSWORD; echo; export PGPASSWORD
pg_dump "postgresql://postgres.owmlxsnzogfapotmjrqk@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres" \
  --format=custom --no-owner --file prod-backup-2026-12-04.dump
ls -lh prod-backup-2026-12-04.dump
unset PGPASSWORD
```

- [ ] Backup file exists; size noted: ______
- [ ] The file stays private: it contains student names and emails.

## 2. Read-only preflight (5 minutes)

- [ ] Production project → SQL Editor → New query → paste all of `READ-ONLY-PREFLIGHT.sql` → Run.
- [ ] Copy the single result cell into `prod-preflight.json` and pass it to Engineering. It holds structure only, no student data or secrets.

Engineering returns the exact list of migrations to apply. **No migration is applied before the backup exists.**

## 3. Vercel Production settings (15 minutes)

vercel.com → `ace-club-lms` → Settings → Environment Variables. Each one: **Production only**; switch on **Sensitive** for secrets.

| Key | Value | Source |
|---|---|---|
| `V2_PRODUCTION_RELEASE_ENABLED` | `false` | Turned on later |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://owmlxsnzogfapotmjrqk.supabase.co` | Check existing value matches |
| `NEXT_PUBLIC_SITE_URL` | `https://aceclub.theadmitco.com` | Check existing value matches |
| `V2_TEMPLATE_AUTHORING_ENABLED` | `false` | Turned on with the master switch |
| `V2_BATCH_AUTHORING_ENABLED` | `false` | Turned on with the master switch |
| `V2_STUDENT_SCHEDULE_ENABLED` | `false` | Turned on with the master switch |
| `V2_LEARNING_DELIVERY_ENABLED` | `false` | Turned on with the master switch |
| `V2_CONTENT_PUBLISHING_ENABLED` | `false` | Turned on with the master switch |
| `V2_INDIVIDUAL_UPGRADE_POLICY` | Same as the Preview value | Copy from Preview |
| `V2_CHECKOUT_LIVE_ENABLED` | `false` | Turned on last |
| `V2_CHECKOUT_NEW_ORDERS_PAUSED` | `false` | |
| `V2_RAZORPAY_LIVE_KEY_ID` | `rzp_live_…` | Razorpay, step 5 |
| `V2_RAZORPAY_LIVE_KEY_SECRET` | Live key secret | Razorpay, step 5 |
| `V2_RAZORPAY_LIVE_WEBHOOK_SECRET` | 32+ characters | Generated in step 5 |
| `V2_TALLY_FEEDBACK_FORM_ID` | `zEYLZR` | |
| `V2_TALLY_SIGNING_SECRET` | The secret now set on the Tally webhook | Shared privately by the developer |
| `V2_FEEDBACK_LINK_SECRET` | Output of `openssl rand -hex 32` | Generate fresh |
| `V2_SUPPORT_EMAIL` and/or `V2_SUPPORT_PHONE` | Programme support contact | Required at switch-on; the build refuses a release without one |

- [ ] No `V2_CHECKOUT_TEST_ENABLED` or `V2_RAZORPAY_TEST_*` variable is set for Production (Preview only).
- [ ] The three `V2_TALLY_*` / `V2_FEEDBACK_LINK_SECRET` variables are ticked for **Preview as well as Production**, so Previews show the Tally form too. Without them a deployment falls back to the built-in feedback form.

Every Vercel build checks these first and stops with a plain message if a combination is wrong; it never prints values.

## 4. Supabase sign-in redirects (2 minutes)

Production project → Authentication → URL Configuration.

- [ ] Site URL: `https://aceclub.theadmitco.com`
- [ ] Redirect URLs include `https://aceclub.theadmitco.com/**`

## 5. Razorpay Live (10 minutes)

Razorpay Dashboard in **Live** mode.

- [ ] API Keys → generate a key for V2; copy ID and secret straight into Vercel (step 3).
- [ ] Webhooks → Add: URL `https://aceclub.theadmitco.com/api/v2/checkout/webhook`; secret from `openssl rand -hex 24` (also into Vercel as `V2_RAZORPAY_LIVE_WEBHOOK_SECRET`); events `payment.captured`, `payment.failed` and `order.paid`.

## 6. Apply migrations (after Engineering's list)

- [ ] Each listed migration in order, one SQL Editor run each, each ending "Success. No rows returned". Stop at the first error.

## 7. Release

- [ ] GitHub → open the pull request into `main` (description prepared) → merge. Production redeploys with V2 hidden.
- [ ] Existing site still works.
- [ ] `V2_PRODUCTION_RELEASE_ENABLED` and the five feature flags → `true` together; Deployments → Redeploy Production; smoke test with one internal account. (The build refuses feature flags set to `true` while the master switch is `false`.)
- [ ] Course content uploaded in Production Admin and batches published.
- [ ] `V2_CHECKOUT_LIVE_ENABLED` → `true`; redeploy; one low-value real purchase, then refund it in Razorpay.

## Plans to decide

- Vercel Hobby is for non-commercial use under Vercel's terms; a paid course site likely needs Vercel Pro, which also allows team access to settings.
- Supabase Free has no restorable dashboard backups and 1 GB file storage per project; Supabase Pro adds daily backups and more storage.
