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
pub/sub (`paloption:market:ticks:*`), latest-tick caching (`paloption:market:latest:*`),
and instant admin control invalidation (`paloption:market:controls:updated`). When
`REDIS_URL` is omitted, the server operates in single-instance memory mode with
PostgreSQL persistence.

## Database rollout

For a new or existing Supabase project, apply in order:
1. `supabase/schema.sql`
2. `supabase/migrations/20261210000000_payhero_kes_wallet.sql`
3. `supabase/migrations/20261211000000_server_authoritative_trading.sql`

The trading migration creates persistent market controls, worker lease, latest-tick
state, idempotent `place_server_trade` RPC, `publish_deriv_tick` tick-settlement RPC,
`service_role` table grants, real USD account provisioning, and PayHero FX conversion
at 125 KES per USD.

## Admin controls & verification

- Visit `/admin/markets` as a `finance_admin` user (`app_metadata.role = "finance_admin"`)
  to manage persistent runtime settings (`market_data_enabled`, `orders_enabled`,
  `tick_stale_threshold_ms`, `minimum_stake`, `maximum_stake`), per-instrument enables,
  worker lease & Redis health, and the audit log.
- Visit `/admin/deposits` as a `finance_admin` user to inspect and reconcile PayHero
  M-Pesa deposits.
- `place_server_trade` fails closed whenever `orders_enabled` is false, the worker
  lease is expired, or the instrument's latest tick is older than `tick_stale_threshold_ms`.
