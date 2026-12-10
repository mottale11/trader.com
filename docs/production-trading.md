# Production trading operations

## Deployment boundary

Vercel hosts the Vite build and request/response Express API. It does not host the
long-lived Deriv settlement process. Run `npm run worker` on a continuously
available worker host with automatic restart. Do not use a Vercel Function or a
Hobby cron schedule for tick-by-tick settlement.

The worker and API require server-only `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY`. The worker also uses `DERIV_PUBLIC_WS_URL`; the
browser uses the public `VITE_DERIV_PUBLIC_WS_URL`. Keep service-role and PayHero
credentials out of every `VITE_` variable.

## Database rollout

For a new Supabase project, apply `supabase/schema.sql`, then the PayHero KES
wallet migration, then
`supabase/migrations/20261211000000_server_authoritative_trading.sql`.
For an existing project, verify the prior schema and PayHero migration are
already applied before applying only the new migration. The trading migration
creates the persistent market controls, worker lease, latest-tick state,
idempotent trade RPCs, settlement RPC, and PayHero FX conversion record.

New verified PayHero deposits are converted at 125 KES per USD after PayHero
fees are recorded separately. USD is floored to cents; any KES remainder stays
in the KES wallet. Existing completed deposits are not retroactively converted.

## Safe activation

Order entry is disabled in the database by default and the client fails closed
when worker/feed readiness cannot be verified. After applying the migration:

1. Configure Supabase, PayHero, and Deriv server environment variables.
2. Deploy the Vercel API and static frontend.
3. Start the persistent worker and verify its lease and fresh ticks on
   `/admin/markets`.
4. As a `finance_admin`, enable only provider-available instruments and test
   settlement with small stakes in a controlled environment.
5. Enable order entry only after the worker has been observed recovering from
   restart and reconnect scenarios.

The admin API checks the `finance_admin` role in Supabase `app_metadata`; the
browser UI is not an authorization boundary.

Redis is intentionally not provisioned: the current budget-first design keeps
one leased settlement worker and persists the latest tick per instrument in
Supabase. The worker stops accepting work if tick persistence falls behind.
Revisit Redis or another durable stream only if measured tick volume exceeds
this design's safe operating limits.
