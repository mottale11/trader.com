-- Run after migration 20261215000000_serverless_demo_settlement.sql.
-- Replace the secret placeholder with a random value of at least 32 characters.
-- Put the same value in Vercel as SETTLEMENT_PROCESSOR_SECRET before enabling orders.

do $$
declare
  endpoint_value text := 'https://www.traderprofx.site/api/v1/internal/settlements/process';
  secret_value text := 'REPLACE_WITH_A_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS';
  endpoint_id uuid;
  secret_id uuid;
begin
  if secret_value like 'REPLACE_%' or length(secret_value) < 32 then
    raise exception 'Set secret_value to a unique random secret of at least 32 characters before running this script.';
  end if;

  select id into endpoint_id from vault.secrets where name = 'traderprofx_settlement_endpoint';
  if endpoint_id is null then
    perform vault.create_secret(endpoint_value, 'traderprofx_settlement_endpoint', 'Vercel demo settlement endpoint');
  else
    perform vault.update_secret(endpoint_id, endpoint_value, 'traderprofx_settlement_endpoint', 'Vercel demo settlement endpoint');
  end if;

  select id into secret_id from vault.secrets where name = 'traderprofx_settlement_secret';
  if secret_id is null then
    perform vault.create_secret(secret_value, 'traderprofx_settlement_secret', 'Shared secret for scheduled demo settlement');
  else
    perform vault.update_secret(secret_id, secret_value, 'traderprofx_settlement_secret', 'Shared secret for scheduled demo settlement');
  end if;
end;
$$;

-- Re-scheduling an existing job with the same name updates it.
select cron.schedule(
  'traderprofx-demo-settlement',
  '* * * * *',
  'select public.invoke_demo_settlement_processor();'
);
