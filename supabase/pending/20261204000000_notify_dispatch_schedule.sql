-- PENDING (not applied): the 15-minute delivery scheduler, held back from 20261130000000_notification_delivery.sql.
-- Apply only together with deploying notify-dispatch. Before applying, create the Vault secret and give the same value to the
-- Edge Function as DISPATCH_SECRET:  select vault.create_secret('<random 40+ chars>', 'notify_dispatch_secret');
-- 4. schedule ---------------------------------------------------------------------------
create extension if not exists pg_net;
select cron.unschedule('notify-dispatch') where exists (select 1 from cron.job where jobname = 'notify-dispatch');
select cron.schedule('notify-dispatch', '*/15 * * * *', $job$
  select private.queue_deliveries();
  select net.http_post(
    url := 'https://ovvfncpbasnerrpqngkh.supabase.co/functions/v1/notify-dispatch',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-dispatch-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'notify_dispatch_secret')),
    body := '{}'::jsonb);
$job$);
