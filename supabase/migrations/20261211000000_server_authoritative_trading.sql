-- Server-only controls and transactional trade execution. Order entry stays off until a
-- persistent worker owns the lease and is publishing fresh Deriv ticks.

insert into public.instruments
  (symbol, name, short_name, category, decimals, base_price, volatility, interval_ms, enabled)
values
  ('1HZ10V', 'Volatility 10 (1s) Index', 'Volatility 10 (1s)', 'Volatility (1s)', 2, 1, 0, 1000, true),
  ('1HZ25V', 'Volatility 25 (1s) Index', 'Volatility 25 (1s)', 'Volatility (1s)', 2, 1, 0, 1000, true),
  ('1HZ50V', 'Volatility 50 (1s) Index', 'Volatility 50 (1s)', 'Volatility (1s)', 2, 1, 0, 1000, true),
  ('1HZ75V', 'Volatility 75 (1s) Index', 'Volatility 75 (1s)', 'Volatility (1s)', 2, 1, 0, 1000, true),
  ('1HZ100V', 'Volatility 100 (1s) Index', 'Volatility 100 (1s)', 'Volatility (1s)', 2, 1, 0, 1000, true),
  ('R_10', 'Volatility 10 Index', 'Volatility 10', 'Volatility', 3, 1, 0, 2000, true),
  ('R_25', 'Volatility 25 Index', 'Volatility 25', 'Volatility', 3, 1, 0, 2000, true),
  ('R_50', 'Volatility 50 Index', 'Volatility 50', 'Volatility', 4, 1, 0, 2000, true),
  ('R_75', 'Volatility 75 Index', 'Volatility 75', 'Volatility', 4, 1, 0, 2000, true),
  ('R_100', 'Volatility 100 Index', 'Volatility 100', 'Volatility', 2, 1, 0, 2000, true)
on conflict (symbol) do nothing;

alter table public.trade_positions
  add column if not exists idempotency_key text;

create unique index if not exists trade_positions_user_idempotency_uq
  on public.trade_positions (user_id, idempotency_key)
  where idempotency_key is not null;

create table if not exists public.market_runtime_settings (
  singleton boolean primary key default true check (singleton),
  market_data_enabled boolean not null default true,
  orders_enabled boolean not null default true,
  tick_stale_threshold_ms integer not null default 8000
    check (tick_stale_threshold_ms between 1000 and 30000),
  minimum_stake numeric(18, 2) not null default 0.35
    check (minimum_stake >= 0.35),
  maximum_stake numeric(18, 2) not null default 5000
    check (maximum_stake >= minimum_stake and maximum_stake <= 5000),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.market_runtime_settings (singleton, market_data_enabled, orders_enabled, tick_stale_threshold_ms)
values (true, true, true, 8000)
on conflict (singleton) do nothing;

create table if not exists public.market_instrument_controls (
  symbol text primary key references public.instruments (symbol) on delete cascade,
  enabled boolean not null default false,
  available boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.market_instrument_controls (symbol, enabled)
select symbol, true from public.instruments
on conflict (symbol) do nothing;

create table if not exists public.market_worker_lease (
  singleton boolean primary key default true check (singleton),
  owner_id uuid not null,
  expires_at timestamptz not null,
  heartbeat_at timestamptz not null default now()
);

create table if not exists public.market_latest_ticks (
  symbol text primary key references public.instruments (symbol) on delete cascade,
  tick_id text not null,
  price numeric(20, 8) not null check (price > 0),
  digit smallint not null check (digit between 0 and 9),
  epoch_at timestamptz not null,
  received_at timestamptz not null,
  worker_id uuid not null
);

create table if not exists public.market_worker_cursors (
  symbol text primary key references public.instruments (symbol) on delete cascade,
  last_tick_id text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.market_admin_audit (
  id bigint generated always as identity primary key,
  actor_user_id uuid not null references public.profiles (id) on delete restrict,
  action text not null check (action in ('runtime_updated', 'instrument_updated')),
  symbol text,
  before_state jsonb not null,
  after_state jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.payhero_fx_conversions (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid not null unique references public.payhero_deposits (id) on delete restrict,
  user_id uuid not null references public.profiles (id) on delete restrict,
  trading_account_id uuid not null references public.trading_accounts (id) on delete restrict,
  gross_kes numeric(18, 2) not null check (gross_kes > 0),
  converted_kes numeric(18, 2) not null check (converted_kes >= 0),
  residual_kes numeric(18, 2) not null check (residual_kes >= 0),
  usd_amount numeric(18, 2) not null check (usd_amount >= 0),
  kes_per_usd numeric(10, 4) not null default 125 check (kes_per_usd = 125),
  created_at timestamptz not null default now(),
  check (gross_kes = converted_kes + residual_kes)
);

alter table public.wallet_ledger_entries
  alter column debit_kes type numeric(18, 2) using debit_kes::numeric,
  alter column credit_kes type numeric(18, 2) using credit_kes::numeric;

alter table public.wallet_ledger_transactions
  alter column deposit_id drop not null;

alter table public.wallet_ledger_transactions
  drop constraint if exists wallet_ledger_transactions_deposit_id_key;

create unique index if not exists wallet_ledger_transactions_deposit_uq
  on public.wallet_ledger_transactions (deposit_id)
  where deposit_id is not null;

create index if not exists trade_positions_open_symbol_idx
  on public.trade_positions (instrument_symbol, entry_at)
  where status = 'open';

create index if not exists account_transactions_user_type_created_idx
  on public.account_transactions (user_id, transaction_type, created_at desc);

-- Ensure service_role has explicit access to schema tables used by backend APIs and workers
grant usage on schema public to service_role;
grant select, insert, update, delete on
  public.profiles,
  public.user_settings,
  public.trading_accounts,
  public.instruments,
  public.trade_positions,
  public.account_transactions,
  public.responsible_trading_limits,
  public.notifications,
  public.support_messages,
  public.referrals,
  public.legal_consents
to service_role;

-- Backfill real USD accounts for existing users and ensure handle_new_user creates one on signup
insert into public.trading_accounts (user_id, account_type, currency, balance, initial_balance)
select p.id, 'real', 'USD', 0, 0
from public.profiles p
on conflict (user_id, account_type) do nothing;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  generated_referral_code text;
begin
  generated_referral_code :=
    'PO-' || upper(substr(replace(new.id::text, '-', ''), 1, 16));

  insert into public.profiles (id, display_name, referral_code)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', ''),
      split_part(coalesce(new.email, ''), '@', 1)
    ),
    generated_referral_code
  )
  on conflict (id) do nothing;

  insert into public.user_settings (user_id) values (new.id)
  on conflict (user_id) do nothing;

  insert into public.responsible_trading_limits (user_id) values (new.id)
  on conflict (user_id) do nothing;

  insert into public.trading_accounts (user_id, account_type, currency, balance, initial_balance)
  values (new.id, 'real', 'USD', 0, 0)
  on conflict (user_id, account_type) do nothing;

  return new;
end;
$$;

alter table public.market_runtime_settings enable row level security;
alter table public.market_instrument_controls enable row level security;
alter table public.market_worker_lease enable row level security;
alter table public.market_latest_ticks enable row level security;
alter table public.market_worker_cursors enable row level security;
alter table public.market_admin_audit enable row level security;
alter table public.payhero_fx_conversions enable row level security;

revoke all on public.market_runtime_settings, public.market_instrument_controls,
  public.market_worker_lease, public.market_latest_ticks, public.market_worker_cursors,
  public.market_admin_audit, public.payhero_fx_conversions from anon, authenticated;
grant select, insert, update, delete on public.market_runtime_settings,
  public.market_instrument_controls, public.market_worker_lease,
  public.market_latest_ticks, public.market_worker_cursors to service_role;
grant select, insert on public.market_admin_audit, public.payhero_fx_conversions to service_role;
grant usage, select on sequence public.market_admin_audit_id_seq to service_role;

create or replace function public.acquire_market_worker_lease(
  p_owner_id uuid,
  p_lease_seconds integer default 30
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  acquired boolean := false;
begin
  if p_lease_seconds < 10 or p_lease_seconds > 120 then
    raise exception using errcode = '22023', message = 'INVALID_LEASE_DURATION';
  end if;

  insert into public.market_worker_lease (singleton, owner_id, expires_at, heartbeat_at)
  values (true, p_owner_id, now() + make_interval(secs => p_lease_seconds), now())
  on conflict (singleton) do update
    set owner_id = excluded.owner_id,
        expires_at = excluded.expires_at,
        heartbeat_at = now()
    where public.market_worker_lease.expires_at <= now()
       or public.market_worker_lease.owner_id = p_owner_id
  returning true into acquired;

  return coalesce(acquired, false);
end;
$$;

create or replace function public.release_market_worker_lease(p_owner_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.market_worker_lease
  where singleton = true and owner_id = p_owner_id;
$$;

create or replace function public.publish_deriv_tick(
  p_owner_id uuid,
  p_symbol text,
  p_tick_id text,
  p_price numeric,
  p_digit smallint,
  p_epoch_at timestamptz,
  p_received_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  runtime public.market_runtime_settings%rowtype;
  existing_tick public.market_latest_ticks%rowtype;
  cursor_updated boolean := false;
  position_row public.trade_positions%rowtype;
  won boolean;
  new_balance numeric(18, 2);
begin
  perform 1 from public.market_worker_lease l
  where l.singleton = true and l.owner_id = p_owner_id and l.expires_at > now()
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'WORKER_LEASE_LOST';
  end if;

  select * into runtime
  from public.market_runtime_settings
  where singleton = true;

  if not found then
    raise exception using errcode = 'P0001', message = 'MARKET_SETTINGS_MISSING';
  end if;
  if not exists (
    select 1 from public.market_instrument_controls c
    where c.symbol = p_symbol and c.enabled and c.available
  ) and not exists (
    select 1 from public.trade_positions p
    where p.instrument_symbol = p_symbol and p.status = 'open'
  ) then
    return false;
  end if;

  if p_price <= 0 or p_digit < 0 or p_digit > 9
     or p_tick_id is null or length(p_tick_id) = 0 or length(p_tick_id) > 160 then
    raise exception using errcode = '22023', message = 'INVALID_TICK';
  end if;

  -- Ignore stale or slightly skewed ticks safely instead of crashing the worker
  if p_received_at > now() + interval '5 seconds'
     or p_received_at < now() - (runtime.tick_stale_threshold_ms * interval '1 millisecond')
     or p_epoch_at > now() + interval '5 seconds'
     or p_epoch_at < now() - interval '30 seconds' then
    return false;
  end if;

  select * into existing_tick
  from public.market_latest_ticks t
  where t.symbol = p_symbol;
  if found and p_epoch_at <= existing_tick.epoch_at then
    return false;
  end if;

  insert into public.market_worker_cursors (symbol, last_tick_id)
  values (p_symbol, p_tick_id)
  on conflict (symbol) do update
    set last_tick_id = excluded.last_tick_id, updated_at = now()
    where public.market_worker_cursors.last_tick_id <> excluded.last_tick_id
  returning true into cursor_updated;

  if not coalesce(cursor_updated, false) then
    return false;
  end if;

  insert into public.market_latest_ticks
    (symbol, tick_id, price, digit, epoch_at, received_at, worker_id)
  values
    (p_symbol, p_tick_id, p_price, p_digit, p_epoch_at, p_received_at, p_owner_id)
  on conflict (symbol) do update
    set tick_id = excluded.tick_id,
        price = excluded.price,
        digit = excluded.digit,
        epoch_at = excluded.epoch_at,
        received_at = excluded.received_at,
        worker_id = excluded.worker_id;

  for position_row in
    select p.* from public.trade_positions p
    where p.instrument_symbol = p_symbol and p.status = 'open'
    order by p.entry_at, p.id
    for update
  loop
    if p_epoch_at <= position_row.entry_at then
      continue;
    end if;

    if position_row.ticks_remaining > 1 then
      update public.trade_positions
      set ticks_remaining = ticks_remaining - 1
      where id = position_row.id;
      continue;
    end if;

    won := case position_row.direction
      when 'EVEN' then p_digit % 2 = 0
      when 'ODD' then p_digit % 2 <> 0
      when 'MATCH' then p_digit = position_row.barrier_digit
      when 'DIFFER' then p_digit <> position_row.barrier_digit
      when 'OVER' then p_digit > position_row.barrier_digit
      when 'UNDER' then p_digit < position_row.barrier_digit
      else false
    end;

    update public.trading_accounts a
    set balance = a.balance + case when won then position_row.payout else 0 end,
        updated_at = now()
    where a.id = position_row.account_id and a.user_id = position_row.user_id
    returning a.balance into new_balance;

    if not found then
      raise exception using errcode = 'P0001', message = 'TRADE_ACCOUNT_MISSING';
    end if;

    update public.trade_positions
    set ticks_remaining = 0,
        exit_price = p_price,
        exit_digit = p_digit,
        exit_at = p_epoch_at,
        status = case when won then 'won' else 'lost' end,
        profit_loss = case
          when won then position_row.payout - position_row.stake
          else -position_row.stake
        end
    where id = position_row.id;

    if won then
      insert into public.account_transactions
        (user_id, account_id, position_id, transaction_type, amount, balance_after,
         reference, description)
      values
        (position_row.user_id, position_row.account_id, position_row.id, 'trade_payout',
         position_row.payout, new_balance, 'TRADE-PAYOUT-' || position_row.id::text,
         'Server-settled trade payout');
    end if;

    insert into public.notifications (user_id, title, message, type)
    values (
      position_row.user_id,
      case when won then 'Trade Won' else 'Trade Settled' end,
      position_row.instrument_symbol || ' ' || position_row.direction ||
      ' settled at digit ' || p_digit::text ||
      case when won
        then ' (+$' || to_char(position_row.payout - position_row.stake, 'FM999999990.00') || ')'
        else ' (-$' || to_char(position_row.stake, 'FM999999990.00') || ')'
      end,
      case when won then 'success' else 'danger' end
    );
  end loop;

  return true;
end;
$$;

create or replace function public.place_server_trade(
  p_user_id uuid,
  p_idempotency_key text,
  p_symbol text,
  p_category text,
  p_direction text,
  p_barrier_digit smallint,
  p_amount numeric,
  p_amount_basis text,
  p_ticks_duration integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  runtime public.market_runtime_settings%rowtype;
  control public.market_instrument_controls%rowtype;
  market_tick public.market_latest_ticks%rowtype;
  account_row public.trading_accounts%rowtype;
  limits public.responsible_trading_limits%rowtype;
  existing_position public.trade_positions%rowtype;
  factor numeric;
  win_probability numeric;
  stake_amount numeric(18, 2);
  payout_amount numeric(18, 2);
  daily_stake numeric(18, 2);
  daily_loss numeric(18, 2);
  position_id uuid;
  balance_after numeric(18, 2);
  active_worker_id uuid;
begin
  if p_user_id is null or p_idempotency_key is null
     or length(p_idempotency_key) < 16 or length(p_idempotency_key) > 128 then
    raise exception using errcode = '22023', message = 'INVALID_TRADE_REQUEST';
  end if;

  select * into existing_position from public.trade_positions
  where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object(
      'positionId', existing_position.id,
      'status', existing_position.status,
      'stake', existing_position.stake,
      'payout', existing_position.payout,
      'entryPrice', existing_position.entry_price,
      'entryDigit', existing_position.entry_digit,
      'ticksRemaining', existing_position.ticks_remaining,
      'idempotentReplay', true
    );
  end if;

  select * into runtime from public.market_runtime_settings
  where singleton = true
  for share;
  if not found or not runtime.orders_enabled or not runtime.market_data_enabled then
    raise exception using errcode = 'P0001', message = 'ORDER_ENTRY_DISABLED';
  end if;
  select l.owner_id into active_worker_id
  from public.market_worker_lease l
  where l.singleton = true and l.expires_at > now()
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'SETTLEMENT_WORKER_UNAVAILABLE';
  end if;

  select * into control from public.market_instrument_controls c
  where c.symbol = p_symbol and c.enabled and c.available
  for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'MARKET_UNAVAILABLE';
  end if;

  select * into market_tick from public.market_latest_ticks t
  where t.symbol = p_symbol;
  if not found or market_tick.received_at < now() - (runtime.tick_stale_threshold_ms * interval '1 millisecond')
     or market_tick.received_at > now() + interval '1 second'
     or market_tick.worker_id <> active_worker_id then
    raise exception using errcode = 'P0001', message = 'STALE_MARKET_QUOTE';
  end if;

  if p_category not in ('even_odd', 'match_differ', 'over_under')
     or p_direction not in ('EVEN', 'ODD', 'MATCH', 'DIFFER', 'OVER', 'UNDER')
     or p_ticks_duration not between 1 and 5
     or p_amount <= 0 or p_amount_basis not in ('stake', 'payout') then
    raise exception using errcode = '22023', message = 'INVALID_TRADE_REQUEST';
  end if;
  if (p_category = 'even_odd' and p_direction not in ('EVEN', 'ODD'))
     or (p_category = 'match_differ' and p_direction not in ('MATCH', 'DIFFER'))
     or (p_category = 'over_under' and p_direction not in ('OVER', 'UNDER')) then
    raise exception using errcode = '22023', message = 'CONTRACT_CATEGORY_MISMATCH';
  end if;
  if p_direction in ('MATCH', 'DIFFER', 'OVER', 'UNDER')
     and (p_barrier_digit is null or p_barrier_digit not between 0 and 9) then
    raise exception using errcode = '22023', message = 'INVALID_BARRIER';
  end if;

  if p_direction in ('EVEN', 'ODD') then
    factor := 1.9522;
  elsif p_direction = 'MATCH' then
    factor := 9.9;
  elsif p_direction = 'DIFFER' then
    factor := 1.109;
  elsif p_direction = 'OVER' then
    if p_barrier_digit >= 9 then
      raise exception using errcode = '22023', message = 'INVALID_BARRIER';
    end if;
    win_probability := (9 - p_barrier_digit)::numeric / 10;
    factor := round(0.952 / win_probability, 4);
  else
    if p_barrier_digit <= 0 then
      raise exception using errcode = '22023', message = 'INVALID_BARRIER';
    end if;
    win_probability := p_barrier_digit::numeric / 10;
    factor := round(0.952 / win_probability, 4);
  end if;

  if p_amount_basis = 'stake' then
    stake_amount := round(p_amount, 2);
    payout_amount := round(stake_amount * factor, 2);
  else
    payout_amount := round(p_amount, 2);
    stake_amount := round(payout_amount / factor, 2);
  end if;
  if stake_amount < runtime.minimum_stake or stake_amount > runtime.maximum_stake then
    raise exception using errcode = 'P0001', message = 'STAKE_OUT_OF_RANGE';
  end if;
  payout_amount := round(stake_amount * factor, 2);

  insert into public.trading_accounts (user_id, account_type, currency, balance, initial_balance)
  values (p_user_id, 'real', 'USD', 0, 0)
  on conflict (user_id, account_type) do nothing;

  select * into account_row from public.trading_accounts a
  where a.user_id = p_user_id and a.account_type = 'real' and a.currency = 'USD'
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'TRADING_ACCOUNT_NOT_FOUND';
  end if;

  select * into existing_position from public.trade_positions
  where user_id = p_user_id and idempotency_key = p_idempotency_key
  for update;
  if found then
    return jsonb_build_object(
      'positionId', existing_position.id,
      'status', existing_position.status,
      'stake', existing_position.stake,
      'payout', existing_position.payout,
      'entryPrice', existing_position.entry_price,
      'entryDigit', existing_position.entry_digit,
      'ticksRemaining', existing_position.ticks_remaining,
      'idempotentReplay', true
    );
  end if;

  select * into limits from public.responsible_trading_limits l
  where l.user_id = p_user_id;
  if found and limits.self_exclusion_until > now() then
    raise exception using errcode = 'P0001', message = 'ACCOUNT_SELF_EXCLUDED';
  end if;
  if found and limits.enabled then
    select coalesce(sum(-t.amount), 0)::numeric(18, 2) into daily_stake
    from public.account_transactions t
    where t.user_id = p_user_id and t.transaction_type = 'trade_stake'
      and t.amount < 0 and t.created_at >= date_trunc('day', now());

    select (
      coalesce((
        select sum(greatest(-p.profit_loss, 0))
        from public.trade_positions p
        where p.user_id = p_user_id and p.status in ('won', 'lost')
          and p.exit_at >= date_trunc('day', now())
      ), 0)
      + coalesce((
        select sum(p.stake)
        from public.trade_positions p
        where p.user_id = p_user_id and p.status = 'open'
          and p.created_at >= date_trunc('day', now())
      ), 0)
    )::numeric(18, 2) into daily_loss;

    if daily_stake + stake_amount > limits.daily_stake_limit then
      raise exception using errcode = 'P0001', message = 'DAILY_STAKE_LIMIT_REACHED';
    end if;
    if daily_loss + stake_amount > limits.daily_loss_limit then
      raise exception using errcode = 'P0001', message = 'DAILY_LOSS_LIMIT_REACHED';
    end if;
  end if;

  if account_row.balance < stake_amount then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_BALANCE';
  end if;

  position_id := gen_random_uuid();
  update public.trading_accounts a
  set balance = a.balance - stake_amount, updated_at = now()
  where a.id = account_row.id and a.balance >= stake_amount
  returning a.balance into balance_after;
  if not found then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_BALANCE';
  end if;

  insert into public.trade_positions
    (id, user_id, account_id, instrument_symbol, contract_category, direction,
     barrier_digit, stake, payout, return_pct, entry_price, entry_digit, entry_at,
     ticks_duration, ticks_remaining, is_auto, idempotency_key)
  values
    (position_id, p_user_id, account_row.id, p_symbol, p_category, p_direction,
     p_barrier_digit, stake_amount, payout_amount, round((factor - 1) * 100, 4),
     market_tick.price, market_tick.digit, market_tick.epoch_at,
     p_ticks_duration, p_ticks_duration, false, p_idempotency_key);

  insert into public.account_transactions
    (user_id, account_id, position_id, transaction_type, amount, balance_after,
     reference, description)
  values
    (p_user_id, account_row.id, position_id, 'trade_stake', -stake_amount,
     balance_after, 'TRADE-STAKE-' || position_id::text, 'Server-accepted trade stake');

  return jsonb_build_object(
    'positionId', position_id,
    'status', 'open',
    'stake', stake_amount,
    'payout', payout_amount,
    'entryPrice', market_tick.price,
    'entryDigit', market_tick.digit,
    'ticksRemaining', p_ticks_duration,
    'balance', balance_after,
    'idempotentReplay', false
  );
end;
$$;

create or replace function public.update_market_runtime_settings(
  p_actor_user_id uuid,
  p_market_data_enabled boolean,
  p_orders_enabled boolean,
  p_tick_stale_threshold_ms integer,
  p_minimum_stake numeric,
  p_maximum_stake numeric
)
returns public.market_runtime_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.market_runtime_settings%rowtype;
  after_row public.market_runtime_settings%rowtype;
begin
  select * into before_row from public.market_runtime_settings
  where singleton = true for update;

  update public.market_runtime_settings
  set market_data_enabled = p_market_data_enabled,
      orders_enabled = p_orders_enabled,
      tick_stale_threshold_ms = p_tick_stale_threshold_ms,
      minimum_stake = p_minimum_stake,
      maximum_stake = p_maximum_stake,
      updated_by = p_actor_user_id,
      updated_at = now()
  where singleton = true
  returning * into after_row;

  insert into public.market_admin_audit
    (actor_user_id, action, before_state, after_state)
  values
    (p_actor_user_id, 'runtime_updated', to_jsonb(before_row), to_jsonb(after_row));

  return after_row;
end;
$$;

create or replace function public.update_market_instrument_control(
  p_actor_user_id uuid,
  p_symbol text,
  p_enabled boolean
)
returns public.market_instrument_controls
language plpgsql
security definer
set search_path = ''
as $$
declare
  before_row public.market_instrument_controls%rowtype;
  after_row public.market_instrument_controls%rowtype;
begin
  select * into before_row from public.market_instrument_controls
  where symbol = p_symbol for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'MARKET_NOT_FOUND';
  end if;

  update public.market_instrument_controls
  set enabled = p_enabled, updated_by = p_actor_user_id, updated_at = now()
  where symbol = p_symbol
  returning * into after_row;

  insert into public.market_admin_audit
    (actor_user_id, action, symbol, before_state, after_state)
  values
    (p_actor_user_id, 'instrument_updated', p_symbol, to_jsonb(before_row), to_jsonb(after_row));

  return after_row;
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
  trading_account_id uuid;
  balance_after numeric(18, 2);
  usd_amount numeric(18, 2);
  converted_kes numeric(18, 2);
  residual_kes numeric(18, 2);
  conversion_transaction_id uuid;
begin
  select d.* into deposit_row
  from public.payhero_deposits d
  where d.id = p_deposit_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'DEPOSIT_NOT_FOUND';
  end if;
  if deposit_row.internal_status <> 'COMPLETED'
     and (deposit_row.provider_status <> 'SUCCESS' or deposit_row.verified_at is null
       or deposit_row.internal_status not in ('VERIFYING', 'AWAITING_PAYMENT', 'RECONCILIATION_REQUIRED'))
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

  select t.id into ledger_transaction_id
  from public.wallet_ledger_transactions t
  where t.deposit_id = deposit_row.id;

  if ledger_transaction_id is null then
    insert into public.wallet_ledger_transactions (reference, deposit_id, currency)
    values ('PAYHERO-DEPOSIT-' || deposit_row.id::text, deposit_row.id, 'KES')
    returning id into ledger_transaction_id;

    insert into public.wallet_ledger_entries (transaction_id, account_id, debit_kes)
    values (ledger_transaction_id, clearing_account_id, deposit_row.amount_kes);
    insert into public.wallet_ledger_entries (transaction_id, account_id, credit_kes)
    values (ledger_transaction_id, wallet_account_id, deposit_row.amount_kes);

    update public.payhero_deposits
    set internal_status = 'COMPLETED',
        credited_at = coalesce(credited_at, now()),
        failure_reason = null,
        next_status_check_at = null
    where id = deposit_row.id;
  end if;

  if exists (
    select 1 from public.payhero_fx_conversions c where c.deposit_id = deposit_row.id
  ) then
    return deposit_row.amount_kes;
  end if;

  insert into public.trading_accounts (user_id, account_type, currency, balance, initial_balance)
  values (deposit_row.user_id, 'real', 'USD', 0, 0)
  on conflict (user_id, account_type) do nothing;

  select a.id into trading_account_id
  from public.trading_accounts a
  where a.user_id = deposit_row.user_id and a.account_type = 'real' and a.currency = 'USD'
  for update;
  if trading_account_id is null then
    raise exception using errcode = 'P0001', message = 'TRADING_ACCOUNT_NOT_CONFIGURED';
  end if;

  usd_amount := floor((deposit_row.amount_kes::numeric / 125) * 100) / 100;
  converted_kes := usd_amount * 125;
  residual_kes := deposit_row.amount_kes - converted_kes;

  insert into public.payhero_fx_conversions
    (deposit_id, user_id, trading_account_id, gross_kes, converted_kes, residual_kes, usd_amount)
  values
    (deposit_row.id, deposit_row.user_id, trading_account_id, deposit_row.amount_kes,
     converted_kes, residual_kes, usd_amount);

  if converted_kes > 0 then
    insert into public.wallet_ledger_transactions (reference, deposit_id, currency)
    values ('PAYHERO-FX-' || deposit_row.id::text, null, 'KES')
    returning id into conversion_transaction_id;

    insert into public.wallet_ledger_entries (transaction_id, account_id, debit_kes)
    values (conversion_transaction_id, wallet_account_id, converted_kes);
    insert into public.wallet_ledger_entries (transaction_id, account_id, credit_kes)
    values (conversion_transaction_id, clearing_account_id, converted_kes);
  end if;

  update public.trading_accounts a
  set balance = a.balance + usd_amount, updated_at = now()
  where a.id = trading_account_id
  returning a.balance into balance_after;

  if usd_amount > 0 then
    insert into public.account_transactions
      (user_id, account_id, transaction_type, amount, balance_after, payment_method,
       reference, description)
    values
      (deposit_row.user_id, trading_account_id, 'deposit', usd_amount, balance_after,
       'PayHero', 'PAYHERO-USD-' || deposit_row.id::text,
       'Verified gross KES deposit converted at 125 KES per USD');
  end if;

  return deposit_row.amount_kes;
end;
$$;

drop function if exists public.get_payhero_kes_balance(uuid);

create function public.get_payhero_kes_balance(p_user_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.credit_kes - e.debit_kes), 0)::numeric(18, 2)
  from public.wallet_ledger_entries e
  join public.wallet_ledger_accounts a on a.id = e.account_id
  where a.user_id = p_user_id
    and a.account_code = 'USER_WALLET'
    and a.currency = 'KES';
$$;

revoke all on function public.acquire_market_worker_lease(uuid, integer)
  from public, anon, authenticated;
revoke all on function public.release_market_worker_lease(uuid)
  from public, anon, authenticated;
revoke all on function public.publish_deriv_tick(uuid, text, text, numeric, smallint, timestamptz, timestamptz)
  from public, anon, authenticated;
revoke all on function public.place_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer)
  from public, anon, authenticated;
revoke all on function public.update_market_runtime_settings(uuid, boolean, boolean, integer, numeric, numeric)
  from public, anon, authenticated;
revoke all on function public.update_market_instrument_control(uuid, text, boolean)
  from public, anon, authenticated;
revoke all on function public.post_verified_payhero_deposit(uuid)
  from public, anon, authenticated;
revoke all on function public.get_payhero_kes_balance(uuid)
  from public, anon, authenticated;

grant execute on function public.acquire_market_worker_lease(uuid, integer) to service_role;
grant execute on function public.release_market_worker_lease(uuid) to service_role;
grant execute on function public.publish_deriv_tick(uuid, text, text, numeric, smallint, timestamptz, timestamptz)
  to service_role;
grant execute on function public.place_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer)
  to service_role;
grant execute on function public.update_market_runtime_settings(uuid, boolean, boolean, integer, numeric, numeric)
  to service_role;
grant execute on function public.update_market_instrument_control(uuid, text, boolean)
  to service_role;
grant execute on function public.post_verified_payhero_deposit(uuid) to service_role;
grant execute on function public.get_payhero_kes_balance(uuid) to service_role;
