# Payment security review — 28 November 2026

Status: local implementation and focused verification complete; hosted acceptance and Production activation remain pending. No real payment was taken and no remote migration was applied during this review.

## Implemented controls

- Authenticated checkout actions now share a database-enforced budget of 30 requests per account per minute. Enforcement is atomic across application workers. Signed provider webhooks use their existing independent verification path.
- Legacy order-creation endpoints return HTTP 410 when V2 payment activation is configured, including paused or partially configured activation. Legacy reconciliation endpoints remain available for existing payments.
- Provider requests reject redirects. A payment fetched by ID must return that exact ID before fulfillment.
- Checkout responses explicitly disable caching. Payment routes allow 60 seconds for bounded provider calls and database reconciliation.
- New purchase references use `razorpay:` instead of incorrectly describing Live payments as tests. Historical references remain unchanged.
- Admin Payments separates attention items from purchase history and displays the configured Test or Live environment accurately.

Existing server-owned prices, callback and raw-webhook signature checks, ownership checks, captured-payment validation, idempotent fulfillment and live-capacity protection remain in place.

## Required deployment order

1. The deployment operator reviews and applies `supabase/migrations/20261128120000_harden_v2_payment_requests.sql` to staging through the established migration workflow. SHA-256: `ac3f3b434150c025e9c944226a462d7929f96ac93362abfd8e15379b1ffb7b56`.
2. The operator deploys the matching application candidate with staging Supabase and dedicated Razorpay Test Mode configuration.
3. Hosted acceptance exercises the checklist below before any Live activation.

The new migration is a dependency: interactive checkout fails closed if its request-budget RPC is unavailable. Application deployment without this migration will therefore prevent checkout. The migration adds one private table and one service-only function, and replaces the fulfillment function while retaining its permissions. It does not initiate payments or alter existing purchases.

## Verification completed

- Nine disposable-PostgreSQL tests passed across payment hardening, checkout and sales catalogue suites. Coverage includes concurrent limits, denied direct access, idempotent fulfillment, capacity contention, upgrade expiry and duplicate event handling.
- Checkout server, payment-mode and deployment-environment suites passed. Coverage includes ownership, signatures, recovery mismatch rejection, inactive Admin denial, limiter failure, legacy route closure and provider redirect restrictions.
- Fourteen local browser journeys passed using the actual React components with synthetic provider/API responses. These are not evidence of a real provider payment or hosted OAuth session.
- Focused lint and whitespace checks passed. TypeScript verification passed during implementation.
- An isolated application build completed compilation, TypeScript, static generation and route reporting, but its enclosing process returned 143. This is not recorded as a clean build exit; the release candidate still requires a clean CI build.
- A read-only request using the dedicated Razorpay Test Mode credentials returned HTTP 200. Response data and credentials were not printed. No order was created.

## Remaining acceptance checklist

- [ ] Apply the reviewed migration to staging and obtain a clean build for the final combined candidate.
- [ ] Confirm real Google sign-in and the correct hosted callback destination.
- [ ] Complete a Razorpay Test Mode purchase; confirm exactly one purchase and the intended Student access.
- [ ] Exercise failed, cancelled and interrupted payments without granting access prematurely.
- [ ] Deliver signed Razorpay webhooks to the hosted endpoint; verify duplicate delivery, delayed callbacks and retry recovery without duplicate grants.
- [ ] Check Admin attention items and recovery against real Test Mode orders, including mismatch rejection.
- [ ] Verify the final deployed environment uses the intended Supabase project, matching Razorpay mode and private webhook secret.
- [ ] Agree and test refund/dispute operations and the corresponding access-revocation policy. Automatic refund-driven revocation is not implemented by this change.
- [ ] Confirm platform-level traffic protection and monitoring. Per-account request limits do not replace perimeter protection against unauthenticated traffic.
- [ ] Complete Production migration/recovery review, Live credentials and webhook setup, and release approval separately.

Provider guidance: [Razorpay webhook validation](https://github.com/razorpay/markdown-docs/blob/master/webhooks/validate-test.md) describes raw-payload signature validation and duplicate event handling. [Integration best practices](https://github.com/razorpay/markdown-docs/blob/master/payments/payment-gateway/web-integration/custom/best-practices.md) describe server verification and recovery beyond the browser callback.

Changes remain local and uncommitted at the time of this report. Concurrent Student Practice changes are outside this payment review.
