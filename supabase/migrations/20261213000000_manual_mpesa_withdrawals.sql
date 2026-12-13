-- Manual M-Pesa withdrawals: reserve USD at request time; an administrator
-- records whether the manual M-Pesa payment was sent or the request was rejected.

alter table public.account_transactions
  drop constraint if exists account_transactions_transaction_type_check;
alter table public.account_transactions
  add constraint account_transactions_transaction_type_check
  check (transaction_type in (
    'trade_stake', 'trade_payout', 'deposit', 'withdrawal', 'withdrawal_refund', 'demo_reset'
  ));

create table if not exists public.withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete restrict,
  account_id uuid not null references public.trading_accounts (id) on delete restrict,
  transaction_id uuid not null unique references public.account_transactions (id) on delete restrict,
  amount_usd numeric(18, 2) not null check (amount_usd >= 5 and amount_usd <= 25000),
  mpesa_phone text not null check (mpesa_phone ~ '^254[17][0-9]{8}$'),
  idempotency_key text not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'rejected')),
  admin_note text,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

create index if not exists withdrawal_requests_status_created_idx
  on public.withdrawal_requests (status, created_at desc);
create index if not exists withdrawal_requests_user_created_idx
  on public.withdrawal_requests (user_id, created_at desc);

create table if not exists public.withdrawal_admin_audit (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.withdrawal_requests (id) on delete restrict,
  actor_user_id uuid not null references public.profiles (id) on delete restrict,
  action text not null check (action in ('marked_paid', 'rejected')),
  note text not null default '',
  created_at timestamptz not null default now()
);

alter table public.withdrawal_requests enable row level security;
alter table public.withdrawal_admin_audit enable row level security;
revoke all on public.withdrawal_requests, public.withdrawal_admin_audit from anon, authenticated;
grant select, insert, update, delete on public.withdrawal_requests, public.withdrawal_admin_audit to service_role;
grant usage, select on sequence public.withdrawal_admin_audit_id_seq to service_role;

create or replace function public.create_mpesa_withdrawal_request(
  p_user_id uuid,
  p_idempotency_key text,
  p_amount_usd numeric,
  p_mpesa_phone text
)
returns public.withdrawal_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_row public.trading_accounts%rowtype;
  request_row public.withdrawal_requests%rowtype;
  transaction_row_id uuid;
  next_balance numeric(18, 2);
begin
  if p_user_id is null
     or p_idempotency_key is null
     or length(p_idempotency_key) < 16
     or length(p_idempotency_key) > 128
     or p_amount_usd is null
     or p_amount_usd <> round(p_amount_usd, 2)
     or p_amount_usd < 5
     or p_amount_usd > 25000
     or p_mpesa_phone is null
     or p_mpesa_phone !~ '^254[17][0-9]{8}$' then
    raise exception using errcode = '22023', message = 'INVALID_WITHDRAWAL_REQUEST';
  end if;

  select * into request_row from public.withdrawal_requests
  where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if request_row.amount_usd <> p_amount_usd or request_row.mpesa_phone <> p_mpesa_phone then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT';
    end if;
    return request_row;
  end if;

  select * into account_row from public.trading_accounts
  where user_id = p_user_id and account_type = 'real' and currency = 'USD'
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'TRADING_ACCOUNT_NOT_FOUND';
  end if;

  -- A concurrent retry may have waited for this account lock; check again so it
  -- cannot reserve the same withdrawal twice.
  select * into request_row from public.withdrawal_requests
  where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if request_row.amount_usd <> p_amount_usd or request_row.mpesa_phone <> p_mpesa_phone then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_CONFLICT';
    end if;
    return request_row;
  end if;

  update public.trading_accounts
  set balance = balance - p_amount_usd, updated_at = now()
  where id = account_row.id and balance >= p_amount_usd
  returning balance into next_balance;
  if not found then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_BALANCE';
  end if;

  insert into public.account_transactions
    (user_id, account_id, transaction_type, amount, balance_after, payment_method,
     reference, status, description)
  values
    (p_user_id, account_row.id, 'withdrawal', -p_amount_usd, next_balance, 'M-Pesa',
     'WITHDRAWAL-' || p_idempotency_key, 'pending', 'Manual M-Pesa withdrawal request')
  returning id into transaction_row_id;

  insert into public.withdrawal_requests
    (user_id, account_id, transaction_id, amount_usd, mpesa_phone, idempotency_key)
  values
    (p_user_id, account_row.id, transaction_row_id, p_amount_usd, p_mpesa_phone, p_idempotency_key)
  returning * into request_row;

  return request_row;
end;
$$;

create or replace function public.resolve_mpesa_withdrawal_request(
  p_actor_user_id uuid,
  p_request_id uuid,
  p_action text,
  p_note text
)
returns public.withdrawal_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_row public.withdrawal_requests%rowtype;
  account_row public.trading_accounts%rowtype;
  next_balance numeric(18, 2);
begin
  if p_actor_user_id is null or p_request_id is null or p_action is null
     or p_action not in ('paid', 'rejected')
     or (p_action = 'rejected' and length(trim(coalesce(p_note, ''))) < 3) then
    raise exception using errcode = '22023', message = 'INVALID_WITHDRAWAL_REVIEW';
  end if;

  select * into request_row from public.withdrawal_requests
  where id = p_request_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'WITHDRAWAL_NOT_FOUND';
  end if;
  if request_row.status <> 'pending' then
    raise exception using errcode = 'P0001', message = 'WITHDRAWAL_ALREADY_REVIEWED';
  end if;

  if p_action = 'rejected' then
    select * into account_row from public.trading_accounts
    where id = request_row.account_id for update;
    update public.trading_accounts
    set balance = balance + request_row.amount_usd, updated_at = now()
    where id = request_row.account_id
    returning balance into next_balance;

    update public.account_transactions
    set status = 'failed'
    where id = request_row.transaction_id;

    insert into public.account_transactions
      (user_id, account_id, transaction_type, amount, balance_after, payment_method,
       reference, status, description)
    values
      (request_row.user_id, request_row.account_id, 'withdrawal_refund', request_row.amount_usd,
       next_balance, 'M-Pesa', 'WITHDRAWAL-REFUND-' || request_row.id::text,
       'completed', 'Rejected withdrawal request; reserved funds returned');
  else
    update public.account_transactions set status = 'completed'
    where id = request_row.transaction_id;
  end if;

  update public.withdrawal_requests
  set status = p_action,
      admin_note = nullif(trim(coalesce(p_note, '')), ''),
      reviewed_by = p_actor_user_id,
      reviewed_at = now()
  where id = request_row.id
  returning * into request_row;

  insert into public.withdrawal_admin_audit (request_id, actor_user_id, action, note)
  values (
    request_row.id,
    p_actor_user_id,
    case when p_action = 'paid' then 'marked_paid' else 'rejected' end,
    trim(coalesce(p_note, ''))
  );

  return request_row;
end;
$$;

revoke all on function public.create_mpesa_withdrawal_request(uuid, text, numeric, text)
  from public, anon, authenticated;
revoke all on function public.resolve_mpesa_withdrawal_request(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.create_mpesa_withdrawal_request(uuid, text, numeric, text)
  to service_role;
grant execute on function public.resolve_mpesa_withdrawal_request(uuid, uuid, text, text)
  to service_role;
