-- Daraja STK Push provider migration. This is additive: existing PayHero
-- deposits, callback events, wallet ledgers, conversions and balances remain intact.

alter table public.payhero_deposits
  drop constraint if exists payhero_deposits_payment_provider_check,
  drop constraint if exists payhero_deposits_internal_status_check;

alter table public.payhero_deposits
  add constraint payhero_deposits_payment_provider_check
    check (payment_provider in ('payhero', 'MPESA_DARAJA')),
  add constraint payhero_deposits_internal_status_check
    check (internal_status in (
      'INITIATED', 'AWAITING_PAYMENT', 'PROCESSING', 'VERIFYING', 'COMPLETED',
      'FAILED', 'CANCELLED', 'EXPIRED', 'RECONCILIATION_REQUIRED'
    )),
  add column if not exists merchant_request_id text,
  add column if not exists provider_result_code integer,
  add column if not exists provider_result_description text,
  add column if not exists daraja_transaction_date timestamptz,
  add column if not exists daraja_callback_metadata jsonb not null default '{}'::jsonb,
  add column if not exists reconciliation_attempts integer not null default 0,
  add column if not exists reconciliation_claim_token uuid,
  add column if not exists reconciliation_claimed_at timestamptz,
  add column if not exists reconciliation_status text not null default 'not_applicable'
    check (reconciliation_status in ('not_applicable', 'pending', 'processing', 'verified', 'retry', 'requires_review', 'complete'));

create unique index if not exists payhero_deposits_merchant_request_id_uq
  on public.payhero_deposits (merchant_request_id)
  where merchant_request_id is not null;
create index if not exists payhero_deposits_daraja_reconcile_idx
  on public.payhero_deposits (next_status_check_at, created_at)
  where payment_provider = 'MPESA_DARAJA'
    and internal_status in ('AWAITING_PAYMENT', 'PROCESSING', 'VERIFYING', 'RECONCILIATION_REQUIRED');

create table if not exists public.mpesa_daraja_callback_events (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid references public.payhero_deposits(id) on delete restrict,
  event_fingerprint text not null unique check (length(event_fingerprint) = 64),
  merchant_request_id text,
  checkout_request_id text,
  result_code integer,
  result_description text,
  callback_amount numeric(18, 2),
  callback_phone_number text,
  mpesa_receipt_number text,
  transaction_date_raw text,
  redacted_payload jsonb not null default '{}'::jsonb,
  verification_status text not null default 'pending'
    check (verification_status in ('pending', 'verified', 'failed', 'requires_review')),
  processing_status text not null default 'received'
    check (processing_status in ('received', 'processed', 'ignored', 'retry')),
  error_details text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists mpesa_daraja_callback_events_deposit_idx
  on public.mpesa_daraja_callback_events (deposit_id, received_at desc);

create table if not exists public.mpesa_daraja_reconciliation_attempts (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid not null references public.payhero_deposits(id) on delete restrict,
  claim_token uuid not null unique,
  attempt_number integer not null check (attempt_number > 0),
  source text not null check (source in ('callback', 'user', 'cron', 'admin')),
  status text not null check (status in ('processing', 'verified', 'retry', 'failed', 'requires_review')),
  provider_result_code integer,
  provider_result_description text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  duration_ms integer,
  error_code text,
  unique (deposit_id, attempt_number)
);
create index if not exists mpesa_daraja_attempts_deposit_idx
  on public.mpesa_daraja_reconciliation_attempts (deposit_id, started_at desc);

create table if not exists public.mpesa_daraja_payment_audit (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid not null references public.payhero_deposits(id) on delete restrict,
  action text not null check (action in ('stk_requested', 'stk_accepted', 'stk_rejected', 'callback_received', 'query_verified', 'wallet_credited', 'retry_scheduled', 'requires_review')),
  actor_user_id uuid references public.profiles(id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists mpesa_daraja_payment_audit_deposit_idx
  on public.mpesa_daraja_payment_audit (deposit_id, created_at desc);

create trigger mpesa_daraja_payment_audit_immutable
  before update or delete on public.mpesa_daraja_payment_audit
  for each row execute function public.reject_wallet_ledger_mutation();

alter table public.mpesa_daraja_callback_events enable row level security;
alter table public.mpesa_daraja_reconciliation_attempts enable row level security;
alter table public.mpesa_daraja_payment_audit enable row level security;
revoke all on public.mpesa_daraja_callback_events, public.mpesa_daraja_reconciliation_attempts,
  public.mpesa_daraja_payment_audit from public, anon, authenticated;
grant select, insert, update on public.mpesa_daraja_callback_events,
  public.mpesa_daraja_reconciliation_attempts, public.mpesa_daraja_payment_audit to service_role;

create or replace function public.create_mpesa_daraja_deposit(
  p_user_id uuid,
  p_idempotency_key text,
  p_amount_kes bigint,
  p_phone_number text,
  p_minimum_kes bigint,
  p_maximum_kes bigint,
  p_max_user_requests integer default 5,
  p_max_phone_requests integer default 3,
  p_rate_window_seconds integer default 900
)
returns table (deposit_id uuid, is_new boolean)
language plpgsql security definer set search_path = '' as $$
declare
  existing public.payhero_deposits%rowtype;
  user_requests integer;
  phone_requests integer;
begin
  if p_user_id is null or p_amount_kes is null or p_minimum_kes is null or p_maximum_kes is null
    or p_minimum_kes <= 0 or p_maximum_kes < p_minimum_kes or p_amount_kes < p_minimum_kes
    or p_amount_kes > p_maximum_kes or p_amount_kes <= 0
    or p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,100}$'
    or p_phone_number is null or p_phone_number !~ '^254[17][0-9]{8}$'
    or p_max_user_requests < 1 or p_max_phone_requests < 1 or p_rate_window_seconds < 1 then
    raise exception using errcode = '22023', message = 'INVALID_DEPOSIT_REQUEST';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(hashtext(p_user_id::text), hashtext('daraja:' || p_idempotency_key));
  select d.* into existing from public.payhero_deposits d
  where d.user_id = p_user_id and d.idempotency_key = p_idempotency_key;
  if found then
    if existing.payment_provider <> 'MPESA_DARAJA'
      or existing.amount_kes <> p_amount_kes or existing.phone_number <> p_phone_number then
      raise exception using errcode = '22023', message = 'IDEMPOTENCY_KEY_REUSED';
    end if;
    return query select existing.id, false;
    return;
  end if;

  select count(*) into user_requests from public.payhero_deposits d
  where d.user_id = p_user_id and d.created_at > now() - make_interval(secs => p_rate_window_seconds);
  select count(*) into phone_requests from public.payhero_deposits d
  where d.phone_number = p_phone_number and d.created_at > now() - make_interval(secs => p_rate_window_seconds);
  if user_requests >= p_max_user_requests or phone_requests >= p_max_phone_requests then
    raise exception using errcode = 'P0001', message = 'DEPOSIT_RATE_LIMIT';
  end if;

  insert into public.payhero_deposits
    (user_id, amount_kes, phone_number, payment_provider, idempotency_key, external_reference,
     internal_status, provider_status, reconciliation_status, next_status_check_at)
  values
    (p_user_id, p_amount_kes, p_phone_number, 'MPESA_DARAJA', p_idempotency_key,
     'TPFX-' || upper(replace(gen_random_uuid()::text, '-', '')),
     'INITIATED', 'NOT_SUBMITTED', 'pending', now() + interval '2 minutes')
  returning id into deposit_id;
  is_new := true;
  return next;
end;
$$;

create or replace function public.claim_mpesa_daraja_deposit(
  p_deposit_id uuid,
  p_source text,
  p_force boolean default false
)
returns setof public.payhero_deposits
language plpgsql security definer set search_path = '' as $$
begin
  if p_source not in ('callback', 'user', 'cron', 'admin') then
    raise exception using errcode = '22023', message = 'INVALID_RECONCILIATION_SOURCE';
  end if;
  return query
  with candidate as (
    select d.id from public.payhero_deposits d
    where d.id = p_deposit_id and d.payment_provider = 'MPESA_DARAJA'
      and d.provider_checkout_request_id is not null
      and d.internal_status not in ('COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED')
      and (p_source in ('callback', 'admin') or d.reconciliation_status in ('pending', 'retry'))
      and (p_source = 'admin' or d.reconciliation_attempts < 8)
      and (p_force or d.next_status_check_at is null or d.next_status_check_at <= now())
      and (d.reconciliation_claimed_at is null or d.reconciliation_claimed_at < now() - interval '90 seconds')
    for update skip locked
  ), claimed as (
    update public.payhero_deposits d set
      reconciliation_status = 'processing',
      reconciliation_attempts = d.reconciliation_attempts + 1,
      reconciliation_claim_token = gen_random_uuid(),
      reconciliation_claimed_at = now(),
      internal_status = 'VERIFYING',
      last_status_check_at = now(),
      next_status_check_at = null
    from candidate c where d.id = c.id
    returning d.*
  ), attempt as (
    insert into public.mpesa_daraja_reconciliation_attempts
      (deposit_id, claim_token, attempt_number, source, status)
    select c.id, c.reconciliation_claim_token, c.reconciliation_attempts, p_source, 'processing'
    from claimed c returning deposit_id
  )
  select c.* from claimed c join attempt a on a.deposit_id = c.id;
end;
$$;

create or replace function public.finish_mpesa_daraja_retry(
  p_deposit_id uuid, p_claim_token uuid, p_error_code text, p_max_attempts integer default 8
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  d public.payhero_deposits%rowtype;
  next_status text;
  wait_seconds integer;
begin
  select * into d from public.payhero_deposits x where x.id = p_deposit_id
    and x.payment_provider = 'MPESA_DARAJA' and x.reconciliation_status = 'processing'
    and x.reconciliation_claim_token = p_claim_token for update;
  if not found then return 'claim_lost'; end if;
  next_status := case when d.reconciliation_attempts >= p_max_attempts then 'requires_review' else 'retry' end;
  wait_seconds := case d.reconciliation_attempts when 1 then 300 when 2 then 600 when 3 then 1200 else 3600 end;
  update public.payhero_deposits x set
    reconciliation_status = next_status,
    internal_status = case when next_status = 'requires_review' then 'RECONCILIATION_REQUIRED' else 'AWAITING_PAYMENT' end,
    reconciliation_claim_token = null, reconciliation_claimed_at = null,
    next_status_check_at = case when next_status = 'retry' then now() + make_interval(secs => wait_seconds) else null end,
    failure_reason = left(coalesce(p_error_code, 'DARAJA_RECONCILIATION_ERROR'), 240),
    last_status_check_at = now()
  where x.id = p_deposit_id;
  update public.mpesa_daraja_reconciliation_attempts a set status = 'retry', completed_at = now(),
    error_code = left(coalesce(p_error_code, 'DARAJA_RECONCILIATION_ERROR'), 100)
  where a.claim_token = p_claim_token and a.status = 'processing';
  insert into public.mpesa_daraja_payment_audit(deposit_id, action, detail)
  values (p_deposit_id, case when next_status = 'retry' then 'retry_scheduled' else 'requires_review' end,
    jsonb_build_object('errorCode', left(coalesce(p_error_code, 'DARAJA_RECONCILIATION_ERROR'), 100), 'attempt', d.reconciliation_attempts));
  return next_status;
end;
$$;

create or replace function public.settle_verified_mpesa_daraja_deposit(
  p_deposit_id uuid,
  p_claim_token uuid,
  p_merchant_request_id text,
  p_checkout_request_id text,
  p_result_code integer,
  p_result_description text,
  p_amount_kes numeric,
  p_phone_number text,
  p_receipt_number text,
  p_transaction_date timestamptz,
  p_callback_event_id uuid
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  d public.payhero_deposits%rowtype;
  clearing_account uuid;
  wallet_account uuid;
  trading_account uuid;
  ledger_id uuid;
  fx_id uuid;
  usd_amount numeric(18,2);
  converted_kes numeric(18,2);
  residual_kes numeric(18,2);
  balance_after numeric(18,2);
begin
  select * into d from public.payhero_deposits x where x.id = p_deposit_id
    and x.payment_provider = 'MPESA_DARAJA' for update;
  if not found then raise exception using errcode = 'P0002', message = 'DEPOSIT_NOT_FOUND'; end if;
  if d.internal_status = 'COMPLETED' and d.credited_at is not null then return d.amount_kes; end if;
  if d.reconciliation_status <> 'processing' or d.reconciliation_claim_token <> p_claim_token
    or d.provider_checkout_request_id <> p_checkout_request_id
    or d.merchant_request_id <> p_merchant_request_id
    or p_result_code <> 0 or p_amount_kes <> d.amount_kes
    or p_phone_number <> d.phone_number or p_receipt_number is null or length(trim(p_receipt_number)) < 6
    or p_transaction_date is null or p_callback_event_id is null then
    raise exception using errcode = 'P0001', message = 'DARAJA_PAYMENT_VERIFICATION_MISMATCH';
  end if;
  if not exists (
    select 1 from public.mpesa_daraja_callback_events e where e.id = p_callback_event_id
      and e.deposit_id = d.id and e.verification_status = 'pending'
      and e.checkout_request_id = p_checkout_request_id and e.merchant_request_id = p_merchant_request_id
      and e.result_code = 0
      and e.callback_amount = d.amount_kes and e.callback_phone_number = d.phone_number
      and e.mpesa_receipt_number = p_receipt_number
  ) then raise exception using errcode = 'P0001', message = 'DARAJA_CALLBACK_NOT_VERIFIED'; end if;

  select a.id into clearing_account from public.wallet_ledger_accounts a
  where a.account_code = 'PAYHERO_CLEARING' and a.currency = 'KES' and a.user_id is null;
  if clearing_account is null then raise exception using errcode = 'P0001', message = 'CLEARING_ACCOUNT_NOT_CONFIGURED'; end if;
  insert into public.wallet_ledger_accounts(account_code, account_type, currency, user_id)
  values ('USER_WALLET', 'LIABILITY', 'KES', d.user_id)
  on conflict (user_id, account_code, currency) where user_id is not null do nothing;
  select a.id into wallet_account from public.wallet_ledger_accounts a
  where a.account_code = 'USER_WALLET' and a.currency = 'KES' and a.user_id = d.user_id;

  insert into public.wallet_ledger_transactions(reference, deposit_id, currency)
  values ('MPESA-DARAJA-DEPOSIT-' || d.id::text, d.id, 'KES')
  on conflict (deposit_id) where deposit_id is not null do nothing
  returning id into ledger_id;
  if ledger_id is not null then
    insert into public.wallet_ledger_entries(transaction_id, account_id, debit_kes)
    values (ledger_id, clearing_account, d.amount_kes);
    insert into public.wallet_ledger_entries(transaction_id, account_id, credit_kes)
    values (ledger_id, wallet_account, d.amount_kes);
  elsif not exists (select 1 from public.payhero_fx_conversions c where c.deposit_id = d.id) then
    raise exception using errcode = 'P0001', message = 'DEPOSIT_LEDGER_ALREADY_EXISTS';
  end if;

  insert into public.trading_accounts(user_id, account_type, currency, balance, initial_balance)
  values (d.user_id, 'real', 'USD', 0, 0) on conflict (user_id, account_type) do nothing;
  select a.id into trading_account from public.trading_accounts a
  where a.user_id = d.user_id and a.account_type = 'real' and a.currency = 'USD' for update;
  if trading_account is null then raise exception using errcode = 'P0001', message = 'TRADING_ACCOUNT_NOT_CONFIGURED'; end if;

  if not exists (select 1 from public.payhero_fx_conversions c where c.deposit_id = d.id) then
    usd_amount := floor((d.amount_kes::numeric / 125) * 100) / 100;
    converted_kes := usd_amount * 125;
    residual_kes := d.amount_kes - converted_kes;
    insert into public.payhero_fx_conversions
      (deposit_id, user_id, trading_account_id, gross_kes, converted_kes, residual_kes, usd_amount)
    values (d.id, d.user_id, trading_account, d.amount_kes, converted_kes, residual_kes, usd_amount)
    returning id into fx_id;
    if converted_kes > 0 then
      insert into public.wallet_ledger_transactions(reference, deposit_id, currency)
      values ('MPESA-DARAJA-FX-' || d.id::text, null, 'KES') returning id into ledger_id;
      insert into public.wallet_ledger_entries(transaction_id, account_id, debit_kes)
      values (ledger_id, wallet_account, converted_kes);
      insert into public.wallet_ledger_entries(transaction_id, account_id, credit_kes)
      values (ledger_id, clearing_account, converted_kes);
    end if;
    update public.trading_accounts a set balance = a.balance + usd_amount, updated_at = now()
    where a.id = trading_account returning a.balance into balance_after;
    if usd_amount > 0 then
      insert into public.account_transactions
        (user_id, account_id, transaction_type, amount, balance_after, payment_method, reference, description)
      values (d.user_id, trading_account, 'deposit', usd_amount, balance_after, 'M-Pesa (Daraja)',
        'MPESA-DARAJA-USD-' || d.id::text, 'Daraja-verified KES deposit converted at 125 KES per USD');
    end if;
  end if;

  update public.payhero_deposits x set
    internal_status = 'COMPLETED', provider_status = 'SUCCESS', provider_result_code = 0,
    provider_result_description = left(p_result_description, 240), mpesa_receipt_number = p_receipt_number,
    daraja_transaction_date = p_transaction_date, verified_at = coalesce(x.verified_at, now()),
    credited_at = coalesce(x.credited_at, now()), reconciliation_status = 'complete',
    reconciliation_claim_token = null, reconciliation_claimed_at = null,
    next_status_check_at = null, last_status_check_at = now(), failure_reason = null,
    daraja_callback_metadata = coalesce(x.daraja_callback_metadata, '{}'::jsonb) ||
      jsonb_build_object('callbackEventId', p_callback_event_id)
  where x.id = d.id;
  update public.mpesa_daraja_reconciliation_attempts a set status = 'verified', completed_at = now(),
    duration_ms = greatest(0, (extract(epoch from (now() - a.started_at)) * 1000)::integer),
    provider_result_code = 0, provider_result_description = left(p_result_description, 240)
  where a.claim_token = p_claim_token and a.status = 'processing';
  insert into public.mpesa_daraja_payment_audit(deposit_id, action, detail)
  values (d.id, 'wallet_credited', jsonb_build_object('receipt', p_receipt_number, 'amountKes', d.amount_kes));
  update public.mpesa_daraja_callback_events e set processing_status = 'processed',
    verification_status = 'verified', processed_at = now(), error_details = null
  where e.id = p_callback_event_id;
  return d.amount_kes;
end;
$$;

create or replace function public.finish_mpesa_daraja_provider_result(
  p_deposit_id uuid, p_claim_token uuid, p_result_code integer, p_result_description text,
  p_expected_checkout_request_id text, p_expected_merchant_request_id text
)
returns text language plpgsql security definer set search_path = '' as $$
declare d public.payhero_deposits%rowtype; result_status text;
begin
  select * into d from public.payhero_deposits x where x.id = p_deposit_id
    and x.payment_provider = 'MPESA_DARAJA' and x.reconciliation_status = 'processing'
    and x.reconciliation_claim_token = p_claim_token for update;
  if not found then return 'claim_lost'; end if;
  if d.provider_checkout_request_id <> p_expected_checkout_request_id
    or d.merchant_request_id is distinct from p_expected_merchant_request_id then
    raise exception using errcode = 'P0001', message = 'DARAJA_QUERY_ID_MISMATCH';
  end if;
  if p_result_code is null and d.reconciliation_attempts >= 8 then result_status := 'RECONCILIATION_REQUIRED';
  elsif p_result_code is null then result_status := 'retry';
  elsif p_result_code = 1032 then result_status := 'CANCELLED';
  elsif p_result_code = 1037 then result_status := 'EXPIRED';
  elsif p_result_code = 0 then result_status := 'RECONCILIATION_REQUIRED';
  else result_status := 'FAILED'; end if;
  if result_status in ('CANCELLED', 'EXPIRED', 'FAILED') then
    update public.payhero_deposits x set internal_status = result_status,
      provider_status = case when result_status = 'FAILED' then 'FAILED' else 'UNKNOWN' end,
      provider_result_code = p_result_code, provider_result_description = left(p_result_description, 240),
      reconciliation_status = 'complete', reconciliation_claim_token = null,
      reconciliation_claimed_at = null, next_status_check_at = null, last_status_check_at = now(),
      failure_reason = left(coalesce(p_result_description, result_status), 240)
    where x.id = p_deposit_id;
  elsif result_status = 'RECONCILIATION_REQUIRED' and p_result_code = 0 then
    update public.payhero_deposits x set internal_status = 'RECONCILIATION_REQUIRED',
      provider_status = 'SUCCESS', provider_result_code = 0,
      provider_result_description = left(coalesce(p_result_description, 'Daraja query confirmed payment.'), 240),
      reconciliation_status = 'requires_review', reconciliation_claim_token = null,
      reconciliation_claimed_at = null, next_status_check_at = null,
      failure_reason = 'Daraja query confirmed success but callback receipt, amount and phone metadata are missing.'
    where x.id = p_deposit_id;
  elsif result_status = 'RECONCILIATION_REQUIRED' then
    update public.payhero_deposits x set internal_status = 'RECONCILIATION_REQUIRED',
      provider_status = 'UNKNOWN', provider_result_code = null,
      provider_result_description = left(coalesce(p_result_description, 'Daraja query remained inconclusive.'), 240),
      reconciliation_status = 'requires_review', reconciliation_claim_token = null,
      reconciliation_claimed_at = null, next_status_check_at = null,
      failure_reason = 'Daraja query remained inconclusive after the automatic retry limit.'
    where x.id = p_deposit_id;
  else
    update public.payhero_deposits x set internal_status = 'AWAITING_PAYMENT',
      provider_status = 'QUEUED', reconciliation_status = 'retry',
      reconciliation_claim_token = null, reconciliation_claimed_at = null,
      next_status_check_at = now() + interval '5 minutes', last_status_check_at = now(),
      provider_result_description = left(coalesce(p_result_description, 'Daraja query is still processing.'), 240)
    where x.id = p_deposit_id;
  end if;
  update public.mpesa_daraja_reconciliation_attempts a set
    status = case when result_status = 'retry' then 'retry' when result_status = 'RECONCILIATION_REQUIRED' then 'requires_review' else 'verified' end,
    provider_result_code = p_result_code, provider_result_description = left(p_result_description, 240),
    completed_at = now(), duration_ms = greatest(0, (extract(epoch from (now() - a.started_at)) * 1000)::integer)
  where a.claim_token = p_claim_token and a.status = 'processing';
  if result_status in ('CANCELLED', 'EXPIRED', 'FAILED') then
    insert into public.mpesa_daraja_payment_audit(deposit_id, action, detail)
    values (p_deposit_id, 'query_verified', jsonb_build_object('resultCode', p_result_code, 'status', result_status));
  elsif result_status = 'RECONCILIATION_REQUIRED' then
    insert into public.mpesa_daraja_payment_audit(deposit_id, action, detail)
    values (p_deposit_id, 'requires_review', jsonb_build_object('resultCode', p_result_code,
      'reason', case when p_result_code = 0 then 'callback_metadata_missing' else 'provider_query_inconclusive' end));
  end if;
  return result_status;
end;
$$;

create or replace function public.claim_due_mpesa_daraja_deposits(p_batch_size integer default 3)
returns setof public.payhero_deposits
language plpgsql security definer set search_path = '' as $$
begin
  if p_batch_size not between 1 and 3 then raise exception 'INVALID_BATCH_SIZE'; end if;
  return query
  select claimed.* from (
    select x.id from public.payhero_deposits x
    where x.payment_provider = 'MPESA_DARAJA' and x.provider_checkout_request_id is not null
      and x.internal_status in ('AWAITING_PAYMENT', 'VERIFYING', 'RECONCILIATION_REQUIRED')
      and x.reconciliation_status in ('pending', 'retry')
      and x.reconciliation_attempts < 8 and x.next_status_check_at <= now()
      and (x.reconciliation_claimed_at is null or x.reconciliation_claimed_at < now() - interval '90 seconds')
    order by x.next_status_check_at, x.created_at limit p_batch_size for update skip locked
  ) ids
  cross join lateral public.claim_mpesa_daraja_deposit(ids.id, 'cron', false) claimed;
end;
$$;

create or replace function public.get_mpesa_daraja_admin_summary()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'stkPushRequests', count(*),
    'successful', count(*) filter (where d.internal_status = 'COMPLETED'),
    'failed', count(*) filter (where d.internal_status = 'FAILED'),
    'cancelled', count(*) filter (where d.internal_status = 'CANCELLED'),
    'pending', count(*) filter (where d.internal_status in ('INITIATED', 'AWAITING_PAYMENT', 'PROCESSING', 'VERIFYING')),
    'reconciliationRequired', count(*) filter (where d.internal_status = 'RECONCILIATION_REQUIRED'),
    'totalSuccessfulKes', coalesce(sum(d.amount_kes) filter (where d.internal_status = 'COMPLETED'), 0)
  )
  from public.payhero_deposits d where d.payment_provider = 'MPESA_DARAJA';
$$;

create or replace function public.invoke_mpesa_daraja_reconcile()
returns bigint language plpgsql security definer set search_path = '' as $$
declare endpoint text; secret text; request_id bigint;
begin
  select decrypted_secret into endpoint from vault.decrypted_secrets where name = 'traderprofx_payment_reconcile_endpoint' limit 1;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'traderprofx_payment_reconcile_secret' limit 1;
  if endpoint is null or secret is null or length(secret) < 32 then return null; end if;
  select net.http_post(url := endpoint,
    headers := jsonb_build_object('content-type', 'application/json', 'x-payment-reconcile-secret', secret),
    body := jsonb_build_object('source', 'cron'), timeout_milliseconds := 55000) into request_id;
  return request_id;
end;
$$;

revoke all on function public.create_mpesa_daraja_deposit(uuid, text, bigint, text, bigint, bigint, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.claim_mpesa_daraja_deposit(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.finish_mpesa_daraja_retry(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.settle_verified_mpesa_daraja_deposit(uuid, uuid, text, text, integer, text, numeric, text, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.finish_mpesa_daraja_provider_result(uuid, uuid, integer, text, text, text) from public, anon, authenticated;
revoke all on function public.claim_due_mpesa_daraja_deposits(integer) from public, anon, authenticated;
revoke all on function public.get_mpesa_daraja_admin_summary() from public, anon, authenticated;
revoke all on function public.invoke_mpesa_daraja_reconcile() from public, anon, authenticated;
grant execute on function public.create_mpesa_daraja_deposit(uuid, text, bigint, text, bigint, bigint, integer, integer, integer) to service_role;
grant execute on function public.claim_mpesa_daraja_deposit(uuid, text, boolean) to service_role;
grant execute on function public.finish_mpesa_daraja_retry(uuid, uuid, text, integer) to service_role;
grant execute on function public.settle_verified_mpesa_daraja_deposit(uuid, uuid, text, text, integer, text, numeric, text, text, timestamptz, uuid) to service_role;
grant execute on function public.finish_mpesa_daraja_provider_result(uuid, uuid, integer, text, text, text) to service_role;
grant execute on function public.claim_due_mpesa_daraja_deposits(integer) to service_role;
grant execute on function public.get_mpesa_daraja_admin_summary() to service_role;
grant execute on function public.invoke_mpesa_daraja_reconcile() to service_role;

select cron.schedule('traderprofx-daraja-reconciliation', '*/5 * * * *',
  'select public.invoke_mpesa_daraja_reconcile();');

-- Rollback is additive: unschedule the job and remove only Daraja functions/tables/columns.
-- Never drop payhero_deposits, existing ledger tables, PayHero callback events or FX records.
