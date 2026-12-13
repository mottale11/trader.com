-- Run after 20261216000000_daraja_stk_push.sql.
-- Replace the placeholder with the SAME random secret configured in Vercel as
-- PAYMENT_RECONCILE_SECRET. Do not commit the replaced secret.
do $$
declare
  endpoint_value text := 'https://www.traderprofx.site/api/payments/mpesa/reconcile';
  secret_value text := 'REPLACE_WITH_A_RANDOM_SECRET_OF_AT_LEAST_32_CHARACTERS';
  endpoint_id uuid;
  secret_id uuid;
begin
  if secret_value like 'REPLACE_%' or length(secret_value) < 32 then
    raise exception 'Set secret_value to a unique random value of at least 32 characters.';
  end if;

  select id into endpoint_id from vault.secrets where name = 'traderprofx_payment_reconcile_endpoint';
  if endpoint_id is null then
    perform vault.create_secret(endpoint_value, 'traderprofx_payment_reconcile_endpoint', 'Daraja payment reconciliation endpoint');
  else
    perform vault.update_secret(endpoint_id, endpoint_value, 'traderprofx_payment_reconcile_endpoint', 'Daraja payment reconciliation endpoint');
  end if;

  select id into secret_id from vault.secrets where name = 'traderprofx_payment_reconcile_secret';
  if secret_id is null then
    perform vault.create_secret(secret_value, 'traderprofx_payment_reconcile_secret', 'Protected Daraja reconciliation secret');
  else
    perform vault.update_secret(secret_id, secret_value, 'traderprofx_payment_reconcile_secret', 'Protected Daraja reconciliation secret');
  end if;
end;
$$;

-- The migration already creates this job. Scheduling again with the same name
-- updates it to the five-minute MVP interval.
select cron.schedule(
  'traderprofx-daraja-reconciliation',
  '*/5 * * * *',
  'select public.invoke_mpesa_daraja_reconcile();'
);
