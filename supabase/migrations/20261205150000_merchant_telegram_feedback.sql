-- Telegram answers an expired or wrong link instead of staying silent.
CREATE OR REPLACE FUNCTION public.telegram_handle_update(p_update jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_text text; v_chat bigint; v_code text
  v_cb text; v_parts text[]; v_res text; v_cchat text
begin
  if p_update is null then return 'ignored'; end if
  v_cb := p_update #>> '{callback_query,data}'
  if coalesce(v_cb, '') <> '' then
    v_cchat := coalesce(p_update #>> '{callback_query,message,chat,id}', '')
    v_parts := pg_catalog.string_to_array(v_cb, ':')
    if coalesce(pg_catalog.array_length(v_parts, 1), 0) = 2 and v_parts[1] = 'dcash' and v_cchat <> '' then
      update public.provider_telegram t set pending_cash_ref = v_parts[2], pending_cash_at = pg_catalog.now()
        from public.providers p
       where p.user_id = t.user_id and t.chat_id = v_cchat::bigint and p.kind = 'courier' and p.approved and p.active
      perform public.telegram_answer_callback(p_update #>> '{callback_query,id}', 'اكتب المبلغ')
      perform public.telegram_send_to(v_cchat, 'اكتب المبلغ اللي قبضته بالجنيه، رقم بس (مثال: 35).')
      return 'cash-amount-asked'
    end if
    if coalesce(pg_catalog.array_length(v_parts, 1), 0) = 2 and v_parts[1] = 'dc' and v_cchat <> '' then
      v_res := public.courier_claim_delivery(v_cchat::bigint, v_parts[2])
      perform public.telegram_answer_callback(p_update #>> '{callback_query,id}', case when v_res like 'ok:%' then 'الطلب بقى معاك' else 'مش متاح' end)
      if v_res like 'ok:%' then
        perform public.telegram_send_buttons(v_cchat, 'خدت الطلب ✅ لما تسلمه دوس «تم التسليم».', v_parts[2])
      elsif v_res = 'taken' then
        perform public.telegram_send_to(v_cchat, 'الطلب ده اتاخد خلاص من مندوب تاني.')
      else
        perform public.telegram_send_to(v_cchat, 'مش قادر تاخد الطلب ده.')
      end if
      return v_res
    end if
    if coalesce(pg_catalog.array_length(v_parts, 1), 0) = 3 and v_parts[1] = 'dr' and v_cchat <> '' then
      v_res := public.courier_chat_status(v_cchat::bigint, v_parts[2], v_parts[3])
      perform public.telegram_answer_callback(p_update #>> '{callback_query,id}', case when v_res like 'ok:%' then 'تم' else 'مش متاح' end)
      if v_res like 'ok:%' then
        perform public.telegram_send_to(v_cchat, case when v_parts[3] = 'picked_up' then 'تمام، الطلب معاك ✅' else 'تم تسجيل التسليم ✅ شكرًا.' end)
      else
        perform public.telegram_send_to(v_cchat, case v_res
          when 'not-courier' then 'الشات ده مش مربوط بمندوب معتمد.'
          when 'not-yours' then 'الطلب ده مش مسند لك.'
          when 'not-found' then 'مفيش طلب بالرقم ده.'
          else 'مش متاح تغيير الحالة دلوقتي.' end)
      end if
      return v_res
    end if
    return 'callback-ignored'
  end if
  v_chat := (p_update #>> '{message,chat,id}')::bigint
  if v_chat is null then return 'ignored'; end if
  if coalesce(p_update #>> '{message,chat,type}', 'private') <> 'private' then return 'ignored'; end if
  v_text := btrim(coalesce(p_update #>> '{message,text}', ''))
  if v_text ~* '^/start' then
    v_code := upper(btrim(regexp_replace(v_text, '^/start\s*', '', 'i')))
    if v_code = '' then
      perform public.intake_turn('telegram', v_chat::text, '', '{}'::jsonb, p_update #>> '{message,from,first_name}')
      return 'customer-welcome'
    end if
    if public.telegram_link_chat(v_code, v_chat) then
      perform public.telegram_send_to(v_chat::text, 'تم ربط الشات بمتجرك على وصلة ✅ هتوصلك هنا تنبيهات الطلبات الجديدة.')
      return 'linked'
    end if
    perform public.telegram_send_to(v_chat::text, 'الرابط ده انتهى أو مش صحيح. اطلب رابط جديد من حسابك على وصلة.')
    return 'invalid-code'
  end if
  if v_text ~* '^(start|ابدأ|ابدا|مرحبا|مرحبًا|السلام عليكم|هاي|hi|hello)$' then
    perform public.intake_turn('telegram', v_chat::text, '', '{}'::jsonb, p_update #>> '{message,from,first_name}')
    return 'customer-welcome'
  end if
  declare v_pend text; v_res text
  begin
    select t.pending_cash_ref into v_pend from public.provider_telegram t join public.providers p on p.user_id = t.user_id
     where t.chat_id = v_chat and p.kind = 'courier' and p.approved and p.active limit 1
    if coalesce(v_pend, '') <> '' and v_text ~ '^[0-9]{1,5}$' then
      v_res := public.courier_chat_collect(v_chat, v_pend, v_text::int)
      update public.provider_telegram set pending_cash_ref = null, pending_cash_at = null where chat_id = v_chat
      perform public.telegram_send_to(v_chat::text, case
        when v_res like 'ok:%:exact' then 'تم تسجيل المبلغ ✅'
        when v_res like 'ok:%:flag' then 'تم تسجيل المبلغ ✅ ومكتوب إنه مختلف عن المستحق، فريق وصلة هيراجعه.'
        when v_res = 'already' then 'التحصيل متسجل بالفعل.'
        when v_res = 'no-payment' then 'مفيش مبلغ مستحق على الطلب ده.'
        else 'مش قادر أسجل المبلغ ده.' end)
      return 'cash-collected'
    end if
  end
  return public.intake_telegram_update(p_update)
end $function$

;
