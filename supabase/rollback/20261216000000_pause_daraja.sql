-- Operational rollback for the Daraja rollout. This stops scheduled Daraja
-- reconciliation without deleting deposits, callbacks, audit, wallet, FX, or
-- transaction records. Also set MPESA_DEPOSITS_ENABLED=false in Vercel to stop
-- new STK Push requests while preserving callbacks and existing status access.
select cron.unschedule(jobid)
from cron.job
where jobname = 'traderprofx-daraja-reconciliation';
