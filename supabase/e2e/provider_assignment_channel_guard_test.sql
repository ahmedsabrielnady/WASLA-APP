-- حارس القناة في إسناد طلبات الخدمة — اختبار انحدار.
--
-- القاعدة (٢٤ ديسمبر): الطلب مبيتسندش لمقدم مفيش قناة تنبيه له.
-- الاختبار بيثبت الاتجاهين في معاملة واحدة، ويرجع كل حاجة زي ما كانت:
--   أ. المقدم اللي عنده تغطية ومفيش قناة  -> محدش بيتاخد
--   ب. نفس المقدم بشات مربوط            -> هو اللي بيتاخد
--
-- بيتشغل من SQL Editor على مشروع الاختبار (wasla-test) بس.
--
-- الإشارة: نجاح = «Success. No rows returned» و guard_present = true.
-- أي فشل بيرمي exception باسم الحالة (FAIL A / FAIL B) وبيوقف التنفيذ فورًا،
-- عشان لو حد لمس service_order_pick_provider ونسي الشرط يبان في نفس اللحظة.
--
-- آخر سطرين: rollback (مفيش أي صف بيفضل) + قراءة إن الشرط موجود في نص الدالة.

begin;

do $t$
declare
  v_cust uuid;
  v_order uuid;
  v_pick uuid;
  v_provider uuid := 'c7e7b6e4-d6c6-4b3a-8d24-34c2f76fe2b4'; -- كهربائي الشبين: معتمد ونشط وعنده تغطية للبند 23
  v_item int := 23;                                           -- «كهرباء» — البند الوحيد في الصيانة اللي ليه سعر
  v_user uuid;
begin
  select user_id into v_user from public.providers where id = v_provider;
  select id into v_cust from public.profiles where role = 'customer' order by created_at limit 1;

  -- أ. مفيش قناة
  delete from public.provider_telegram where user_id = v_user;
  insert into public.orders (customer_id, sector, item_id, address, status, source)
    values (v_cust, 'maintenance', v_item, 'اختبار حارس القناة', 'new', 'web') returning id into v_order;
  v_pick := public.service_order_pick_provider(v_order);
  if v_pick is not null then
    raise exception 'FAIL A: the order was picked by % although that provider has no channel', v_pick;
  end if;

  -- ب. شات مربوط
  insert into public.provider_telegram (user_id, chat_id, linked_at)
    values (v_user, 999999999999, now())
    on conflict (user_id) do update set chat_id = excluded.chat_id, linked_at = now();
  insert into public.orders (customer_id, sector, item_id, address, status, source)
    values (v_cust, 'maintenance', v_item, 'اختبار حارس القناة', 'new', 'web') returning id into v_order;
  v_pick := public.service_order_pick_provider(v_order);
  if v_pick is distinct from v_provider then
    raise exception 'FAIL B: expected % to be picked once the chat is linked, got %', v_provider, coalesce(v_pick::text, 'NULL');
  end if;

  raise notice 'PASS A and PASS B';
end $t$;

rollback;

select position('merchant_has_channel' in pg_get_functiondef('public.service_order_pick_provider(uuid,uuid[])'::regprocedure)) > 0 as guard_present;
