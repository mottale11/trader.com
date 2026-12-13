-- Run this in the Supabase SQL Editor after creating the admin's Auth user.
-- Create the Auth user in Supabase Dashboard > Authentication > Users.

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;
revoke all on public.admin_users from anon, authenticated;
grant select on public.admin_users to authenticated;

drop policy if exists "Admins can read their own access" on public.admin_users;
create policy "Admins can read their own access"
  on public.admin_users for select to authenticated
  using ((select auth.uid()) = user_id);

-- Add the provisioned account to the admin allowlist. Run after creating the
-- Auth user; this inserts no password or other credential into SQL.
insert into public.admin_users (user_id)
select id
from auth.users
where lower(email) = lower('modevkenya@gmail.com')
on conflict (user_id) do nothing;

-- The server-side admin API checks this trusted Auth metadata claim. Refresh the
-- admin's session after running this update so the new claim enters the JWT.
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
  || jsonb_build_object('role', 'finance_admin')
where lower(email) = lower('modevkenya@gmail.com');
