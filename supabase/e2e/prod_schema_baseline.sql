-- باسلاين schema الإنتاج (wasla-prod) — المرجع اللي بنقارن بيه بدل git.
--
-- ليه: ٨ مايغريشنز اتنفذت على PROD من غير ما تتسجل في supabase_migrations،
-- فتاريخ المايغريشنز مكانش بيعكس الواقع. الملف ده بيطلّع صورة كاملة للحالة الحقيقية.
--
-- الاستخدام: SQL Editor على مشروع الإنتاج → تشغيل → «Download CSV» أو نسخ الخلية.
-- الناتج نص واحد، سطر لكل عنصر، مرتب — عشان diff بين نسختين يبان بالظبط إيه اللي اتغير.
--
-- الوضع الافتراضي: بصمة md5 لنص كل دالة (مش النص نفسه) — صغيرة ومقارنتها سهلة،
-- وأي تغيير في أي دالة بيغيّر سطرها.
-- عايز النص الكامل للدوال؟ بدّل md5(pg_get_functiondef(p.oid)) بـ pg_get_functiondef(p.oid)
-- في قسم functions تحت.

select
  E'-- wasla-prod schema baseline\n'
  || E'-- generated: ' || pg_catalog.now()::text || E'\n'

  || E'\n-- SECTION: relations (tables + views)\n'
  || coalesce((select string_agg(line, E'\n' order by line) from (
       select c.relkind || ' ' || n.nspname || '.' || c.relname
              || ' columns=' || (select count(*) from pg_attribute a
                                  where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped)
              || ' rls=' || c.relrowsecurity
         as line
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r','v','m','p')
     ) t), '')

  || E'\n\n-- SECTION: columns (fingerprint per table)\n'
  || coalesce((select string_agg(line, E'\n' order by line) from (
       select table_name || ' :: ' || md5(string_agg(
                column_name || ' ' || data_type
                || case when is_nullable = 'NO' then ' not null' else '' end
                || coalesce(' default ' || column_default, ''),
                ', ' order by ordinal_position))
         as line
       from information_schema.columns
       where table_schema = 'public'
       group by table_name
     ) t), '')

  || E'\n\n-- SECTION: functions\n'
  || coalesce((select string_agg(line, E'\n' order by line) from (
       select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') :: '
              || md5(pg_get_functiondef(p.oid)) as line
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public')
     ) t), '')

  || E'\n\n-- SECTION: triggers\n'
  || coalesce((select string_agg(line, E'\n' order by line) from (
       select n.nspname || '.' || c.relname || ' :: ' || t.tgname || ' :: ' || pg_get_triggerdef(t.oid) as line
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace
       where not t.tgisinternal and n.nspname = 'public'
     ) t), '')

  || E'\n\n-- SECTION: policies\n'
  || coalesce((select string_agg(line, E'\n' order by line) from (
       select schemaname || '.' || tablename || ' :: ' || policyname || ' :: ' || cmd || ' :: '
              || array_to_string(roles, ',') || ' :: ' || md5(coalesce(qual,'') || '|' || coalesce(with_check,'')) as line
       from pg_policies where schemaname = 'public'
     ) t), '')

  || E'\n\n-- SECTION: constraints\n'
  || coalesce((select string_agg(line, E'\n' order by line) from (
       select n.nspname || '.' || c.relname || ' :: ' || con.conname || ' :: ' || pg_get_constraintdef(con.oid) as line
       from pg_constraint con
       join pg_class c on c.oid = con.conrelid
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public'
     ) t), '')

  || E'\n\n-- SECTION: enums and domains\n'
  || coalesce((select string_agg(line, E'\n' order by line) from (
       select n.nspname || '.' || t.typname || ' :: ' || string_agg(e.enumlabel, ',' order by e.enumsortorder) as line
       from pg_type t join pg_namespace n on n.oid = t.typnamespace
       join pg_enum e on e.enumtypid = t.oid
       where n.nspname = 'public'
       group by n.nspname, t.typname
     ) t), '')

  || E'\n\n-- SECTION: migration bookkeeping\n'
  || E'schema_migrations rows=' || (select count(*) from supabase_migrations.schema_migrations)
  || E' last=' || (select max(version) from supabase_migrations.schema_migrations)
  || E'\n'
as baseline;
