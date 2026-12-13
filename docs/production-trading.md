# Production trading operations

## Deployment boundary

Vercel hosts the Vite build and request/response Express API. It does not host the
long-lived Deriv settlement process. On a persistent Node host (`npm start`), the
server automatically runs the leased settlement worker when `VERCEL !== "1"` and
`SETTLEMENT_WORKER_MODE` is not `"external"`. On Vercel (`VERCEL=1`), run
`npm run worker` on a continuously available worker host with automatic restart.
Do not use a Vercel Function or a Hobby cron schedule for tick-by-tick settlement.

The worker and API require server-only `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`). The worker also uses
`DERIV_PUBLIC_WS_URL`; the browser uses the public `VITE_DERIV_PUBLIC_WS_URL`.
Keep service-role/secret and PayHero credentials out of every `VITE_` variable.

## Redis pub/sub & tick cache

Configure `REDIS_URL` (standard `redis://` or TLS `rediss://`) for multi-instance
pub/sub (`traderprofx:market:ticks:*`), latest-tick caching (`traderprofx:market:latest:*`),
and instant admin control invalidation (`traderprofx:market:controls:updated`). When
`REDIS_URL` is omitted, the server operates in single-instance memory mode with
PostgreSQL persistence.

## Database rollout

For a new or existing Supabase project, apply in order:
1. `supabase/schema.sql`
2. `supabase/migrations/20261210000000_payhero_kes_wallet.sql`
3. `supabase/migrations/20261211000000_server_authoritative_trading.sql`
4. `supabase/migrations/20261212000000_enable_order_entry.sql`
5. `supabase/migrations/20261213000000_manual_mpesa_withdrawals.sql`
6. `supabase/migrations/20261214000000_traderprofx_brand.sql`

The production site URL is `https://www.traderprofx.site`. Set the deployment's
`APP_URL` environment variable to this URL so PayHero callbacks and generated API
links use the branded domain.

The trading migration creates persistent market controls, worker lease, latest-tick
state, idempotent `place_server_trade` RPC, `publish_deriv_tick` tick-settlement RPC,
`service_role` table grants, real USD account provisioning, and PayHero FX conversion
at 125 KES per USD.

## Admin controls & verification

- Run `supabase/admin_access.sql` after creating the admin Auth user. It adds the user to
  the UI allowlist and sets the trusted `app_metadata.role = "finance_admin"` claim used by
  the server APIs. Sign out and back in after the SQL runs so the JWT refreshes.
- Visit `/admin/markets` as a `finance_admin` user
  to manage persistent runtime settings (`market_data_enabled`, `orders_enabled`,
  `tick_stale_threshold_ms`, `minimum_stake`, `maximum_stake`), per-instrument enables,
  worker lease & Redis health, and the audit log.
- Visit `/admin/deposits` as a `finance_admin` user to inspect and reconcile PayHero
  M-Pesa deposits.
- Visit `/admin/withdrawals` as a `finance_admin` user to review manual M-Pesa requests.
  The requested USD is reserved immediately. Rejecting a request returns it; marking it
  paid records the manual M-Pesa transfer and does not send money from the app.
- `place_server_trade` fails closed whenever `orders_enabled` is false, the worker
  lease is expired, or the instrument's latest tick is older than `tick_stale_threshold_ms`.

## External payment and execution providers

The app's current trade RPC places and settles positions against live public Deriv ticks
inside this app's own USD account ledger. It does not submit contracts to a user's Deriv
account. Deposits use PayHero STK Push and require the real channel ID and callback URL in
the backend environment. There is no outbound payout provider configured in this codebase;
withdrawals are manual M-Pesa requests handled by an administrator. USDT and card payment
methods are marked as coming soon and cannot be submitted.
