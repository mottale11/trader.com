-- Enable market data and order entry configuration. Actual order readiness still
-- requires the server settlement worker to hold a current lease and publish ticks.

update public.market_runtime_settings
set market_data_enabled = true,
    orders_enabled = true,
    updated_at = now()
where singleton = true;

update public.market_instrument_controls
set enabled = true,
    updated_at = now();
