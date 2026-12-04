# Release V2 course platform (dark launch)

Merges `intern/v2-phase-3-integration-review` into `main`. **Merging deploys Production, but V2 stays hidden**: Production enables V2 only when `V2_PRODUCTION_RELEASE_ENABLED=true`, which remains `false` at merge. The existing site, registrations and students are unaffected until that switch is turned on.

Runbook: `deliverables/phase7-release-preparation/RELEASE-RUNBOOK-2026-12-04.md`.

## What V2 adds

**Students**
- Course catalogue with Full Course, single-subject and multi-subject packages; Razorpay checkout; upgrades paying only the difference.
- Course page as the landing page; header of Quant, Verbal, DI, Live classes, Mocks and Practice log. Subjects not purchased lead to Explore courses. Batch names are not shown; students in several batches switch from the account menu.
- Sessions with pre-class read, recording, post-class read and worksheet. Readings open on the page (Notion, PDFs, Google Docs and Drive, Canva, other embeddable pages). Course reading pages before and after the course.
- Recordings count as watched at 80%. Session feedback through Tally pauses only the subject it belongs to.
- Live classes: optional, with the number of seats set per batch by Admin (eight unless changed). Every enrolled student sees class dates; students with a seat see join details.
- Practice log: every worksheet as an answer sheet, worksheet pages with the PDF beside its question log, and a To review list.
- Mocks per batch, a Help page, and an access-ending notice.

**Admin**
- Course content authoring and publishing, batches, live schedules and class completion, mocks.
- Students page with enrolment, "Also give a live seat", and the batch's number of live seats.
- Number of questions per worksheet, set in the resource editor; it never drops below a question a student has logged.
- Payments: attention items, recovery and purchase history, labelled with the configured Test or Live mode.

**Platform safeguards**
- One server-side environment policy; Production is off unless the master switch, the approved Supabase project and the approved site origin all match. Builds refuse mismatched or cross-project keys.
- Payment mode selected on the server: Test Mode on Preview, Live Mode only on approved Production. A pause switch stops new orders while paid orders still reconcile.
- Checkout hardening: 30 requests per account per minute (database-enforced), legacy order creation closed with 410 once V2 payments are configured, provider redirects refused, fetched payment IDs must match.
- Private course files are served only from the deployment's own Supabase project.

## Database

30 migrations from `20261018090000_add_v2_product_entitlements.sql` to `20261204110000_add_v2_batch_seat_limits.sql`, listed in the runbook. They are applied manually through the reviewed process after a Production backup and the read-only preflight; the merge does not run them. Migrations 1–29 are applied on staging; number 30 (live seats per batch) is applied there before the final Preview check.

## Production settings required before switching V2 on

Listed in the runbook: the master switch, Supabase and site origin, V2 feature flags, Razorpay Live keys and webhook secret, Tally form and secrets, the support contact, and the checkout pause switch. Test Mode Razorpay settings must not be present in Production.

## Verification

On the candidate:
- GitHub checks: Lint and Tests and build passed on `0707819` (unit, database, type check and production build).
- Browser suites passed locally: catalogue and access (25), authoring and publishing (43), checkout, student learning (21), content publishing (51), admin workflow (41).
- Product Owner walkthrough on the Preview against staging.

Not yet exercised: a real Live payment (planned as one low-value purchase and refund after switch-on) and Tally delivery to the Production endpoint.

## Release and rollback

1. Merge with `V2_PRODUCTION_RELEASE_ENABLED=false`; confirm the existing site.
2. Apply missing migrations after the backup and preflight review.
3. Switch V2 on (master switch and the five feature flags together) with Live checkout off; smoke test; switch Live checkout on; one purchase and refund.

The Production build refuses V2 feature flags set to `true` while `V2_PRODUCTION_RELEASE_ENABLED=false`, so the flags stay `false` or unset at merge.

Rollback: `V2_PRODUCTION_RELEASE_ENABLED=false` and redeploy hides V2; `V2_CHECKOUT_NEW_ORDERS_PAUSED=true` stops new orders only; promoting the previous Production deployment restores the earlier build.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
