-- «محتاج إيه» بالصوت لازم يوصل للطرف اللي اتعمل عشانه: العميل اللي سجّله، والمزوّد اللي الطلب اتسند له،
-- وفريق وصلة. سياسة التخزين كانت بتسمح للأول والتالت وبس، فالمزوّد مكانش يقدر يفتح التسجيل أصلًا.
drop policy if exists order_needs_provider_read on storage.objects;
create policy order_needs_provider_read on storage.objects for select to authenticated
  using (
    bucket_id = 'order-needs'
    and exists (
      select 1
      from public.orders o
      join public.providers p on p.id = o.provider_id
      where p.user_id = auth.uid()
        and o.need_audio_path = storage.objects.name
    )
  );

-- قراءة واحدة لقسم التمريض بدل اتنين: الخدمات والمزوّدين اللي وراها بترجع مع بعض في طلب واحد.
create or replace function public.nursing_sector_public()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.public_nursing_items i), '[]'::jsonb),
    'providers', coalesce((select jsonb_agg(to_jsonb(p) order by p.display_name) from public.public_nursing_providers p), '[]'::jsonb)
  );
$function$;

revoke all on function public.nursing_sector_public() from public;
grant execute on function public.nursing_sector_public() to anon, authenticated;
