-- Unblock server-side real and demo trade placement when immediate/on-demand Deriv settlement
-- is active (removing the brittle 3-minute cron-only lock), allow minor clock drift at entry,
-- and accept the first Deriv historical tick at or within 10s after expiryEpoch for 2s indices.

create or replace function public.place_real_server_trade(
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
      select a.id from public.trading_accounts a where a.user_id = p_user_id and a.account_type = 'real'
    ) then
      raise exception using errcode = 'P0001', message = 'IDEMPOTENCY_ACCOUNT_MISMATCH';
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
  if entry_at_value < now() - interval '15 seconds' or entry_at_value > now() + interval '2 seconds' then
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

  -- Real accounts are created by signup and funded only through verified deposits.
  select * into account_row from public.trading_accounts a
  where a.user_id = p_user_id and a.account_type = 'real' and a.currency = 'USD'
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
     'TRADE-STAKE-' || position_id::text, 'Real trade stake reserved at server-verified Deriv entry tick');

  return jsonb_build_object(
    'positionId', position_id, 'status', 'open', 'accountType', 'real',
    'stake', stake_amount, 'payout', payout_amount, 'entryPrice', round(p_entry_price, instrument_row.decimals),
    'entryDigit', entry_digit, 'expiresAt', expiry_at_value, 'ticksRemaining', p_ticks_duration,
    'balance', balance_after, 'idempotentReplay', false
  );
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
  if entry_at_value < now() - interval '15 seconds' or entry_at_value > now() + interval '2 seconds' then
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

create or replace function public.settle_real_trade_from_deriv_history(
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
  event_row public.real_settlement_events%rowtype;
  formatted_price numeric(20, 8);
  expected_expiry_epoch bigint;
begin
  select * into event_row from public.real_settlement_events e where e.position_id = p_position_id;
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
  expected_expiry_epoch := floor(extract(epoch from position_row.expires_at))::bigint;
  if p_exit_epoch < expected_expiry_epoch or p_exit_epoch > expected_expiry_epoch + 10 then
    raise exception using errcode = '22023', message = 'EXPIRY_TICK_TIMESTAMP_MISMATCH';
  end if;
  if p_exit_price is null or p_exit_price <= 0 then
    raise exception using errcode = '22023', message = 'INVALID_EXPIRY_TICK';
  end if;

  select * into account_row from public.trading_accounts a
  where a.id = position_row.account_id and a.user_id = position_row.user_id and a.account_type = 'real'
  for update;
  if not found then raise exception using errcode = 'P0001', message = 'REAL_ACCOUNT_REQUIRED'; end if;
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
       balance_after, 'TRADE-PAYOUT-' || position_row.id::text, 'Real trade payout from Deriv historical expiry tick');
  end if;

  insert into public.real_settlement_events
    (position_id, user_id, account_id, provider_symbol, provider_tick_epoch, entry_price, exit_price,
     exit_digit, outcome, stake, payout, profit_loss, balance_after)
  values
    (position_row.id, position_row.user_id, account_row.id, position_row.instrument_symbol, p_exit_epoch,
     position_row.entry_price, formatted_price, exit_digit, case when won then 'won' else 'lost' end,
     position_row.stake, position_row.payout,
     case when won then position_row.payout - position_row.stake else -position_row.stake end,
     balance_after);
  update public.real_settlement_attempts a
  set status = 'settled', completed_at = now(), provider_tick_at = to_timestamp(p_exit_epoch),
      duration_ms = greatest(0, (extract(epoch from (now() - a.started_at)) * 1000)::integer), error_code = null
  where a.claim_token = p_claim_token and a.status = 'processing';
  insert into public.notifications (user_id, title, message, type)
  values (
    position_row.user_id,
    case when won then 'Trade Won' else 'Trade Settled' end,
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
  expected_expiry_epoch bigint;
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
  expected_expiry_epoch := floor(extract(epoch from position_row.expires_at))::bigint;
  if p_exit_epoch < expected_expiry_epoch or p_exit_epoch > expected_expiry_epoch + 10 then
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

revoke all on function public.place_real_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer, numeric, bigint) from public, anon, authenticated;
revoke all on function public.place_demo_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer, numeric, bigint) from public, anon, authenticated;
revoke all on function public.settle_real_trade_from_deriv_history(uuid, uuid, numeric, bigint) from public, anon, authenticated;
revoke all on function public.settle_demo_trade_from_deriv_history(uuid, uuid, numeric, bigint) from public, anon, authenticated;
grant execute on function public.place_real_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer, numeric, bigint) to service_role;
grant execute on function public.place_demo_server_trade(uuid, text, text, text, text, smallint, numeric, text, integer, numeric, bigint) to service_role;
grant execute on function public.settle_real_trade_from_deriv_history(uuid, uuid, numeric, bigint) to service_role;
grant execute on function public.settle_demo_trade_from_deriv_history(uuid, uuid, numeric, bigint) to service_role;
