# Traderprofx Safaricom Daraja STK Push

## Existing payment architecture and preservation plan

Deposits remain in `public.payhero_deposits` so existing foreign keys and history
stay intact. Historical rows keep their `payhero` provider value and are never
rewritten. New rows use `MPESA_DARAJA`. Existing users, USD balances, trading
records, transaction history, KES ledger rows, and FX conversion records are not
reset or recreated.

The current payment wallet is an immutable KES double-entry ledger:
`wallet_ledger_accounts`, `wallet_ledger_transactions`, and
`wallet_ledger_entries`. Verified deposits are converted at the existing fixed
125 KES/USD rate through `payhero_fx_conversions` and recorded in the existing
real USD `trading_accounts` and `account_transactions`. Daraja uses the same
transactional model and tables; it does not create a parallel wallet.

The forward-only migration adds Daraja request/result fields, callback events,
query attempts, payment audit events, uniqueness protections, and server-only
database functions. It does not delete payment data or change balances. The
existing PayHero callback and admin reconciliation remain isolated to rows whose
provider is `payhero`; its STK initiation endpoint now returns HTTP 410. The
local PayHero interval reconciler has been removed.

## Daraja request flow

1. Authenticated users submit KES and a Kenyan mobile number. The server normalizes
   `07…`, `01…`, `254…`, and `+254…` into `2547…` or `2541…` and validates amount
   limits and an idempotency key.
2. A pending Daraja deposit is committed before Safaricom is called. A repeated
   idempotency key returns that deposit without sending a second STK prompt.
3. The server obtains and caches Daraja OAuth tokens, creates the Kenyan local
   transaction timestamp, builds the base64 STK password, and calls the STK Push
   endpoint. A timeout is treated as an unknown outcome; no automatic second STK
   request is sent.
4. The callback is stored with its phone value redacted in the audit payload. The
   server matches checkout ID, merchant ID, amount, phone, receipt, and transaction
   date against the deposit, then queries Daraja's STK Push Query endpoint.
5. Only a successful query plus matching callback metadata can call the atomic
   credit function. The function locks the deposit and trading account, verifies
   the callback event and claim token, prevents receipt/ledger duplication, posts
   the KES ledger entries, records the FX conversion, credits the existing USD
   account, and marks the deposit complete in one database transaction.
6. Failed, cancelled, and timed-out query outcomes update the deposit without
   credit. Provider/network uncertainty remains pending and is retried. After
   eight attempts it enters reconciliation review.

Daraja's standard STK Push Query response confirms the checkout result and request
IDs; it does not normally return the receipt, amount, or phone metadata. If a
successful query arrives without a matching callback, the deposit is flagged for
review and is **not** credited until sufficient callback evidence is available.
This protects the ledger from fabricated or incomplete payment details.

## Environment variables

Keep all of these in the Vercel server environment. None uses a `VITE_` prefix.
Copy names into `.env.example` and set actual secrets only in local ignored `.env`
or Vercel's encrypted environment settings.

| Variable | Purpose |
| --- | --- |
| `MPESA_ENVIRONMENT` | `sandbox` or `production`; use sandbox during development. |
| `MPESA_DEPOSITS_ENABLED` | Must be explicitly `true` to allow new prompts; defaults off while still allowing status, callback, and reconciliation work. |
| `MPESA_CONSUMER_KEY` / `MPESA_CONSUMER_SECRET` | Daraja OAuth credentials. |
| `MPESA_SHORTCODE` / `MPESA_PASSKEY` | Approved Lipa Na M-Pesa Online shortcode and passkey. |
| `MPESA_TRANSACTION_TYPE` | `CustomerPayBillOnline` by default; set another Daraja-approved STK type only if Safaricom configured it. |
| `MPESA_CALLBACK_URL` | Public HTTPS URL, exactly `https://www.traderprofx.site/api/payments/mpesa/callback` in production. |
| `MPESA_ACCOUNT_REFERENCE` | Short prompt reference; default `TRADERPROFX`. |
| `MPESA_TRANSACTION_DESCRIPTION` | STK prompt description; default `Wallet Deposit`. |
| `MPESA_TOKEN_CACHE_TTL` | Token cache upper bound in seconds; defaults to 3300 and never exceeds Daraja's expiry. |
| `MPESA_MIN_DEPOSIT_KES` / `MPESA_MAX_DEPOSIT_KES` | Server-validated whole-KES limits. Defaults are 10 and 150000. |
| `MPESA_TIMEOUT_MS` | Daraja request timeout; defaults to 10000. |
| `MPESA_MAX_USER_REQUESTS` / `MPESA_MAX_PHONE_REQUESTS` | Initiation rate limits; defaults are 5 and 3. |
| `MPESA_RATE_WINDOW_SECONDS` | Rate limit window; defaults to 900. |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Existing server-only database configuration. |
| `PAYMENT_RECONCILE_SECRET` | Independent random secret of at least 32 characters. |

The actual Daraja credentials and shortcode/passkey must come from the Daraja
developer portal and the approved production M-Pesa setup. They are intentionally
blank in `.env.example`. Sandbox and production credentials are not interchangeable.

### Supabase Vault and scheduled reconciliation

Apply `supabase/migrations/20261216000000_daraja_stk_push.sql` after the existing
schema and prior migrations, then apply
`supabase/migrations/20261217000000_real_wallet_trading.sql` to enable the separate
real-wallet order and settlement path. The Daraja migration schedules a bounded batch every five minutes with
Supabase Cron (`pg_cron`) and sends the request through `pg_net`; the endpoint and
shared secret are read from Vault. Configure `PAYMENT_RECONCILE_SECRET` in the
Vercel server environment, replace the placeholder in
`supabase/daraja_reconciliation_setup.sql` with the same secret, and run that SQL
once in the Supabase SQL editor. The job claims at most three due deposits and uses
database row locks and claim tokens to avoid concurrent work.

Supabase documents Cron as a Postgres scheduler that can issue HTTP requests, and
documents Vault for storing scheduled-function credentials. The five-minute
interval keeps MVP provider/database traffic bounded; status checks and callbacks
can process an eligible deposit earlier. [Supabase Cron guide](https://supabase.com/docs/guides/cron),
[scheduled Edge Function guide](https://supabase.com/docs/guides/functions/schedule-functions).

## Deploying and testing

1. Create/use a Daraja app in the [Safaricom developer portal](https://developer.safaricom.co.ke/)
   and copy sandbox Consumer Key and Consumer Secret into the Vercel **Preview**
   or local environment. Set `MPESA_ENVIRONMENT=sandbox` and supply the sandbox
   shortcode/passkey assigned by Safaricom.
   Keep `MPESA_DEPOSITS_ENABLED=false` until the credentials, callback endpoint, database
   migration, and reconciliation setup are ready; set it to `true` to start sandbox prompts.
2. Confirm the public callback URL is reachable over HTTPS and set
   `MPESA_CALLBACK_URL` to the exact deployed endpoint. The application API route
   accepts Safaricom callbacks without a user session and returns a timely response.
3. Set the Supabase URL and service-role key as server-only Vercel variables. Apply
   the pending migrations through `20261217000000_real_wallet_trading.sql` after
   the current production schema/migrations. Existing data is preserved by these
   additive migrations.
4. Set `PAYMENT_RECONCILE_SECRET` in Vercel and configure the matching Vault value
   using `supabase/daraja_reconciliation_setup.sql`. Check
   `cron.job_run_details` and the admin deposit page for attempts and errors.
5. Deploy and use Safaricom's sandbox simulator. Confirm a pending request does not
   credit the wallet; then verify a successful callback and STK Query credit the
   KES ledger, FX record, and existing USD account exactly once. Exercise failed,
   cancelled, duplicate, amount mismatch, phone mismatch, delayed callback, and
   provider timeout paths using mocked responses in automated tests.
6. For production, obtain Safaricom approval and production Consumer Key/Secret,
   shortcode, and passkey. Change `MPESA_ENVIRONMENT=production`, replace all
   sandbox values, set the production HTTPS callback URL, and deploy only after
   sandbox integration checks pass.

Admin monitoring is at `/admin/deposits`: it shows Daraja environment and counts,
provider/checkout/merchant IDs, phone, amount, receipt, transaction and verification
times, callback verification records, query attempts, and reconciliation errors.
Admins can request another provider query but cannot force a deposit to successful.
Manual financial adjustments remain a separate, audited finance action.

## PayHero retirement and rollback

No PayHero deposit initiation remains available after deploying this release.
PayHero history remains in `payhero_deposits` with its original provider value and
financial records. The existing PayHero callback and manual provider reconciliation
are left in place for already-started requests, and cannot process Daraja rows.
Retain the old PayHero server secrets only while outstanding PayHero requests still
need callback/status verification; remove those Vercel variables after all such
requests reach a final state and the agreed callback retention period has passed.

To pause new Daraja requests while preserving callbacks and reconciliation, set
`MPESA_DEPOSITS_ENABLED=false`. For application rollback, deploy the last known
application version with Daraja initiation disabled. Do **not** reverse the SQL by
deleting the shared deposit, wallet, callback, or FX tables; keep the additive
migration and Daraja audit rows for reconciliation. A database rollback may only
drop Daraja-specific objects after no Daraja deposit is pending or under review and
after a reviewed backup/export; never alter historical wallet balances or ledger
entries. To stop only scheduled work, run the versioned
`supabase/rollback/20261216000000_pause_daraja.sql`; it unschedules the Cron job and
preserves all database records.
