-- Generate condition-based notifications every 15 minutes, even when nobody is logged in.
create extension if not exists pg_cron;
select cron.schedule('refresh-notifications', '*/15 * * * *', $$select private.refresh_all_notifications()$$)
where not exists (select 1 from cron.job where jobname = 'refresh-notifications');
