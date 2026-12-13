-- Serverless settlement for demo/trial trades. Real-money trade execution is
-- disabled until a separately verified provider execution system is available.

alter table public.trade_positions
  add column if not exists expires_at timestamptz,
  add column if not exists settlement_state text not null default 'manual_review',
  add column if not exists settlement_attempt_count integer not null default 0,
  add column if not exists settlement_next_retry_at timestamptz,
  add column if not exists settlement_claim_token uuid,
  add column if not exists settlement_claimed_at timestamptz,
  add column if not exists settlement_last_error text;

alter table public.trade_positions
  drop constraint if exists trade_positions_settlement_state_check;
alter table public.trade_positions
  add constraint trade_positions_settlement_state_check
  check (settlement_state in ('pending', 'processing', 'retry', 'settled', 'failed', 'manual_review'));

alter table public.market_admin_audit
  drop constraint if exists market_admin_audit_action_check;
alter table public.market_admin_audit
  add constraint market_admin_audit_action_check
  check (action in ('runtime_updated', 'instrument_updated', 'settlement_retry'));

alter table public.user_settings alter column selected_account set default 'demo';
update public.user_settings set selected_account = 'demo' where selected_account = 'real';
update public.market_runtime_settings
set market_data_enabled = true, orders_enabled = true, updated_at = now()
where singleton = true;
update public.market_instrument_controls
set enabled = true, available = true, updated_at = now();

update public.trade_positions p
set settlement_state = 'manual_review',
    settlement_last_error = 'Legacy position requires administrator review before any demo-only settlement.'
where p.status = 'open'
  and p.settlement_state = 'manual_review';

update public.trade_positions
set settlement_state = 'settled'
where status in ('won', 'lost');

create index if not exists trade_positions_demo_settlement_due_idx
  on public.trade_positions (expires_at, settlement_next_retry_at, created_at)
  where status = 'open' and settlement_state in ('pending', 'retry', 'processing');

create table if not exists public.demo_settlement_attempts (
  id uuid primary key default gen_random_uuid(),
  position_id uuid not null references public.trade_positions (id) on delete restrict,
  claim_token uuid not null unique,
  source text not null check (source in ('user', 'cron')),
  attempt_number integer not null check (attempt_number > 0),
  status text not null check (status in ('processing', 'settled', 'retry', 'failed', 'timeout')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  duration_ms integer,
  requested_expiry_at timestamptz not null,
  provider_tick_at timestamptz,
  provider_symbol text not null,
  error_code text,
  created_at timestamptz not null default now(),
  unique (position_id, attempt_number)
);

create index if not exists demo_settlement_attempts_position_created_idx
  on public.demo_settlement_attempts (position_id, created_at desc);
create index if not exists demo_settlement_attempts_status_created_idx
  on public.demo_settlement_attempts (status, created_at desc);

create table if not exists public.demo_settlement_events (
  id uuid primary key default gen_random_uuid(),
  position_id uuid not null unique references public.trade_positions (id) on delete restrict,
  user_id uuid not null references public.profiles (id) on delete restrict,
  account_id uuid not null references public.trading_accounts (id) on delete restrict,
  provider text not null default 'deriv_ticks_history' check (provider = 'deriv_ticks_history'),
  provider_symbol text not null,
  provider_tick_epoch bigint not null,
  entry_price numeric(20, 8) not null check (entry_price > 0),
  exit_price numeric(20, 8) not null check (exit_price > 0),
  exit_digit smallint not null check (exit_digit between 0 and 9),
  outcome text not null check (outcome in ('won', 'lost')),
  stake numeric(18, 2) not null,
  payout numeric(18, 2) not null,
  profit_loss numeric(18, 2) not null,
  balance_after numeric(18, 2) not null check (balance_after >= 0),
  settled_at timestamptz not null default now()
);

create table if not exists public.demo_settlement_processor_runs (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('user', 'cron')),
  status text not null check (status in ('running', 'completed', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  duration_ms integer,
  claimed_count integer not null default 0,
  settled_count integer not null default 0,
  retry_count integer not null default 0,
  failed_count integer not null default 0,
  deriv_error_count integer not null default 0,
  error_code text
);

create index if not exists demo_settlement_processor_runs_started_idx
  on public.demo_settlement_processor_runs (started_at desc);

alter table public.demo_settlement_attempts enable row level security;
alter table public.demo_settlement_events enable row level security;
alter table public.demo_settlement_processor_runs enable row level security;
revoke all on public.demo_settlement_attempts, public.demo_settlement_events,
  public.demo_settlement_processor_runs from anon, authenticated;
grant select, insert, update on public.demo_settlement_attempts to service_role;
grant select, insert, update on public.demo_settlement_events to service_role;
grant select, insert, update on public.demo_settlement_processor_runs to service_role;

-- Provision an isolated trial wallet without modifying or crediting real accounts.
insert into public.trading_accounts (user_id, account_type, currency, balance, initial_balance)
select p.id, 'demo', 'USD', 10000, 10000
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
  values (new.id, 'real', 'USD', 0, 0), (new.id, 'demo', 'USD', 10000, 10000)
  on conflict (user_id, account_type) do nothing;

  return new;
end;
$$;

create or replace function public.ensure_demo_trading_account(p_user_id uuid)
returns public.trading_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_row public.trading_accounts%rowtype;
begin
  if p_user_id is null or not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception using errcode = '22023', message = 'INVALID_USER';
  end if;
  insert into public.trading_accounts (user_id, account_type, currency, balance, initial_balance)
  values (p_user_id, 'demo', 'USD', 10000, 10000)
  on conflict (user_id, account_type) do nothing;
  select * into account_row
  from public.trading_accounts a
  where a.user_id = p_user_id and a.account_type = 'demo' and a.currency = 'USD';
  return account_row;
end;
$$;

create or replace function public.reset_demo_trading_account(p_user_id uuid)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  account_row public.trading_accounts%rowtype;
  balance_after numeric(18, 2);
  adjustment numeric(18, 2);
begin
  perform public.ensure_demo_trading_account(p_user_id);
  select * into account_row
  from public.trading_accounts a
  where a.user_id = p_user_id and a.account_type = 'demo' and a.currency = 'USD'
  for update;
  if exists (select 1 from public.trade_positions p where p.account_id = account_row.id and p.status = 'open') then
    raise exception using errcode = 'P0001', message = 'DEMO_TRADES_OPEN';
  end if;
  adjustment := 10000 - account_row.balance;
  update public.trading_accounts a
  set balance = 10000, initial_balance = 10000, updated_at = now()
  where a.id = account_row.id
  returning a.balance into balance_after;
  insert into public.account_transactions
    (user_id, account_id, transaction_type, amount, balance_after, reference, description)
  values
    (p_user_id, account_row.id, 'demo_reset', adjustment, balance_after,
     'DEMO-RESET-' || gen_random_uuid()::text, 'Demo trial balance reset to USD 10,000');
  return balance_after;
end;
$$;

create or replace function public.place_demo_server_trade(
  p_user_id uuid,
  p_idempotency_key text,
  p_symbol text,
  p_category text,
  p_direction text,
  p_barrier_digit smallint,
  p_amount numeric,
  p_amount_basis text,
  p_ticks_duration integer,
  p_entry_price numeric,
  p_entry_epoch bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  runtime public.market_runtime_settings%rowtype;
  control public.market_instrument_controls%rowtype;
  instrument_row public.instruments%rowtype;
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
  entry_digit smallint;
  entry_at_value timestamptz;
  expiry_at_value timestamptz;
begin
  if p_user_id is null or p_idempotency_key is null
     or length(p_idempotency_key) < 16 or length(p_idempotency_key) > 128
     or p_symbol is null or p_category is null or p_direction is null
     or p_ticks_duration is null or p_amount_basis is null
     or p_amount is null or p_amount <= 0 or p_entry_price is null or p_entry_price <= 0
     or p_entry_epoch is null then
    raise exception using errcode = '22023', message = 'INVALID_TRADE_REQUEST';
  end if;

  select * into existing_position from public.trade_positions
  where user_id = p_user_id and idempotency_key = p_idempotency_key;
  if found then
    if existing_position.account_id not in (
      select a.id from public.trading_accounts a where a.user_id = p_user_id and a.account_type = 'demo'
    ) then
      raise exception using errcode = 'P0001', message = 'REAL_MONEY_TRADING_DISABLED';
    end if;
    return jsonb_build_object(
      'positionId', existing_position.id, 'status', existing_position.status,
      'stake', existing_position.stake, 'payout', existing_position.payout,
      'entryPrice', existing_position.entry_price, 'entryDigit', existing_position.entry_digit,
      'expiresAt', existing_position.expires_at, 'balance', null,
      'idempotentReplay', true
    );
  end if;

  select * into runtime from public.market_runtime_settings where singleton = true for share;
  if not found or not runtime.orders_enabled or not runtime.market_data_enabled then
    raise exception using errcode = 'P0001', message = 'ORDER_ENTRY_DISABLED';
  end if;
  if not exists (
    select 1 from public.demo_settlement_processor_runs r
    where r.source = 'cron' and r.status in ('completed', 'partial')
      and r.completed_at >= now() - interval '3 minutes'
  ) then
    raise exception using errcode = 'P0001', message = 'SETTLEMENT_PROCESSOR_UNAVAILABLE';
  end if;
  select * into control from public.market_instrument_controls c
  where c.symbol = p_symbol and c.enabled for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'MARKET_UNAVAILABLE';
  end if;
  select * into instrument_row from public.instruments i
  where i.symbol = p_symbol and i.enabled;
  if not found then
    raise exception using errcode = 'P0001', message = 'MARKET_UNAVAILABLE';
  end if;
  entry_at_value := to_timestamp(p_entry_epoch);
  if entry_at_value < now() - interval '10 seconds' or entry_at_value > now() + interval '1 second' then
    raise exception using errcode = 'P0001', message = 'STALE_MARKET_QUOTE';
  end if;
  entry_digit := mod(
    floor(round(p_entry_price, instrument_row.decimals) * power(10::numeric, instrument_row.decimals))::bigint,
    10
  )::smallint;
  expiry_at_value := entry_at_value + (instrument_row.interval_ms * p_ticks_duration) * interval '1 millisecond';

  if p_category not in ('even_odd', 'match_differ', 'over_under')
     or p_direction not in ('EVEN', 'ODD', 'MATCH', 'DIFFER', 'OVER', 'UNDER')
     or p_ticks_duration not between 1 and 5 or p_amount_basis not in ('stake', 'payout') then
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
  else
    stake_amount := round(p_amount / factor, 2);
  end if;
  if stake_amount < runtime.minimum_stake or stake_amount > runtime.maximum_stake then
    raise exception using errcode = 'P0001', message = 'STAKE_OUT_OF_RANGE';
  end if;
  payout_amount := round(stake_amount * factor, 2);

  perform public.ensure_demo_trading_account(p_user_id);
  select * into account_row from public.trading_accounts a
  where a.user_id = p_user_id and a.account_type = 'demo' and a.currency = 'USD'
  for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'TRADING_ACCOUNT_NOT_FOUND';
  end if;

  select * into limits from public.responsible_trading_limits l where l.user_id = p_user_id;
  if found and limits.self_exclusion_until > now() then
    raise exception using errcode = 'P0001', message = 'ACCOUNT_SELF_EXCLUDED';
  end if;
  if found and limits.enabled then
    select coalesce(sum(-t.amount), 0)::numeric(18, 2) into daily_stake
    from public.account_transactions t
    where t.account_id = account_row.id and t.transaction_type = 'trade_stake'
      and t.amount < 0 and t.created_at >= date_trunc('day', now());
    select (
      coalesce((select sum(greatest(-p.profit_loss, 0))
        from public.trade_positions p where p.account_id = account_row.id
          and p.status in ('won', 'lost') and p.exit_at >= date_trunc('day', now())), 0)
      + coalesce((select sum(p.stake) from public.trade_positions p
        where p.account_id = account_row.id and p.status = 'open'
          and p.created_at >= date_trunc('day', now())), 0)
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
  update public.trading_accounts a set balance = a.balance - stake_amount, updated_at = now()
  where a.id = account_row.id and a.balance >= stake_amount returning a.balance into balance_after;
  if not found then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_BALANCE';
  end if;
  insert into public.trade_positions
    (id, user_id, account_id, instrument_symbol, contract_category, direction, barrier_digit,
     stake, payout, return_pct, entry_price, entry_digit, entry_at, ticks_duration,
     ticks_remaining, is_auto, idempotency_key, expires_at, settlement_state)
  values
    (position_id, p_user_id, account_row.id, p_symbol, p_category, p_direction, p_barrier_digit,
     stake_amount, payout_amount, round((factor - 1) * 100, 4), round(p_entry_price, instrument_row.decimals),
     entry_digit, entry_at_value, p_ticks_duration, p_ticks_duration, false, p_idempotency_key,
     expiry_at_value, 'pending');
  insert into public.account_transactions
    (user_id, account_id, position_id, transaction_type, amount, balance_after, reference, description)
  values
    (p_user_id, account_row.id, position_id, 'trade_stake', -stake_amount, balance_after,
     'TRADE-STAKE-' || position_id::text, 'Demo trade stake reserved at server-verified Deriv entry tick');

  return jsonb_build_object(
    'positionId', position_id, 'status', 'open', 'accountType', 'demo',
    'stake', stake_amount, 'payout', payout_amount, 'entryPrice', round(p_entry_price, instrument_row.decimals),
    'entryDigit', entry_digit, 'expiresAt', expiry_at_value, 'ticksRemaining', p_ticks_duration,
    'balance', balance_after, 'idempotentReplay', false
  );
end;
$$;

create or replace function public.claim_due_demo_settlements(
  p_position_id uuid default null,
  p_user_id uuid default null,
  p_batch_size integer default 5,
  p_source text default 'cron'
)
returns setof public.trade_positions
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_source not in ('user', 'cron') or p_batch_size not between 1 and 10 then
    raise exception using errcode = '22023', message = 'INVALID_SETTLEMENT_CLAIM';
  end if;

  update public.demo_settlement_attempts a
  set status = 'timeout', completed_at = now(), duration_ms = greatest(0, (extract(epoch from (now() - a.started_at)) * 1000)::integer),
      error_code = 'PROCESSOR_TIMEOUT'
  where a.status = 'processing'
    and a.claim_token in (
      select p.settlement_claim_token from public.trade_positions p
      where p.status = 'open' and p.settlement_state = 'processing'
        and p.settlement_claimed_at < now() - interval '60 seconds'
    );

  update public.trade_positions p
  set settlement_state = 'manual_review', settlement_claim_token = null, settlement_claimed_at = null,
      settlement_last_error = 'Retry limit reached after a processor timeout.'
  where p.status = 'open' and p.settlement_state = 'processing'
    and p.settlement_claimed_at < now() - interval '60 seconds'
    and p.settlement_attempt_count >= 8
    and exists (select 1 from public.trading_accounts a where a.id = p.account_id and a.account_type = 'demo');

  return query
  with candidates as (
    select p.id
    from public.trade_positions p
    join public.trading_accounts a on a.id = p.account_id and a.user_id = p.user_id
    where p.status = 'open' and a.account_type = 'demo'
      and p.expires_at is not null and p.expires_at <= now()
      and (p_position_id is null or p.id = p_position_id)
      and (p_user_id is null or p.user_id = p_user_id)
      and p.settlement_attempt_count < 8
      and (
        (p.settlement_state in ('pending', 'retry') and coalesce(p.settlement_next_retry_at, now()) <= now())
        or (p.settlement_state = 'processing' and p.settlement_claimed_at < now() - interval '60 seconds')
      )
    order by p.expires_at, p.id
    limit p_batch_size
    for update of p skip locked
  ), claimed as (
    update public.trade_positions p
    set settlement_state = 'processing',
        settlement_attempt_count = p.settlement_attempt_count + 1,
        settlement_next_retry_at = null,
        settlement_claim_token = gen_random_uuid(),
        settlement_claimed_at = now(),
        settlement_last_error = null
    from candidates c
    where p.id = c.id
    returning p.*
  ), logged as (
    insert into public.demo_settlement_attempts
      (position_id, claim_token, source, attempt_number, status, requested_expiry_at, provider_symbol)
    select c.id, c.settlement_claim_token, p_source, c.settlement_attempt_count, 'processing', c.expires_at, c.instrument_symbol
    from claimed c
    returning position_id
  )
  select c.* from claimed c join logged l on l.position_id = c.id;
end;
$$;

create or replace function public.finish_demo_settlement_retry(
  p_position_id uuid,
  p_claim_token uuid,
  p_error_code text,
  p_retryable boolean default true
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  position_row public.trade_positions%rowtype;
  next_state text;
  delay_seconds integer;
begin
  select * into position_row from public.trade_positions p
  where p.id = p_position_id and p.status = 'open'
    and p.settlement_state = 'processing' and p.settlement_claim_token = p_claim_token
  for update;
  if not found then return 'claim_lost'; end if;

  next_state := case
    when not p_retryable then 'failed'
    when position_row.settlement_attempt_count >= 8 then 'manual_review'
    else 'retry'
  end;
  delay_seconds := case position_row.settlement_attempt_count
    when 1 then 10 when 2 then 20 when 3 then 45 when 4 then 90 when 5 then 180 else 300 end;

  update public.trade_positions p
  set settlement_state = next_state,
      settlement_next_retry_at = case when next_state = 'retry' then now() + make_interval(secs => delay_seconds) else null end,
      settlement_claim_token = null,
      settlement_claimed_at = null,
      settlement_last_error = left(coalesce(p_error_code, 'SETTLEMENT_ERROR'), 80)
  where p.id = p_position_id;
  update public.demo_settlement_attempts a
  set status = case when next_state in ('retry', 'manual_review') then 'retry' else 'failed' end,
      completed_at = now(),
      duration_ms = greatest(0, (extract(epoch from (now() - a.started_at)) * 1000)::integer),
      error_code = left(coalesce(p_error_code, 'SETTLEMENT_ERROR'), 80)
  where a.claim_token = p_claim_token and a.status = 'processing';
  return next_state;
end;
$$;

create or replace function public.settle_demo_trade_from_deriv_history(
  p_position_id uuid,
  p_claim_token uuid,
  p_exit_price numeric,
  p_exit_epoch bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  position_row public.trade_positions%rowtype;
  instrument_row public.instruments%rowtype;
  account_row public.trading_accounts%rowtype;
  won boolean;
  exit_digit smallint;
  balance_after numeric(18, 2);
  event_row public.demo_settlement_events%rowtype;
  formatted_price numeric(20, 8);
begin
  select * into event_row from public.demo_settlement_events e where e.position_id = p_position_id;
  if found then
    return jsonb_build_object('positionId', p_position_id, 'status', event_row.outcome,
      'exitPrice', event_row.exit_price, 'exitDigit', event_row.exit_digit,
      'profitLoss', event_row.profit_loss, 'balance', event_row.balance_after, 'idempotentReplay', true);
  end if;

  select * into position_row from public.trade_positions p
  where p.id = p_position_id and p.status = 'open'
    and p.settlement_state = 'processing' and p.settlement_claim_token = p_claim_token
  for update;
  if not found then raise exception using errcode = 'P0001', message = 'SETTLEMENT_CLAIM_LOST'; end if;
  if position_row.expires_at > now() then
    raise exception using errcode = 'P0001', message = 'TRADE_NOT_EXPIRED';
  end if;
  if p_exit_epoch <> floor(extract(epoch from position_row.expires_at))::bigint then
    raise exception using errcode = '22023', message = 'EXPIRY_TICK_TIMESTAMP_MISMATCH';
  end if;
  if p_exit_price is null or p_exit_price <= 0 then
    raise exception using errcode = '22023', message = 'INVALID_EXPIRY_TICK';
  end if;

  select * into account_row from public.trading_accounts a
  where a.id = position_row.account_id and a.user_id = position_row.user_id and a.account_type = 'demo'
  for update;
  if not found then raise exception using errcode = 'P0001', message = 'DEMO_ACCOUNT_REQUIRED'; end if;
  select * into instrument_row from public.instruments i where i.symbol = position_row.instrument_symbol;
  if not found then raise exception using errcode = 'P0001', message = 'INSTRUMENT_NOT_FOUND'; end if;

  formatted_price := round(p_exit_price, instrument_row.decimals);
  exit_digit := mod(
    floor(formatted_price * power(10::numeric, instrument_row.decimals))::bigint,
    10
  )::smallint;
  won := case position_row.direction
    when 'EVEN' then exit_digit % 2 = 0
    when 'ODD' then exit_digit % 2 <> 0
    when 'MATCH' then exit_digit = position_row.barrier_digit
    when 'DIFFER' then exit_digit <> position_row.barrier_digit
    when 'OVER' then exit_digit > position_row.barrier_digit
    when 'UNDER' then exit_digit < position_row.barrier_digit
    else false
  end;

  update public.trading_accounts a
  set balance = a.balance + case when won then position_row.payout else 0 end, updated_at = now()
  where a.id = account_row.id returning a.balance into balance_after;
  update public.trade_positions p
  set ticks_remaining = 0,
      exit_price = formatted_price,
      exit_digit = exit_digit,
      exit_at = to_timestamp(p_exit_epoch),
      status = case when won then 'won' else 'lost' end,
      settlement_state = 'settled',
      settlement_last_error = null,
      settlement_claim_token = null,
      settlement_claimed_at = null,
      profit_loss = case when won then position_row.payout - position_row.stake else -position_row.stake end
  where p.id = position_row.id;

  if won then
    insert into public.account_transactions
      (user_id, account_id, position_id, transaction_type, amount, balance_after, reference, description)
    values
      (position_row.user_id, account_row.id, position_row.id, 'trade_payout', position_row.payout,
       balance_after, 'TRADE-PAYOUT-' || position_row.id::text, 'Demo trade payout from Deriv historical expiry tick');
  end if;

  insert into public.demo_settlement_events
    (position_id, user_id, account_id, provider_symbol, provider_tick_epoch, entry_price, exit_price,
     exit_digit, outcome, stake, payout, profit_loss, balance_after)
  values
    (position_row.id, position_row.user_id, account_row.id, position_row.instrument_symbol, p_exit_epoch,
     position_row.entry_price, formatted_price, exit_digit, case when won then 'won' else 'lost' end,
     position_row.stake, position_row.payout,
     case when won then position_row.payout - position_row.stake else -position_row.stake end,
     balance_after);
  update public.demo_settlement_attempts a
  set status = 'settled', completed_at = now(), provider_tick_at = to_timestamp(p_exit_epoch),
      duration_ms = greatest(0, (extract(epoch from (now() - a.started_at)) * 1000)::integer), error_code = null
  where a.claim_token = p_claim_token and a.status = 'processing';
  insert into public.notifications (user_id, title, message, type)
  values (
    position_row.user_id,
    case when won then 'Demo Trade Won' else 'Demo Trade Settled' end,
    position_row.instrument_symbol || ' ' || position_row.direction || ' settled at digit ' || exit_digit::text ||
      case when won then ' (+$' || to_char(position_row.payout - position_row.stake, 'FM999999990.00') || ')'
      else ' (-$' || to_char(position_row.stake, 'FM999999990.00') || ')' end,
    case when won then 'success' else 'danger' end
  );

  return jsonb_build_object('positionId', position_row.id, 'status', case when won then 'won' else 'lost' end,
    'exitPrice', formatted_price, 'exitDigit', exit_digit,
    'profitLoss', case when won then position_row.payout - position_row.stake else -position_row.stake end,
    'balance', balance_after, 'idempotentReplay', false);
end;
$$;

create or replace function public.retry_demo_trade_settlement(p_position_id uuid, p_actor_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  prior_state text;
begin
  select p.settlement_state into prior_state
  from public.trade_positions p
  join public.trading_accounts a on a.id = p.account_id and a.user_id = p.user_id
  where p.id = p_position_id and a.account_type = 'demo' and p.status = 'open'
    and p.expires_at <= now() and p.settlement_state in ('failed', 'manual_review')
  for update of p;
  if not found then return false; end if;
  update public.trade_positions p
  set settlement_state = 'pending', settlement_attempt_count = 0, settlement_next_retry_at = null,
      settlement_claim_token = null, settlement_claimed_at = null, settlement_last_error = null
  where p.id = p_position_id;
  insert into public.market_admin_audit (actor_user_id, action, symbol, before_state, after_state)
  select p_actor_user_id, 'settlement_retry', p.instrument_symbol,
    jsonb_build_object('positionId', p.id, 'previousState', prior_state),
    jsonb_build_object('positionId', p.id, 'settlementState', 'pending')
  from public.trade_positions p where p.id = p_position_id;
  return true;
end;
$$;

-- Retire legacy live-tick settlement and real-account trade creation.
create or replace function public.publish_deriv_tick(
  p_owner_id uuid, p_symbol text, p_tick_id text, p_price numeric, p_digit smallint,
  p_epoch_at timestamptz, p_received_at timestamptz
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = 'LEGACY_TICK_SETTLEMENT_DISABLED';
end;
$$;

create or replace function public.place_server_trade(
  p_user_id uuid, p_idempotency_key text, p_symbol text, p_category text, p_direction text,
  p_barrier_digit smallint, p_amount numeric, p_amount_basis text, p_ticks_duration integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = 'REAL_MONEY_TRADING_DISABLED';
end;
$$;

revoke all on function public.ensure_demo_trading_account(uuid) from public, anon, authenticated;
revoke all on function public.reset_demo_trading_account(uuid) from public, anon, authenticated;
revoke all on function public.place_demo_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer, numeric, bigint)
  from public, anon, authenticated;
revoke all on function public.claim_due_demo_settlements(uuid, uuid, integer, text) from public, anon, authenticated;
revoke all on function public.finish_demo_settlement_retry(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.settle_demo_trade_from_deriv_history(uuid, uuid, numeric, bigint)
  from public, anon, authenticated;
revoke all on function public.retry_demo_trade_settlement(uuid, uuid) from public, anon, authenticated;
revoke all on function public.publish_deriv_tick(uuid, text, text, numeric, smallint, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.place_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.ensure_demo_trading_account(uuid) to service_role;
grant execute on function public.reset_demo_trading_account(uuid) to service_role;
grant execute on function public.place_demo_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer, numeric, bigint)
  to service_role;
grant execute on function public.claim_due_demo_settlements(uuid, uuid, integer, text) to service_role;
grant execute on function public.finish_demo_settlement_retry(uuid, uuid, text, boolean) to service_role;
grant execute on function public.settle_demo_trade_from_deriv_history(uuid, uuid, numeric, bigint) to service_role;
grant execute on function public.retry_demo_trade_settlement(uuid, uuid) to service_role;

-- The service-role-only pg_cron job is harmless until the endpoint and secret are
-- added to Vault using supabase/serverless_settlement_setup.sql.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create extension if not exists supabase_vault with schema vault;

create or replace function public.invoke_demo_settlement_processor()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  endpoint text;
  processor_secret text;
  request_id bigint;
begin
  select s.decrypted_secret into endpoint
  from vault.decrypted_secrets s where s.name = 'traderprofx_settlement_endpoint' limit 1;
  select s.decrypted_secret into processor_secret
  from vault.decrypted_secrets s where s.name = 'traderprofx_settlement_secret' limit 1;
  if endpoint is null or processor_secret is null or length(processor_secret) < 32 then
    return null;
  end if;
  select net.http_post(
    url := endpoint,
    headers := jsonb_build_object('content-type', 'application/json', 'x-settlement-secret', processor_secret),
    body := jsonb_build_object('source', 'cron'),
    timeout_milliseconds := 55000
  ) into request_id;
  return request_id;
end;
$$;
revoke all on function public.invoke_demo_settlement_processor() from public, anon, authenticated;
grant execute on function public.invoke_demo_settlement_processor() to service_role;

select cron.schedule(
  'traderprofx-demo-settlement',
  '* * * * *',
  'select public.invoke_demo_settlement_processor();'
);
