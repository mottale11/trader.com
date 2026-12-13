# Traderprofx production launch checklist

## Current readiness audit

- The signup and password sign-in UI uses Supabase Auth with the public browser
  credentials. The profile and account provisioning trigger is present in the
  schema/migrations. An actual signup was not submitted during this audit because
  that would create an external account and send a confirmation email.
- The local Supabase URL and publishable key reach the Supabase Auth settings
  endpoint. The configured server key was rejected with HTTP 401 during a
  read-only check. Replace `SUPABASE_SECRET_KEY` with a valid project secret key,
  or configure `SUPABASE_SERVICE_ROLE_KEY` with the current service-role key.
- The Daraja integration is implemented, but local `MPESA_CONSUMER_KEY`,
  `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, and `MPESA_PASSKEY` are blank.
  Therefore no STK Push can be sent from this environment.
- Local `SETTLEMENT_PROCESSOR_SECRET` and `PAYMENT_RECONCILE_SECRET` are blank.
  Supabase Cron cannot authenticate to either serverless processor until those
  values are configured in Vercel and Supabase Vault.
- `MPESA_ENVIRONMENT` is `sandbox`; `MPESA_DEPOSITS_ENABLED` is `true`, but the
  missing Daraja credentials keep the integration unavailable.
- A Daraja deposit credits the existing real USD wallet through the KES ledger
  and current conversion function. The real-wallet order path reserves stake
  from that balance and settles outcomes atomically using exact Deriv history
  ticks. It is Traderprofx's internally settled contract product and does not
  submit a Deriv contract to a customer's Deriv account. Credentials, migrations,
  and live execution checks are still required.

## Release sequence

1. **Repair server Supabase credentials.** In the Supabase project settings,
   obtain a current server-only secret/service-role key. Put it in Vercel as
   `SUPABASE_SERVICE_ROLE_KEY` for Production and Preview as needed. Replace the
   invalid local `SUPABASE_SECRET_KEY` in ignored `.env`. Never use a `VITE_`
   prefix for it. The Supabase URL and browser publishable key must belong to the
   same project.
2. **Apply pending database migrations in order.** Check the target project's
   migration history first, then apply only the unapplied SQL migrations in
   `supabase/migrations` through `20261217000000_real_wallet_trading.sql`. Apply
   `supabase/schema.sql` only when provisioning an empty project. Never rerun the
   baseline schema against an existing project, reset the database, or recreate
   wallet tables. Keep old PayHero records intact.
3. **Configure the settlement Cron.** Add `SETTLEMENT_PROCESSOR_SECRET` in Vercel.
   Put the same random value (at least 32 characters) in
   `supabase/serverless_settlement_setup.sql`, then run that script in the
   Supabase SQL editor. Confirm `traderprofx-demo-settlement` invokes the Vercel
   endpoint and the admin dashboard shows a recent successful/partial run.
4. **Configure Daraja Sandbox.** Add sandbox Consumer Key, Consumer Secret,
   shortcode, and passkey as Vercel server variables. Set `MPESA_ENVIRONMENT=sandbox`,
   `MPESA_CALLBACK_URL=https://www.traderprofx.site/api/payments/mpesa/callback`,
   and `MPESA_DEPOSITS_ENABLED=false` until the migration and callback deployment
   are ready. Deploy, then set it to `true` for Sandbox validation.
5. **Configure payment reconciliation.** Add a separate random
   `PAYMENT_RECONCILE_SECRET` (at least 32 characters) to Vercel. Put the matching
   value in `supabase/daraja_reconciliation_setup.sql` and run it. Confirm the
   five-minute `traderprofx-daraja-reconciliation` job is active in
   `cron.job_run_details`.
6. **Verify signup and sign-in.** In the Supabase Auth dashboard, allow the
   production and preview callback URLs and choose the email-confirmation policy.
   Test signup with a controlled test mailbox, confirm the email, sign in, and
   verify that `profiles`, `user_settings`, `responsible_trading_limits`, and
   demo/real `trading_accounts` are created for that user.
7. **Verify sandbox payment reflection.** Submit a Sandbox STK Push, verify the
   callback and STK Query, then confirm exactly one KES ledger credit, FX record,
   receipt, and matching real USD account credit. Test duplicate callbacks and
   confirm they do not duplicate a credit. Do not use real customer funds.
8. **Verify real and demo order entry.** Confirm
   `market_runtime_settings.market_data_enabled` and `orders_enabled` are true,
   at least one instrument is enabled in both instrument tables, and the Cron
   heartbeat is recent. Sign in with a test user, select the demo wallet, and
   place a small demo contract. After a Sandbox deposit is verified, select the
   real wallet and place a small real-wallet contract. Verify stake reservation,
   exact Deriv expiry tick settlement, balance reflection, and Cron fallback
   after browser closure. Use controlled test accounts only.
9. **Set production M-Pesa credentials only after Sandbox passes.** Obtain
   Safaricom production approval and production credentials, set
   `MPESA_ENVIRONMENT=production`, configure the matching production shortcode,
   passkey, callback, and secrets in Vercel Production, then enable deposits.
10. **Deploy and monitor.** Deploy from Vercel after all required server
    environment variables are set. Check Vercel function logs, Supabase Cron
    run details, `/admin/deposits`, and `/admin/dashboard` before opening access
    to customers.

## Environment keys

The local `.env` must contain the keys listed in `.env.example`. The essential
server keys for the current real/demo + Daraja release are:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (or a valid `SUPABASE_SECRET_KEY`)
- `SETTLEMENT_PROCESSOR_SECRET`
- `DERIV_PUBLIC_WS_URL`
- `MPESA_ENVIRONMENT`, `MPESA_DEPOSITS_ENABLED`
- `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`
- `MPESA_CALLBACK_URL`, `MPESA_TRANSACTION_TYPE`
- `PAYMENT_RECONCILE_SECRET`

The public browser keys are `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and
`VITE_DERIV_PUBLIC_WS_URL`. The Deriv browser URL has a code default, but the
explicit variable makes environments easier to verify. Never copy server
credentials into browser-prefixed variables.
