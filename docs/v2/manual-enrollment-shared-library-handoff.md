# Manual enrollment and shared subject library

Status: Local implementation; staging acceptance pending.
Branch: `codex/admin-enrollment-shared-library`
Base: `b1fc8f7d2d31106c6b3073caa15f229f7802f8a2`

## Behavior

Admin can create or locate a student by email, grant Full Course or subject access for six calendar months, and optionally enroll the student in a live cohort. Google sign-in uses the same email. Account creation uses the existing server-side service role; grants use the signed-in Admin's database session. Manual grants record actor, reason, dates and request identity separately from verified purchases. Failed grant transactions roll back access and enrollment; an account created before a grant failure can remain inactive and is available for a later retry.

The database serializes enrollment per student and rejects a second active live cohort, including checkout attempts before payment. Existing live seat capacity checks remain in force. Admin can end a cohort's enrollment and live seat atomically, preserving course entitlement, history and submitted work. Existing duplicates are highlighted on the student detail page; the implementation does not arbitrarily choose a cohort or delete existing records.

Quant, Verbal and DI each have one published source selected in Admin → Course content → Shared library sources. A uniquely identifiable existing subject library is adopted automatically; ambiguous sources require an explicit selection. Once all three are configured, the content editor presents those source libraries. Published source revisions and independently published resources feed every eligible cohort, including cohorts created later. Draft changes remain private. Live schedules, registration and Meet details remain cohort-specific. Student navigation uses the common learning entry point and groups Quant / Verbal / DI visually; the account menu exposes one learning library rather than a batch content selector.

## Migration and activation

New migration: `supabase/migrations/20261129110000_add_manual_access_shared_library.sql`.
SHA-256: `1958835b8445f3146d9bbb45f86ae13cc102acce3f11e4fbfa061cca267477f3`.

The migration requires the current Phase 3 payment ledger/fulfillment migrations and `20261121100000_add_v2_curriculum_links.sql`, plus their prerequisites. Deployment review must compare the staging ledger before application. The migration has been rehearsed only against disposable local PostgreSQL. No hosted migration or student-record change was performed.

After the approved staging migration and Preview deployment, Admin must review all three source settings. Multiple existing libraries must not be resolved by creation date or title guessing. The student detail view supports reviewing and ending obsolete live memberships once the intended cohort is confirmed. The supplied Preview redirects unauthenticated access to Google login, so the reported student example remains unverified against actual records.

Required existing environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and the existing V2 authoring, schedule, learning and content-publication feature flags. No new secret is required.

## Local verification

- TypeScript and lint with zero warnings passed.
- Optimized Next.js build with webpack passed.
- Disposable database tests cover manual grants, authorization, replay, six-month expiry, revocation, one live cohort, concurrent attempts, capacity, atomic transfers, shared publication scope, source draft privacy, new source revisions across cohorts, future cohorts, Full Course subjects, and paid checkout with the new migration.
- Existing payment database regressions passed separately.
- The rendered subject grouping and manual enrollment form were visually inspected with synthetic data. This was a component fixture, not an authenticated end-to-end hosted test.

Verification command: `node --test scripts/manual-enrollment-shared-library.test.mjs` with local PostgreSQL binaries on `PATH`. The existing database helper exposes a private local Unix socket only.

## Recovery and remaining acceptance

Staging activation requires a recovery checkpoint and the exact candidate commit. The application and database migration must be reviewed together; removing only the application does not remove database constraints. Recovery should use the approved database snapshot or a separately reviewed forward migration. Existing grant, purchase, enrollment, progress and audit records must be retained.

Remaining acceptance: authenticated account creation and Google sign-in, confirmation of the three current content sources, inspection of the reported student's live memberships, real component rendering on the staging dataset, and verification of cohort-specific Meet links. No Production deployment or Production data change was performed.
