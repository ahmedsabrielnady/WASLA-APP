-- TEST only (applied on wasla-test). Daily purge of visit-intake images 30 days after the visit is done or cancelled.
-- pg_cron calls the intake-retention Edge Function (deployed with verify_jwt off) with a random secret kept in Vault.
-- The function checks the header through intake_retention_verify, then deletes through the Storage API and removes the rows.
create extension if not exists pg_cron;
do $$ begin
  if not exists (select 1 from vault.secrets where name='intake_retention_secret') then
    perform vault.create_secret(encode(gen_random_bytes(24),'hex'),'intake_retention_secret','intake retention cron secret');
  end if;
end $$;
create or replace function public.intake_retention_verify(p text) returns boolean
language sql security definer set search_path=public,vault as $$
  select exists(select 1 from vault.decrypted_secrets where name='intake_retention_secret' and decrypted_secret=p) $$;
revoke all on function public.intake_retention_verify(text) from public, anon, authenticated;
grant execute on function public.intake_retention_verify(text) to service_role;
select cron.unschedule('intake-retention-daily') where exists (select 1 from cron.job where jobname='intake-retention-daily');
select cron.schedule('intake-retention-daily','30 1 * * *',$c$select net.http_post(url:='https://mekeirlgmergmzsdkaon.supabase.co/functions/v1/intake-retention',headers:=jsonb_build_object('content-type','application/json','x-retention-secret',(select decrypted_secret from vault.decrypted_secrets where name='intake_retention_secret')),body:='{}'::jsonb)$c$);
