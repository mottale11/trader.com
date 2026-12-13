-- Update the stored platform label to match the Traderprofx rebrand.

alter table public.user_settings
  drop constraint if exists user_settings_platform_mode_check;

update public.user_settings
set platform_mode = 'Traderprofx Trader'
where platform_mode = 'PalOption Trader';

alter table public.user_settings
  alter column platform_mode set default 'Traderprofx Trader';

alter table public.user_settings
  add constraint user_settings_platform_mode_check
  check (platform_mode = 'Traderprofx Trader');
