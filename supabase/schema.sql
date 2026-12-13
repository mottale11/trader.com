-- Traderprofx Supabase schema
-- Run in the Supabase SQL Editor on a new project.
-- Trading balances and financial records are read-only to browser clients.
-- Use trusted server-side code or audited RPCs for balance/trade/payment writes.

create extension if not exists pgcrypto;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  country text not null default '',
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  phone text not null default '',
  referral_code text not null unique,
  referred_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  theme text not null default 'dark' check (theme in ('dark', 'light')),
  sound_enabled boolean not null default true,
  language text not null default 'EN' check (language in ('EN', 'FR', 'ES', 'DE')),
  selected_account text not null default 'real' check (selected_account in ('demo', 'real')),
  platform_mode text not null default 'Traderprofx Trader'
    check (platform_mode = 'Traderprofx Trader'),
  chart_style text not null default 'area' check (chart_style in ('area', 'line', 'candle')),
  timeframe text not null default '1m' check (timeframe in ('1T', '1m', '5m', '15m', '1h')),
  indicators jsonb not null default '{"sma14":false,"ema9":false,"bollinger":false}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.trading_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  account_type text not null check (account_type in ('demo', 'real')),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  balance numeric(18, 2) not null default 0 check (balance >= 0),
  initial_balance numeric(18, 2) not null default 0 check (initial_balance >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, account_type),
  unique (id, user_id)
);

create table public.instruments (
  symbol text primary key,
  name text not null,
  short_name text not null,
  category text not null check (category in ('Volatility (1s)', 'Volatility', 'Jump Indices')),
  decimals smallint not null check (decimals between 0 and 8),
  base_price numeric(20, 8) not null check (base_price > 0),
  volatility numeric(12, 8) not null check (volatility >= 0),
  interval_ms integer not null check (interval_ms > 0),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.trade_positions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  account_id uuid not null,
  instrument_symbol text not null references public.instruments (symbol),
  contract_category text not null check (contract_category in ('even_odd', 'match_differ', 'over_under')),
  direction text not null check (direction in ('EVEN', 'ODD', 'MATCH', 'DIFFER', 'OVER', 'UNDER')),
  barrier_digit smallint check (barrier_digit between 0 and 9),
  stake numeric(18, 2) not null check (stake > 0),
  payout numeric(18, 2) not null check (payout >= 0),
  return_pct numeric(8, 4) not null default 0 check (return_pct >= 0),
  entry_price numeric(20, 8) not null check (entry_price > 0),
  entry_digit smallint not null check (entry_digit between 0 and 9),
  entry_at timestamptz not null default now(),
  ticks_duration integer not null check (ticks_duration > 0),
  ticks_remaining integer not null check (ticks_remaining >= 0),
  exit_price numeric(20, 8) check (exit_price > 0),
  exit_digit smallint check (exit_digit between 0 and 9),
  exit_at timestamptz,
  status text not null default 'open' check (status in ('open', 'won', 'lost')),
  profit_loss numeric(18, 2) not null default 0,
  is_auto boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (account_id, user_id)
    references public.trading_accounts (id, user_id) on delete cascade
);

create table public.account_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  account_id uuid not null,
  position_id uuid references public.trade_positions (id) on delete set null,
  transaction_type text not null check (
    transaction_type in ('trade_stake', 'trade_payout', 'deposit', 'withdrawal', 'withdrawal_refund', 'demo_reset')
  ),
  amount numeric(18, 2) not null,
  balance_after numeric(18, 2) not null check (balance_after >= 0),
  payment_method text,
  reference text not null unique,
  status text not null default 'completed' check (status in ('completed', 'pending', 'failed')),
  description text not null default '',
  created_at timestamptz not null default now(),
  foreign key (account_id, user_id)
    references public.trading_accounts (id, user_id) on delete cascade
);

create table public.responsible_trading_limits (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  enabled boolean not null default false,
  daily_stake_limit numeric(18, 2) not null default 5000 check (daily_stake_limit >= 0),
  daily_loss_limit numeric(18, 2) not null default 1000 check (daily_loss_limit >= 0),
  session_time_limit_mins integer not null default 120 check (session_time_limit_mins >= 0),
  self_exclusion_until timestamptz,
  updated_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  message text not null default '',
  type text not null check (type in ('success', 'danger', 'info', 'warning')),
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create table public.support_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  sender text not null check (sender in ('user', 'support', 'system')),
  message text not null check (length(message) between 1 and 5000),
  created_at timestamptz not null default now()
);

create table public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_user_id uuid not null references public.profiles (id) on delete cascade,
  referred_user_id uuid not null unique references public.profiles (id) on delete cascade,
  referral_code text not null,
  status text not null default 'registered' check (status in ('registered', 'qualified', 'rewarded')),
  created_at timestamptz not null default now(),
  check (referrer_user_id <> referred_user_id)
);

create table public.legal_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  document_type text not null check (document_type in ('terms', 'privacy')),
  document_version text not null,
  accepted_at timestamptz not null default now(),
  unique (user_id, document_type, document_version)
);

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

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create trigger settings_set_updated_at
  before update on public.user_settings
  for each row execute function public.set_updated_at();

create trigger accounts_set_updated_at
  before update on public.trading_accounts
  for each row execute function public.set_updated_at();

create trigger limits_set_updated_at
  before update on public.responsible_trading_limits
  for each row execute function public.set_updated_at();

create index trade_positions_user_created_idx
  on public.trade_positions (user_id, created_at desc);
create index trade_positions_account_status_idx
  on public.trade_positions (account_id, status);
create index account_transactions_user_created_idx
  on public.account_transactions (user_id, created_at desc);
create index account_transactions_account_created_idx
  on public.account_transactions (account_id, created_at desc);
create index notifications_user_created_idx
  on public.notifications (user_id, created_at desc);
create index support_messages_user_created_idx
  on public.support_messages (user_id, created_at);
create index referrals_referrer_created_idx
  on public.referrals (referrer_user_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.user_settings enable row level security;
alter table public.trading_accounts enable row level security;
alter table public.instruments enable row level security;
alter table public.trade_positions enable row level security;
alter table public.account_transactions enable row level security;
alter table public.responsible_trading_limits enable row level security;
alter table public.notifications enable row level security;
alter table public.support_messages enable row level security;
alter table public.referrals enable row level security;
alter table public.legal_consents enable row level security;

create policy "Users read own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);
create policy "Users update own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "Users read own settings"
  on public.user_settings for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users update own settings"
  on public.user_settings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users read own accounts"
  on public.trading_accounts for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Anyone can read enabled instruments"
  on public.instruments for select to anon, authenticated
  using (enabled);

create policy "Users read own positions"
  on public.trade_positions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users read own transactions"
  on public.account_transactions for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users read own trading limits"
  on public.responsible_trading_limits for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users create own trading limits"
  on public.responsible_trading_limits for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update own trading limits"
  on public.responsible_trading_limits for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users read own notifications"
  on public.notifications for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users mark own notifications read"
  on public.notifications for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users read own support messages"
  on public.support_messages for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users send own support messages"
  on public.support_messages for insert to authenticated
  with check ((select auth.uid()) = user_id and sender = 'user');

create policy "Users read their referrals"
  on public.referrals for select to authenticated
  using ((select auth.uid()) in (referrer_user_id, referred_user_id));

create policy "Users read own legal consents"
  on public.legal_consents for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users record own legal consents"
  on public.legal_consents for insert to authenticated
  with check ((select auth.uid()) = user_id);

revoke all on public.profiles from anon, authenticated;
revoke all on public.user_settings from anon, authenticated;
revoke all on public.trading_accounts from anon, authenticated;
revoke all on public.instruments from anon, authenticated;
revoke all on public.trade_positions from anon, authenticated;
revoke all on public.account_transactions from anon, authenticated;
revoke all on public.responsible_trading_limits from anon, authenticated;
revoke all on public.notifications from anon, authenticated;
revoke all on public.support_messages from anon, authenticated;
revoke all on public.referrals from anon, authenticated;
revoke all on public.legal_consents from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (display_name, country, currency, phone) on public.profiles to authenticated;
grant select on public.user_settings to authenticated;
grant update (theme, sound_enabled, language, selected_account, platform_mode, chart_style, timeframe, indicators)
  on public.user_settings to authenticated;
grant select on public.trading_accounts to authenticated;
grant select on public.instruments to anon, authenticated;
grant select on public.trade_positions to authenticated;
grant select on public.account_transactions to authenticated;
grant select on public.responsible_trading_limits to authenticated;
grant insert (user_id, enabled, daily_stake_limit, daily_loss_limit, session_time_limit_mins, self_exclusion_until)
  on public.responsible_trading_limits to authenticated;
grant update (enabled, daily_stake_limit, daily_loss_limit, session_time_limit_mins, self_exclusion_until)
  on public.responsible_trading_limits to authenticated;
grant select on public.notifications to authenticated;
grant update (is_read, read_at) on public.notifications to authenticated;
grant select on public.support_messages to authenticated;
grant insert (user_id, sender, message) on public.support_messages to authenticated;
grant select on public.referrals to authenticated;
grant select on public.legal_consents to authenticated;
grant insert (user_id, document_type, document_version) on public.legal_consents to authenticated;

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

-- Trigger functions are executable by the auth trigger, not by API clients.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
