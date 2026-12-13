# Serverless real and demo trading deployment

## Runtime model

This repository uses Vite, Express, and a Vercel Function. Browser charts connect
directly to Deriv's public WebSocket for display. A browser tick is never sent to
the database as an authoritative entry or settlement price.

Real and demo orders obtain their entry tick from Deriv `ticks_history` in the server API.
The server computes the expiry timestamp from the verified entry epoch, the
contract's tick duration, and the instrument interval in `public.instruments`:

- `1HZ*` instruments use a 1 second interval.
- `R_*` instruments use a 2 second interval.

At expiry, the server asks Deriv for ticks between entry and expiry and accepts only
a tick whose epoch equals the stored expiry epoch. It does not use a browser quote
or substitute a later tick. Missing or invalid ticks leave the trade open and
schedule a retry. The retry delays are 10, 20, 45, 90, 180, then 300 seconds;
after eight attempts the trade enters manual review.

Online clients request settlement as soon as a trade expires. Supabase Cron invokes
the Vercel settlement endpoint every minute as the closed-browser fallback. Each
run claims at most two demo and two real trades using row locks and `SKIP LOCKED`. Database state
transitions, claim tokens, unique settlement events, and payout transaction
references make retries and overlapping invocations idempotent.

There is no persistent settlement worker or Redis requirement. The old `npm run
worker` process has been removed. Vercel's Function timeout is set to 60 seconds
for this small bounded batch.

## Real and demo accounts

The migration provisions each user an isolated USD 10,000 demo account. Demo
orders debit and settle against that account. The separate real-account path
requires a funded real USD account; it reserves stake and posts any verified
payout to that same account in an atomic database transaction. M-Pesa deposits
continue to credit the real account through the KES ledger and FX record. Both
account types use server-fetched Deriv entry ticks, exact expiry ticks, the same
server-side contract rules, idempotency controls, risk limits, and scheduled
settlement fallback. This is Traderprofx's internally settled contract product;
it does not place a Deriv contract on a customer's Deriv account.

## Apply the database migration

Apply the existing schema and migrations in order, including:

1. `supabase/schema.sql`
2. `supabase/migrations/20261210000000_payhero_kes_wallet.sql`
3. `supabase/migrations/20261211000000_server_authoritative_trading.sql`
4. `supabase/migrations/20261212000000_enable_order_entry.sql`
5. `supabase/migrations/20261213000000_manual_mpesa_withdrawals.sql`
6. `supabase/migrations/20261214000000_traderprofx_brand.sql`
7. `supabase/migrations/20261215000000_serverless_demo_settlement.sql`
8. `supabase/migrations/20261216000000_daraja_stk_push.sql`
9. `supabase/migrations/20261217000000_real_wallet_trading.sql`

The serverless settlement migration enables `pg_cron`, `pg_net`, and Vault, creates
attempt/event/run tables and settlement RPCs, enables order controls, and registers
a one-minute Cron job. The real-wallet migration installs separate real-account
order, settlement, retry, and audit functions.

## Configure Vault, Cron, and Vercel

1. Generate a unique random secret with at least 32 characters. Do not commit it.
2. Set `SETTLEMENT_PROCESSOR_SECRET` to that value in Vercel's server environment.
3. Replace the placeholder `secret_value` in
   `supabase/serverless_settlement_setup.sql` with the same value, then run that
   file in the Supabase SQL Editor. It stores the Vercel endpoint and shared secret
   in Vault and ensures the one-minute Cron job is scheduled.
4. Add these server-only Vercel variables:

   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`)
   - `SETTLEMENT_PROCESSOR_SECRET`
   - `DERIV_PUBLIC_WS_URL=wss://api.derivws.com/trading/v1/options/ws/public`
   - `APP_URL=https://www.traderprofx.site`

   Keep the Supabase service key and settlement secret out of every `VITE_` variable.
5. Deploy the Vercel app after setting these variables.

The Cron job sends a POST to
`https://www.traderprofx.site/api/v1/internal/settlements/process`. The endpoint
accepts only the shared settlement secret header. User-triggered settlement uses
the authenticated user's session and only claims that user's expired trade from
the matching demo or real account.

Supabase Cron and `pg_net` are used for the scheduled HTTP call; see the official
[Supabase Cron guide](https://supabase.com/docs/guides/cron) and
[scheduled Edge Function guide](https://supabase.com/docs/guides/functions/schedule-functions).
Deriv's [ticks_history API](https://developers.deriv.com/docs/data/ticks-history/)
is public and does not require account trading credentials.

## Verify the rollout

- Supabase Cron should show an active job named `traderprofx-demo-settlement` with
  schedule `* * * * *`.
- In `/admin/dashboard`, the trade settlement processor should report online after
  its first completed Cron invocation. The dashboard shows last successful run,
  pending trades, failures/manual review, retry counts, average duration, and Deriv
  history errors.
- `/admin/markets` shows market toggles and settlement queue state. No Redis
connection or worker lease is used for order readiness. The scheduled call handles
both account types in one Vercel function invocation.
- The trading status API fails closed if Cron has not completed a successful or
  partial run within the last three minutes, if orders are paused, or if no market
  is enabled. The trade RPC independently enforces the same processor heartbeat.
- A user who stays online requests settlement immediately after expiry. Cron
  retries due real and demo trades even when that user closes the browser.
- Deriv errors and missing exact expiry ticks are recorded per attempt. After the
  retry limit, an administrator can inspect the trade and queue a manual retry.

## Operational limits

Cron runs every minute and claims at most two due trades per account type per
invocation (four total) to keep
database and provider traffic bounded for MVP validation. On-demand requests allow
online trades to settle sooner. If the required exact timestamp is missing, the
processor retries; it never estimates a price or settles with a stale quote.

The app still uses the server-side Supabase credential for other Express API
operations. It must only exist in the Vercel server environment, never in the
browser bundle.
