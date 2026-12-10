-- Apply after supabase/schema.sql. Payment and ledger writes are server-only.
create table public.payhero_deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete restrict,
  amount_kes bigint not null check (amount_kes > 0),
  currency text not null default 'KES' check (currency = 'KES'),
  phone_number text not null check (phone_number ~ '^254[17][0-9]{8}$'),
  payment_provider text not null default 'payhero' check (payment_provider = 'payhero'),
  provider_reference text,
  provider_checkout_request_id text,
  external_reference text not null unique,
  idempotency_key text not null,
  mpesa_receipt_number text,
  provider_status text not null default 'NOT_SUBMITTED'
    check (provider_status in ('NOT_SUBMITTED', 'QUEUED', 'SUCCESS', 'FAILED', 'UNKNOWN')),
  provider_metadata jsonb not null default '{}'::jsonb,
  internal_status text not null default 'INITIATED'
    check (internal_status in (
      'INITIATED', 'AWAITING_PAYMENT', 'VERIFYING', 'COMPLETED', 'FAILED',
      'CANCELLED', 'EXPIRED', 'RECONCILIATION_REQUIRED'
    )),
  provider_fee_kes numeric(12, 2) check (provider_fee_kes is null or provider_fee_kes >= 0),
  callback_received_at timestamptz,
  verified_at timestamptz,
  credited_at timestamptz,
  failure_reason text,
  status_poll_attempts integer not null default 0 check (status_poll_attempts >= 0),
  next_status_check_at timestamptz,
  last_status_check_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create unique index payhero_deposits_provider_reference_uq
  on public.payhero_deposits (provider_reference)
  where provider_reference is not null;
create unique index payhero_deposits_checkout_request_uq
  on public.payhero_deposits (provider_checkout_request_id)
  where provider_checkout_request_id is not null;
create unique index payhero_deposits_mpesa_receipt_uq
  on public.payhero_deposits (mpesa_receipt_number)
  where mpesa_receipt_number is not null;
create index payhero_deposits_user_created_idx
  on public.payhero_deposits (user_id, created_at desc);
create index payhero_deposits_reconcile_idx
  on public.payhero_deposits (next_status_check_at)
  where internal_status in ('AWAITING_PAYMENT', 'VERIFYING', 'RECONCILIATION_REQUIRED');

create table public.payhero_callback_events (
  id uuid primary key default gen_random_uuid(),
  event_fingerprint text not null unique check (length(event_fingerprint) = 64),
  deposit_id uuid references public.payhero_deposits (id) on delete set null,
  redacted_payload jsonb not null,
  verification_status text not null default 'UNVERIFIED'
    check (verification_status in ('UNVERIFIED', 'VERIFIED', 'FAILED')),
  processing_status text not null default 'RECEIVED'
    check (processing_status in ('RECEIVED', 'PROCESSED', 'IGNORED', 'RETRY')),
  error_details text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index payhero_callback_events_deposit_received_idx
  on public.payhero_callback_events (deposit_id, received_at desc);

create table public.wallet_ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  account_code text not null,
  account_type text not null check (account_type in ('ASSET', 'LIABILITY')),
  currency text not null check (currency = 'KES'),
  user_id uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  check (
    (account_code = 'PAYHERO_CLEARING' and account_type = 'ASSET' and user_id is null)
    or (account_code = 'USER_WALLET' and account_type = 'LIABILITY' and user_id is not null)
  )
);
create unique index wallet_ledger_system_account_uq
  on public.wallet_ledger_accounts (account_code, currency)
  where user_id is null;
create unique index wallet_ledger_user_account_uq
  on public.wallet_ledger_accounts (user_id, account_code, currency)
  where user_id is not null;

create table public.wallet_ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  deposit_id uuid not null unique references public.payhero_deposits (id) on delete restrict,
  currency text not null check (currency = 'KES'),
  created_at timestamptz not null default now()
);

create table public.wallet_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.wallet_ledger_transactions (id) on delete restrict,
  account_id uuid not null references public.wallet_ledger_accounts (id) on delete restrict,
  debit_kes bigint not null default 0 check (debit_kes >= 0),
  credit_kes bigint not null default 0 check (credit_kes >= 0),
  created_at timestamptz not null default now(),
  check ((debit_kes > 0 and credit_kes = 0) or (credit_kes > 0 and debit_kes = 0))
);
create index wallet_ledger_entries_account_created_idx
  on public.wallet_ledger_entries (account_id, created_at desc);
create index wallet_ledger_entries_transaction_idx
  on public.wallet_ledger_entries (transaction_id);

insert into public.wallet_ledger_accounts (account_code, account_type, currency)
values ('PAYHERO_CLEARING', 'ASSET', 'KES')
on conflict do nothing;

create trigger payhero_deposits_set_updated_at
  before update on public.payhero_deposits
  for each row execute function public.set_updated_at();

create or replace function public.reject_wallet_ledger_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Wallet ledger entries are immutable';
end;
$$;

create trigger wallet_ledger_transactions_immutable
  before update or delete on public.wallet_ledger_transactions
  for each row execute function public.reject_wallet_ledger_mutation();
create trigger wallet_ledger_entries_immutable
  before update or delete on public.wallet_ledger_entries
  for each row execute function public.reject_wallet_ledger_mutation();

create or replace function public.create_payhero_deposit(
  p_user_id uuid,
  p_idempotency_key text,
  p_amount_kes bigint,
  p_phone_number text,
  p_max_user_requests integer default 5,
  p_max_phone_requests integer default 3,
  p_rate_window_seconds integer default 900
)
returns table (deposit_id uuid, is_new boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.payhero_deposits%rowtype;
  user_requests integer;
  phone_requests integer;
begin
  if p_user_id is null
    or p_amount_kes <= 0
    or p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,100}$'
    or p_phone_number !~ '^254[17][0-9]{8}$'
    or p_max_user_requests < 1
    or p_max_phone_requests < 1
    or p_rate_window_seconds < 1
  then
    raise exception using errcode = '22023', message = 'INVALID_DEPOSIT_REQUEST';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_user_id::text), hashtext(p_idempotency_key));
  select d.* into existing
  from public.payhero_deposits d
  where d.user_id = p_user_id and d.idempotency_key = p_idempotency_key;

  if found then
    if existing.amount_kes <> p_amount_kes or existing.phone_number <> p_phone_number then
      raise exception using errcode = '22023', message = 'IDEMPOTENCY_KEY_REUSED';
    end if;
    return query select existing.id, false;
    return;
  end if;

  select count(*) into user_requests
  from public.payhero_deposits d
  where d.user_id = p_user_id
    and d.created_at > now() - make_interval(secs => p_rate_window_seconds);
  if user_requests >= p_max_user_requests then
    raise exception using errcode = 'P0001', message = 'DEPOSIT_USER_RATE_LIMIT';
  end if;

  select count(*) into phone_requests
  from public.payhero_deposits d
  where d.phone_number = p_phone_number
    and d.created_at > now() - make_interval(secs => p_rate_window_seconds);
  if phone_requests >= p_max_phone_requests then
    raise exception using errcode = 'P0001', message = 'DEPOSIT_PHONE_RATE_LIMIT';
  end if;

  insert into public.payhero_deposits (
    user_id, amount_kes, phone_number, idempotency_key, external_reference
  )
  values (
    p_user_id,
    p_amount_kes,
    p_phone_number,
    p_idempotency_key,
    'PODEP-' || upper(replace(gen_random_uuid()::text, '-', ''))
  )
  returning id into deposit_id;

  is_new := true;
  return next;
end;
$$;

create or replace function public.post_verified_payhero_deposit(p_deposit_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  deposit_row public.payhero_deposits%rowtype;
  clearing_account_id uuid;
  wallet_account_id uuid;
  ledger_transaction_id uuid;
begin
  select d.* into deposit_row
  from public.payhero_deposits d
  where d.id = p_deposit_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'DEPOSIT_NOT_FOUND';
  end if;
  if deposit_row.internal_status = 'COMPLETED' then
    return deposit_row.amount_kes;
  end if;
  if deposit_row.provider_status <> 'SUCCESS' or deposit_row.verified_at is null
    or deposit_row.internal_status not in ('VERIFYING', 'AWAITING_PAYMENT', 'RECONCILIATION_REQUIRED')
  then
    raise exception using errcode = 'P0001', message = 'DEPOSIT_NOT_VERIFIED';
  end if;

  select a.id into clearing_account_id
  from public.wallet_ledger_accounts a
  where a.account_code = 'PAYHERO_CLEARING' and a.currency = 'KES' and a.user_id is null;
  if clearing_account_id is null then
    raise exception using errcode = 'P0001', message = 'CLEARING_ACCOUNT_NOT_CONFIGURED';
  end if;

  insert into public.wallet_ledger_accounts (account_code, account_type, currency, user_id)
  values ('USER_WALLET', 'LIABILITY', 'KES', deposit_row.user_id)
  on conflict (user_id, account_code, currency) where user_id is not null do nothing;

  select a.id into wallet_account_id
  from public.wallet_ledger_accounts a
  where a.account_code = 'USER_WALLET'
    and a.currency = 'KES'
    and a.user_id = deposit_row.user_id;

  insert into public.wallet_ledger_transactions (reference, deposit_id, currency)
  values ('PAYHERO-DEPOSIT-' || deposit_row.id::text, deposit_row.id, 'KES')
  on conflict (deposit_id) do nothing
  returning id into ledger_transaction_id;

  if ledger_transaction_id is null then
    raise exception using errcode = 'P0001', message = 'DEPOSIT_LEDGER_ALREADY_EXISTS';
  end if;

  insert into public.wallet_ledger_entries (transaction_id, account_id, debit_kes)
  values (ledger_transaction_id, clearing_account_id, deposit_row.amount_kes);
  insert into public.wallet_ledger_entries (transaction_id, account_id, credit_kes)
  values (ledger_transaction_id, wallet_account_id, deposit_row.amount_kes);

  update public.payhero_deposits
  set internal_status = 'COMPLETED',
      credited_at = now(),
      failure_reason = null,
      next_status_check_at = null
  where id = deposit_row.id;

  return deposit_row.amount_kes;
end;
$$;

create or replace function public.get_payhero_kes_balance(p_user_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.credit_kes - e.debit_kes), 0)::bigint
  from public.wallet_ledger_entries e
  join public.wallet_ledger_accounts a on a.id = e.account_id
  where a.user_id = p_user_id
    and a.account_code = 'USER_WALLET'
    and a.currency = 'KES';
$$;

alter table public.payhero_deposits enable row level security;
alter table public.payhero_callback_events enable row level security;
alter table public.wallet_ledger_accounts enable row level security;
alter table public.wallet_ledger_transactions enable row level security;
alter table public.wallet_ledger_entries enable row level security;

revoke all on public.payhero_deposits, public.payhero_callback_events,
  public.wallet_ledger_accounts, public.wallet_ledger_transactions,
  public.wallet_ledger_entries from anon, authenticated;
grant select, insert, update on public.payhero_deposits to service_role;
grant select, insert, update on public.payhero_callback_events to service_role;
grant select, insert on public.wallet_ledger_accounts to service_role;
grant select, insert on public.wallet_ledger_transactions to service_role;
grant select, insert on public.wallet_ledger_entries to service_role;

revoke all on function public.create_payhero_deposit(uuid, text, bigint, text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.create_payhero_deposit(uuid, text, bigint, text, integer, integer, integer)
  to service_role;
revoke all on function public.post_verified_payhero_deposit(uuid) from public, anon, authenticated;
grant execute on function public.post_verified_payhero_deposit(uuid) to service_role;
revoke all on function public.get_payhero_kes_balance(uuid) from public, anon, authenticated;
grant execute on function public.get_payhero_kes_balance(uuid) to service_role;
revoke all on function public.reject_wallet_ledger_mutation() from public, anon, authenticated;
grant execute on function public.reject_wallet_ledger_mutation() to service_role;
