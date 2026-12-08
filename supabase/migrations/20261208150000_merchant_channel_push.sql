-- Reachability means a channel that can actually deliver an order alert.
--
-- Two paths carry a new-order alert to a merchant: the Telegram chat link (provider_telegram.chat_id,
-- used by notify_telegram_alert) and web push (push_subscriptions, used by notify_push_alert).
-- whatsapp_order_notify only messages the customer, and a phone number in provider_contacts is contact
-- information, not a delivery path, so neither counts here. If the push hook is missing from the vault,
-- notify_push_alert cannot send either, so a subscription alone is not reachability.

create or replace function public.merchant_has_channel(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $function$
  select exists (select 1 from public.provider_telegram t
                  where t.user_id = p_user and t.chat_id is not null)
      or (exists (select 1 from public.push_subscriptions s where s.user_id = p_user)
          and (select count(*) from vault.decrypted_secrets v
                where v.name in ('wasla_push_fn_url', 'wasla_push_hook')) = 2)
$function$;

revoke all on function public.merchant_has_channel(uuid) from public, anon, authenticated;
grant execute on function public.merchant_has_channel(uuid) to service_role;
