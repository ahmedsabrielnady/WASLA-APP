-- Migration: unify PROD schema with TEST for returns / loyalty / visit-intake / order-confirmation
-- Source of truth for existing objects: PROD. This migration only ADDS objects that PROD's
-- published frontend already calls but that are missing from the PROD database.
-- Generated from TEST catalog (project mekeirlgmergmzsdkaon) on 2026-12-25.
-- PROD backup before this migration: /tmp/wasla/prod_data.json + prod_dump.txt; last migration 20261125140322.
begin;

-- 1) new tables
create table if not exists public.agencies (
  "id" uuid default gen_random_uuid() not null,
  "slug" text not null,
  "display_name" text not null,
  "license_no" text not null,
  "license_issued_on" date,
  "license_expires_on" date,
  "office_address" text,
  "license_checked_at" timestamptz,
  "approved" boolean default false not null,
  "active" boolean default true not null,
  "is_test" boolean default true not null,
  "created_at" timestamptz default now() not null
);
create table if not exists public.agency_reports (
  "id" uuid default gen_random_uuid() not null,
  "agency_slug" text not null,
  "reason" text not null,
  "created_at" timestamptz default now() not null
);
create table if not exists public.loyalty_config (
  "id" integer default 1 not null,
  "points_per_100egp" integer default 5 not null,
  "cashback_bp" integer default 100 not null,
  "silver_points" integer default 500 not null,
  "gold_points" integer default 2000 not null,
  "updated_at" timestamptz default now() not null
);
create table if not exists public.loyalty_events (
  "id" uuid default gen_random_uuid() not null,
  "order_id" uuid not null,
  "customer_id" uuid not null,
  "provider_id" uuid,
  "base_egp" integer not null,
  "points" integer not null,
  "cashback_egp" integer default 0 not null,
  "created_at" timestamptz default now() not null
);
create table if not exists public.order_confirmations (
  "order_id" uuid not null,
  "customer_id" uuid not null,
  "customer_confirmed_at" timestamptz default now() not null
);
create table if not exists public.provider_base_locations (
  "provider_id" uuid not null,
  "area_name" text,
  "lat" double precision,
  "lng" double precision,
  "updated_at" timestamptz default now() not null
);
create table if not exists public.return_events (
  "id" bigint not null,
  "return_id" uuid not null,
  "actor_id" uuid,
  "actor_role" text not null,
  "from_status" text,
  "to_status" text not null,
  "note" text,
  "created_at" timestamptz default now() not null
);
create table if not exists public.return_fee_custody (
  "id" uuid default gen_random_uuid() not null,
  "return_id" uuid not null,
  "courier_id" uuid,
  "amount_egp" numeric(10,2) not null,
  "status" text default 'with_courier'::text not null,
  "issued_by" uuid not null,
  "issued_at" timestamptz default now() not null,
  "delivered_at" timestamptz,
  "returned_at" timestamptz,
  "returned_to" uuid,
  "close_note" text
);
create table if not exists public.return_requests (
  "id" uuid default gen_random_uuid() not null,
  "order_id" uuid not null,
  "customer_id" uuid not null,
  "qty" integer not null,
  "reason_kind" text not null,
  "reason_note" text,
  "status" text default 'requested'::text not null,
  "outcome" text,
  "prev_status" text,
  "escalation_reason" text,
  "merchant_due_at" timestamptz,
  "handover_note" text,
  "rejection_code" text,
  "rejection_note" text,
  "shipping_payer" text default 'undecided'::text not null,
  "refund_due_egp" integer,
  "refund_recorded_egp" integer,
  "dispute_egp" integer,
  "refund_recorded_at" timestamptz,
  "referred_at" timestamptz,
  "created_at" timestamptz default now() not null,
  "updated_at" timestamptz default now() not null,
  "photo_paths" text[] default '{}'::text[] not null,
  "internal_alert_at" timestamptz,
  "wasla_fee_refund_due_egp" numeric(10,2),
  "wasla_fee_refund_recorded_egp" numeric(10,2),
  "wasla_fee_refund_recorded_at" timestamptz,
  "wasla_fee_refund_confirmed_at" timestamptz,
  "wasla_fee_refund_disputed_at" timestamptz,
  "wasla_fee_alert_at" timestamptz
);
create table if not exists public.verified_phones (
  "phone" text not null,
  "method" text default 'whatsapp'::text not null,
  "user_id" uuid,
  "verified_at" timestamptz default now() not null
);
create table if not exists public.visit_intake (
  "order_id" uuid not null,
  "complaint" text not null,
  "image_paths" text[] default '{}'::text[] not null,
  "consent_at" timestamptz not null,
  "created_at" timestamptz default now() not null
);
create table if not exists public.whatsapp_verification_codes (
  "id" uuid default gen_random_uuid() not null,
  "phone" text not null,
  "code_hash" text not null,
  "expires_at" timestamptz not null,
  "attempts" integer default 0 not null,
  "consumed_at" timestamptz,
  "created_at" timestamptz default now() not null
);

-- 2) constraints
do $$ begin if not exists (select 1 from pg_constraint where conname='agencies_pkey' and conrelid='public.agencies'::regclass) then alter table public.agencies add constraint agencies_pkey PRIMARY KEY (id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='agency_reports_pkey' and conrelid='public.agency_reports'::regclass) then alter table public.agency_reports add constraint agency_reports_pkey PRIMARY KEY (id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_config_pkey' and conrelid='public.loyalty_config'::regclass) then alter table public.loyalty_config add constraint loyalty_config_pkey PRIMARY KEY (id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_events_pkey' and conrelid='public.loyalty_events'::regclass) then alter table public.loyalty_events add constraint loyalty_events_pkey PRIMARY KEY (id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='order_confirmations_pkey' and conrelid='public.order_confirmations'::regclass) then alter table public.order_confirmations add constraint order_confirmations_pkey PRIMARY KEY (order_id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='provider_base_locations_pkey' and conrelid='public.provider_base_locations'::regclass) then alter table public.provider_base_locations add constraint provider_base_locations_pkey PRIMARY KEY (provider_id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_events_pkey' and conrelid='public.return_events'::regclass) then alter table public.return_events add constraint return_events_pkey PRIMARY KEY (id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_fee_custody_pkey' and conrelid='public.return_fee_custody'::regclass) then alter table public.return_fee_custody add constraint return_fee_custody_pkey PRIMARY KEY (id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_pkey' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_pkey PRIMARY KEY (id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='verified_phones_pkey' and conrelid='public.verified_phones'::regclass) then alter table public.verified_phones add constraint verified_phones_pkey PRIMARY KEY (phone); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='visit_intake_pkey' and conrelid='public.visit_intake'::regclass) then alter table public.visit_intake add constraint visit_intake_pkey PRIMARY KEY (order_id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='whatsapp_verification_codes_pkey' and conrelid='public.whatsapp_verification_codes'::regclass) then alter table public.whatsapp_verification_codes add constraint whatsapp_verification_codes_pkey PRIMARY KEY (id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='agencies_slug_key' and conrelid='public.agencies'::regclass) then alter table public.agencies add constraint agencies_slug_key UNIQUE (slug); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_events_order_id_key' and conrelid='public.loyalty_events'::regclass) then alter table public.loyalty_events add constraint loyalty_events_order_id_key UNIQUE (order_id); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='agency_reports_reason_check' and conrelid='public.agency_reports'::regclass) then alter table public.agency_reports add constraint agency_reports_reason_check CHECK ((reason = ANY (ARRAY['money'::text, 'visa'::text]))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_config_cashback_bp_check' and conrelid='public.loyalty_config'::regclass) then alter table public.loyalty_config add constraint loyalty_config_cashback_bp_check CHECK (((cashback_bp >= 0) AND (cashback_bp <= 1000))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_config_id_check' and conrelid='public.loyalty_config'::regclass) then alter table public.loyalty_config add constraint loyalty_config_id_check CHECK ((id = 1)); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_config_points_per_100egp_check' and conrelid='public.loyalty_config'::regclass) then alter table public.loyalty_config add constraint loyalty_config_points_per_100egp_check CHECK (((points_per_100egp >= 0) AND (points_per_100egp <= 100))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_events_base_egp_check' and conrelid='public.loyalty_events'::regclass) then alter table public.loyalty_events add constraint loyalty_events_base_egp_check CHECK ((base_egp >= 0)); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_events_cashback_egp_check' and conrelid='public.loyalty_events'::regclass) then alter table public.loyalty_events add constraint loyalty_events_cashback_egp_check CHECK ((cashback_egp >= 0)); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_events_points_check' and conrelid='public.loyalty_events'::regclass) then alter table public.loyalty_events add constraint loyalty_events_points_check CHECK ((points >= 0)); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='provider_base_locations_point_pair' and conrelid='public.provider_base_locations'::regclass) then alter table public.provider_base_locations add constraint provider_base_locations_point_pair CHECK (((lat IS NULL) = (lng IS NULL))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='provider_base_locations_point_range' and conrelid='public.provider_base_locations'::regclass) then alter table public.provider_base_locations add constraint provider_base_locations_point_range CHECK (((lat IS NULL) OR (((lat >= ('-90'::integer)::double precision) AND (lat <= (90)::double precision)) AND ((lng >= ('-180'::integer)::double precision) AND (lng <= (180)::double precision))))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_events_note_check' and conrelid='public.return_events'::regclass) then alter table public.return_events add constraint return_events_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_fee_custody_amount_egp_check' and conrelid='public.return_fee_custody'::regclass) then alter table public.return_fee_custody add constraint return_fee_custody_amount_egp_check CHECK ((amount_egp > (0)::numeric)); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_fee_custody_close_note_check' and conrelid='public.return_fee_custody'::regclass) then alter table public.return_fee_custody add constraint return_fee_custody_close_note_check CHECK (((close_note IS NULL) OR (char_length(close_note) <= 300))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_fee_custody_status_check' and conrelid='public.return_fee_custody'::regclass) then alter table public.return_fee_custody add constraint return_fee_custody_status_check CHECK ((status = ANY (ARRAY['with_courier'::text, 'delivered'::text, 'returned'::text]))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_photo_count' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_photo_count CHECK ((cardinality(photo_paths) <= 3)); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_dispute_egp_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_dispute_egp_check CHECK (((dispute_egp IS NULL) OR (dispute_egp >= 0))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_escalation_reason_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_escalation_reason_check CHECK (((escalation_reason IS NULL) OR (escalation_reason = ANY (ARRAY['rejection_disputed'::text, 'merchant_late'::text, 'amount_dispute'::text, 'refund_not_received'::text])))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_handover_note_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_handover_note_check CHECK (((handover_note IS NULL) OR (char_length(handover_note) <= 200))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_outcome_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_outcome_check CHECK (((outcome IS NULL) OR (outcome = ANY (ARRAY['refunded'::text, 'cancelled_by_customer'::text, 'closed_by_support'::text])))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_qty_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_qty_check CHECK ((qty > 0)); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_reason_kind_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_reason_kind_check CHECK ((reason_kind = ANY (ARRAY['defect'::text, 'change_of_mind'::text]))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_reason_note_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_reason_note_check CHECK (((reason_note IS NULL) OR (char_length(reason_note) <= 500))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_refund_due_egp_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_refund_due_egp_check CHECK (((refund_due_egp IS NULL) OR (refund_due_egp >= 0))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_refund_recorded_egp_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_refund_recorded_egp_check CHECK (((refund_recorded_egp IS NULL) OR (refund_recorded_egp >= 0))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_rejection_note_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_rejection_note_check CHECK (((rejection_note IS NULL) OR (char_length(rejection_note) <= 300))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_shipping_payer_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_shipping_payer_check CHECK ((shipping_payer = ANY (ARRAY['merchant'::text, 'customer'::text, 'undecided'::text]))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_status_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'escalated'::text, 'handed_over'::text, 'inspected'::text, 'refund_recorded'::text, 'refund_confirmed'::text, 'closed'::text]))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_wasla_fee_refund_due_egp_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_wasla_fee_refund_due_egp_check CHECK (((wasla_fee_refund_due_egp IS NULL) OR (wasla_fee_refund_due_egp > (0)::numeric))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_wasla_fee_refund_recorded_egp_check' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_wasla_fee_refund_recorded_egp_check CHECK (((wasla_fee_refund_recorded_egp IS NULL) OR (wasla_fee_refund_recorded_egp > (0)::numeric))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='visit_intake_complaint_check' and conrelid='public.visit_intake'::regclass) then alter table public.visit_intake add constraint visit_intake_complaint_check CHECK (((char_length(complaint) >= 3) AND (char_length(complaint) <= 1000))); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='visit_intake_image_paths_check' and conrelid='public.visit_intake'::regclass) then alter table public.visit_intake add constraint visit_intake_image_paths_check CHECK ((cardinality(image_paths) <= 3)); end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='loyalty_events_order_id_fkey' and conrelid='public.loyalty_events'::regclass) then alter table public.loyalty_events add constraint loyalty_events_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='order_confirmations_order_id_fkey' and conrelid='public.order_confirmations'::regclass) then alter table public.order_confirmations add constraint order_confirmations_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='provider_base_locations_area_name_fkey' and conrelid='public.provider_base_locations'::regclass) then alter table public.provider_base_locations add constraint provider_base_locations_area_name_fkey FOREIGN KEY (area_name) REFERENCES delivery_areas(name) ON UPDATE CASCADE ON DELETE SET NULL; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='provider_base_locations_provider_id_fkey' and conrelid='public.provider_base_locations'::regclass) then alter table public.provider_base_locations add constraint provider_base_locations_provider_id_fkey FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_events_return_id_fkey' and conrelid='public.return_events'::regclass) then alter table public.return_events add constraint return_events_return_id_fkey FOREIGN KEY (return_id) REFERENCES return_requests(id) ON DELETE RESTRICT; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_fee_custody_courier_id_fkey' and conrelid='public.return_fee_custody'::regclass) then alter table public.return_fee_custody add constraint return_fee_custody_courier_id_fkey FOREIGN KEY (courier_id) REFERENCES providers(id) ON DELETE RESTRICT; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_fee_custody_issued_by_fkey' and conrelid='public.return_fee_custody'::regclass) then alter table public.return_fee_custody add constraint return_fee_custody_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES profiles(id) ON DELETE RESTRICT; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_fee_custody_return_id_fkey' and conrelid='public.return_fee_custody'::regclass) then alter table public.return_fee_custody add constraint return_fee_custody_return_id_fkey FOREIGN KEY (return_id) REFERENCES return_requests(id) ON DELETE RESTRICT; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_fee_custody_returned_to_fkey' and conrelid='public.return_fee_custody'::regclass) then alter table public.return_fee_custody add constraint return_fee_custody_returned_to_fkey FOREIGN KEY (returned_to) REFERENCES profiles(id) ON DELETE RESTRICT; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_customer_id_fkey' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES auth.users(id) ON DELETE RESTRICT; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='return_requests_order_id_fkey' and conrelid='public.return_requests'::regclass) then alter table public.return_requests add constraint return_requests_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='verified_phones_user_id_fkey' and conrelid='public.verified_phones'::regclass) then alter table public.verified_phones add constraint verified_phones_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL; end if; end $$;
do $$ begin if not exists (select 1 from pg_constraint where conname='visit_intake_order_id_fkey' and conrelid='public.visit_intake'::regclass) then alter table public.visit_intake add constraint visit_intake_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE; end if; end $$;

-- 3) indexes
create index if not exists agencies_slug_idx ON public.agencies USING btree (slug);
create index if not exists agency_reports_created_idx ON public.agency_reports USING btree (created_at DESC);
create index if not exists loyalty_events_customer_idx ON public.loyalty_events USING btree (customer_id);
create index if not exists return_events_return ON public.return_events USING btree (return_id, id);
create index if not exists return_fee_custody_courier_idx ON public.return_fee_custody USING btree (courier_id) WHERE (status = 'with_courier'::text);
create unique index if not exists return_fee_custody_open_idx ON public.return_fee_custody USING btree (return_id) WHERE (status = 'with_courier'::text);
create index if not exists return_fee_custody_return_idx ON public.return_fee_custody USING btree (return_id);
create index if not exists return_requests_customer ON public.return_requests USING btree (customer_id, created_at DESC);
create index if not exists return_requests_due ON public.return_requests USING btree (merchant_due_at) WHERE (status = ANY (ARRAY['requested'::text, 'under_review'::text]));
create unique index if not exists return_requests_one_active ON public.return_requests USING btree (order_id) WHERE (status <> 'closed'::text);
create index if not exists return_requests_order ON public.return_requests USING btree (order_id);
create index if not exists whatsapp_verification_codes_phone_idx ON public.whatsapp_verification_codes USING btree (phone, created_at DESC);

-- 4) row level security + policies
alter table public.agencies enable row level security;
alter table public.agency_reports enable row level security;
alter table public.loyalty_config enable row level security;
alter table public.loyalty_events enable row level security;
alter table public.order_confirmations enable row level security;
alter table public.provider_base_locations enable row level security;
alter table public.return_events enable row level security;
alter table public.return_fee_custody enable row level security;
alter table public.return_requests enable row level security;
alter table public.verified_phones enable row level security;
alter table public.visit_intake enable row level security;
alter table public.whatsapp_verification_codes enable row level security;
create policy "provider_base_locations_read" on public.provider_base_locations for select to authenticated using ((( SELECT is_staff() AS is_staff) OR (provider_id IN ( SELECT p.id    FROM providers p   WHERE (p.user_id = ( SELECT auth.uid() AS uid))))));

-- 5) columns PROD is missing on existing tables (nullable, no data change)
alter table public.delivery_requests add column if not exists "customer_confirmed_at" timestamptz;
alter table public.delivery_requests add column if not exists "delivered_at" timestamptz;

-- 6) grants (match TEST)
grant SELECT on public.provider_base_locations to authenticated;

-- 7) functions
CREATE OR REPLACE FUNCTION public.admin_get_loyalty_config()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); c public.loyalty_config%rowtype;
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid and role = 'admin') then
    raise exception 'هذه العملية مخصصة للمؤسس فقط' using errcode = '42501'; end if;
  select * into c from public.loyalty_config where id = 1;
  return jsonb_build_object('points_per_100egp', c.points_per_100egp, 'cashback_bp', c.cashback_bp, 'silver_points', c.silver_points, 'gold_points', c.gold_points);
end $function$;
CREATE OR REPLACE FUNCTION public.admin_set_loyalty_config(p_points_per_100egp integer, p_cashback_bp integer, p_silver integer, p_gold integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not exists (select 1 from public.profiles where id = v_uid and role = 'admin') then
    raise exception 'هذه العملية مخصصة للمؤسس فقط' using errcode = '42501'; end if;
  if p_points_per_100egp is null or p_points_per_100egp not between 0 and 100 then raise exception 'النقاط لكل 100 جنيه من 0 إلى 100' using errcode = 'P0001'; end if;
  if p_cashback_bp is null or p_cashback_bp not between 0 and 1000 then raise exception 'الكاش باك من 0 إلى 10%%' using errcode = 'P0001'; end if;
  if p_silver is null or p_gold is null or p_silver < 1 or p_gold <= p_silver then raise exception 'حد الذهبي لازم يكون أكبر من الفضي' using errcode = 'P0001'; end if;
  update public.loyalty_config set points_per_100egp = p_points_per_100egp, cashback_bp = p_cashback_bp, silver_points = p_silver, gold_points = p_gold, updated_at = now() where id = 1;
end $function$;
CREATE OR REPLACE FUNCTION public.confirm_order_receipt(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); o public.orders%rowtype; c public.loyalty_config%rowtype; v_pts int; v_cb int;
begin
  if v_uid is null then raise exception 'سجل الدخول الأول' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order_id and customer_id = v_uid;
  if not found then raise exception 'الطلب مش موجود' using errcode = 'P0002'; end if;
  if o.status is distinct from 'done' then raise exception 'الطلب لسه ما اتأكدش من مقدم الخدمة' using errcode = 'P0001'; end if;
  insert into public.order_confirmations(order_id, customer_id) values (o.id, v_uid) on conflict (order_id) do nothing;
  select * into c from public.loyalty_config where id = 1;
  v_pts := (coalesce(o.price_egp,0) * c.points_per_100egp) / 100;
  v_cb := (coalesce(o.price_egp,0) * c.cashback_bp) / 10000;
  insert into public.loyalty_events(order_id, customer_id, provider_id, base_egp, points, cashback_egp)
  values (o.id, v_uid, o.provider_id, coalesce(o.price_egp,0), v_pts, v_cb) on conflict (order_id) do nothing;
  return jsonb_build_object('points', v_pts, 'cashback_egp', v_cb);
end $function$;
CREATE OR REPLACE FUNCTION public.customer_attach_return_photos(p_return uuid, p_paths text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; x text; n integer := coalesce(cardinality(p_paths), 0);
begin
  r := public.return_load_for_customer(p_return);
  if r.status not in ('requested','under_review') then raise exception 'الصور بتتضاف قبل رد التاجر بس' using errcode = '22023'; end if;
  if n > 3 then raise exception 'أقصى عدد صور 3' using errcode = '22023'; end if;
  foreach x in array coalesce(p_paths, '{}') loop
    if x !~ ('^' || p_return::text || '/[1-3]\.jpg$') or not exists (select 1 from storage.objects where bucket_id = 'return-photos' and name = x) then
      raise exception 'مسار الصورة غير صالح' using errcode = '22023';
    end if;
  end loop;
  update public.return_requests set photo_paths = coalesce(p_paths, '{}'), updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, r.status, 'العميل ضاف ' || n || ' صور');
end $function$;
CREATE OR REPLACE FUNCTION public.customer_cancel_return(p_return uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype;
begin
  r := public.return_load_for_customer(p_return);
  if r.status not in ('requested','under_review','approved') then raise exception 'مينفعش تلغي الطلب في حالته الحالية' using errcode = '22023'; end if;
  update public.return_requests set status = 'closed', outcome = 'cancelled_by_customer', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, 'closed', 'العميل ألغى طلب المرتجع');
end $function$;
CREATE OR REPLACE FUNCTION public.customer_confirm_delivery(p_request uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_row public.delivery_requests%rowtype;
begin
  select * into v_row from public.delivery_requests where id = p_request for update;
  if not found then raise exception 'الطلب غير موجود' using errcode = 'P0002'; end if;
  if v_row.customer_id is distinct from (select auth.uid()) then
    raise exception 'غير مصرح' using errcode = '42501'; end if;
  if v_row.status <> 'delivered' then
    raise exception 'التأكيد متاح بعد التسليم فقط' using errcode = '22023'; end if;
  update public.delivery_requests set customer_confirmed_at = coalesce(customer_confirmed_at, now()), updated_at = now() where id = p_request;
end $function$;
CREATE OR REPLACE FUNCTION public.customer_confirm_fee_refund(p_return uuid, p_received boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  r := public.return_load_for_customer(p_return);
  if r.wasla_fee_refund_recorded_egp is null or r.wasla_fee_refund_confirmed_at is not null or r.status = 'closed' then raise exception 'مفيش رد رسوم ينتظر تأكيدك' using errcode = '22023'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  if p_received then
    update public.return_requests set wasla_fee_refund_confirmed_at = pg_catalog.now(), wasla_fee_refund_disputed_at = null, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, r.status, r.status, 'العميل أكد استلام رد رسوم التوصيل');
    if r.status = 'refund_confirmed' then
      update public.return_requests set status = 'closed', outcome = 'refunded', updated_at = pg_catalog.now() where id = p_return;
      perform public.return_log(p_return, 'refund_confirmed', 'closed', 'اتقفل بتأكيد العميل استلام السلع ورسوم التوصيل');
    end if;
    perform public.return_notify((select p.user_id from public.orders o join public.providers p on p.id = o.provider_id where o.id = r.order_id), p_return);
  else
    update public.return_requests set wasla_fee_refund_disputed_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, r.status, r.status, coalesce(v_note, 'العميل بيقول إنه ما استلمش رد رسوم التوصيل'));
    perform public.return_notify_staff(p_return);
  end if;
end $function$;
CREATE OR REPLACE FUNCTION public.customer_confirm_return_refund(p_return uuid, p_received boolean, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  r := public.return_load_for_customer(p_return);
  if r.status <> 'refund_recorded' then raise exception 'مفيش مبلغ مسجل ينتظر تأكيدك' using errcode = '22023'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  if p_received then
    update public.return_requests set status = 'refund_confirmed', updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'refund_recorded', 'refund_confirmed', v_note);
    if r.wasla_fee_refund_due_egp is null or r.wasla_fee_refund_confirmed_at is not null then
      update public.return_requests set status = 'closed', outcome = 'refunded', updated_at = pg_catalog.now() where id = p_return;
      perform public.return_log(p_return, 'refund_confirmed', 'closed', 'اتقفل بتأكيد العميل');
    else
      -- Goods value confirmed, but Wasla's delivery-fee refund is still owed or unconfirmed: the return stays open.
      perform public.return_log(p_return, 'refund_confirmed', 'refund_confirmed', 'قيمة السلع اتأكدت. المرتجع مفتوح لحد ما يتأكد رد رسوم التوصيل من وصلة');
      perform public.return_notify_staff(p_return);
    end if;
    perform public.return_notify((select p.user_id from public.orders o join public.providers p on p.id = o.provider_id where o.id = r.order_id), p_return);
  else
    update public.return_requests set status = 'escalated', prev_status = 'refund_recorded', escalation_reason = 'refund_not_received', updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'refund_recorded', 'escalated', coalesce(v_note, 'العميل بيقول إنه ما استلمش المبلغ'));
    perform public.return_notify_staff(p_return);
  end if;
end $function$;
CREATE OR REPLACE FUNCTION public.customer_dispute_return(p_return uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  r := public.return_load_for_customer(p_return);
  if r.status <> 'rejected' then raise exception 'الاعتراض على الرفض بس' using errcode = '22023'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  update public.return_requests set status = 'escalated', prev_status = 'rejected', escalation_reason = 'rejection_disputed', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'rejected', 'escalated', coalesce(v_note, 'اعتراض العميل على الرفض'));
  perform public.return_notify_staff(p_return);
end $function$;
CREATE OR REPLACE FUNCTION public.customer_flag_return_other_amount(p_return uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  r := public.return_load_for_customer(p_return);
  if r.status <> 'refund_recorded' then raise exception 'مفيش مبلغ مسجل ينتظر تأكيدك' using errcode = '22023'; end if;
  if v_note is null or char_length(v_note) < 3 or char_length(v_note) > 300 then raise exception 'اكتب المبلغ أو السبب (3 إلى 300 حرف)' using errcode = '22023'; end if;
  update public.return_requests set status = 'escalated', prev_status = 'refund_recorded', escalation_reason = 'amount_dispute', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'refund_recorded', 'escalated', 'العميل استلم قيمة الأصناف وبيقول فيه مبلغ تاني مستحق: ' || v_note);
  perform public.return_notify_staff(p_return);
end $function$;
CREATE OR REPLACE FUNCTION public.customer_request_return(p_order uuid, p_qty integer, p_kind text, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := (select auth.uid()); o public.orders%rowtype; v_id uuid; v_done timestamptz; v_days integer; v_used integer; v_payer text;
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  if p_kind not in ('defect','change_of_mind') then raise exception 'نوع الطلب غير صالح' using errcode = '22023'; end if;
  if p_note is not null and char_length(p_note) > 500 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into o from public.orders where id = p_order and customer_id = v for update;
  if not found or o.product_id is null then raise exception 'الطلب مش متاح للمرتجع' using errcode = '42501'; end if;
  if o.status <> 'done' then raise exception 'المرتجع بعد تسليم الطلب بس' using errcode = '22023'; end if;
  select max(created_at) into v_done from public.order_events where order_id = p_order and to_status = 'done';
  v_done := coalesce(v_done, o.updated_at);
  v_days := (case when p_kind = 'defect' then public.return_cfg('returns_defect_days','30') else public.return_cfg('returns_mind_days','14') end)::integer;
  if pg_catalog.now() > v_done + pg_catalog.make_interval(days => v_days) then raise exception 'المدة المتاحة للطلب ده انتهت. تواصل مع خدمة العملاء' using errcode = '22023'; end if;
  select coalesce(sum(qty),0) into v_used from public.return_requests where order_id = p_order and (status <> 'closed' or outcome = 'refunded');
  if p_qty is null or p_qty < 1 or p_qty > o.quantity - v_used then raise exception 'الكمية غير صالحة. المتاح للإرجاع: %', greatest(o.quantity - v_used, 0) using errcode = '22023'; end if;
  v_payer := case when p_kind = 'defect' then 'merchant' else case public.return_cfg('returns_mind_shipping','undecided') when 'merchant' then 'merchant' when 'customer' then 'customer' else 'undecided' end end;
  insert into public.return_requests(order_id, customer_id, qty, reason_kind, reason_note, merchant_due_at, shipping_payer)
  values (p_order, v, p_qty, p_kind, nullif(trim(coalesce(p_note,'')),''), pg_catalog.now() + pg_catalog.make_interval(hours => public.return_cfg('returns_merchant_hours','48')::integer), v_payer)
  returning id into v_id;
  perform public.return_log(v_id, null, 'requested', null);
  perform public.return_notify((select user_id from public.providers where id = o.provider_id), v_id);
  return v_id;
exception when unique_violation then raise exception 'فيه طلب مرتجع مفتوح للطلب ده بالفعل' using errcode = '22023';
end $function$;
CREATE OR REPLACE FUNCTION public.get_visit_intake(p_order uuid)
 RETURNS TABLE(complaint text, image_paths text[], consent_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select i.complaint, i.image_paths, i.consent_at from public.visit_intake i join public.orders o on o.id = i.order_id
 where i.order_id = p_order and o.status <> 'cancelled' and (o.customer_id = (select auth.uid())
   or exists(select 1 from public.providers p where p.id = o.provider_id and p.user_id = (select auth.uid()))) $function$;
CREATE OR REPLACE FUNCTION public.home_top_products(p_days integer DEFAULT 90)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with sold as (
    select o.product_id,
           sum(coalesce(o.quantity, 1))::int as units,
           count(*)::int as orders,
           count(distinct o.customer_id)::int as buyers
      from public.orders o
     where o.product_id is not null
       and coalesce(o.is_test, false) = false
       and o.status = 'done'
       and o.created_at > now() - make_interval(days => greatest(coalesce(p_days, 90), 1))
     group by o.product_id
  ), best as (
    select * from sold order by units desc, orders desc, product_id desc limit 6
  ), most as (
    -- «الأكثر طلبًا» asks a different question: how many different people came back for it.
    select * from sold order by buyers desc, units desc, product_id desc limit 6
  )
  select jsonb_build_object(
    'best', coalesce((select jsonb_agg(jsonb_build_object('product_id', b.product_id, 'units', b.units, 'orders', b.orders, 'buyers', b.buyers)) from best b), '[]'::jsonb),
    'most', coalesce((select jsonb_agg(jsonb_build_object('product_id', m.product_id, 'units', m.units, 'orders', m.orders, 'buyers', m.buyers)) from most m), '[]'::jsonb)
  )
$function$;
CREATE OR REPLACE FUNCTION public.list_returns()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := (select auth.uid());
begin
 if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
 return coalesce((select pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.created_at desc) from (
 select r.id, r.order_id, o.ref as order_ref, p.name as item_name, o.quantity as order_qty, r.qty, r.reason_kind, r.reason_note, r.status, r.outcome, r.escalation_reason,
 r.merchant_due_at, r.handover_note, r.rejection_code, r.rejection_note, r.shipping_payer, r.refund_due_egp, r.refund_recorded_egp, r.dispute_egp, r.refund_recorded_at, r.referred_at, r.created_at, r.updated_at,
 r.photo_paths, r.internal_alert_at,
 public.return_paid_delivery_fee(o.id) as delivery_fee_egp,
 r.wasla_fee_refund_due_egp, r.wasla_fee_refund_recorded_egp, r.wasla_fee_refund_recorded_at,
 r.wasla_fee_refund_confirmed_at, r.wasla_fee_refund_disputed_at,
 (r.reason_kind = 'defect' and public.return_paid_delivery_fee(o.id) > 0 and r.wasla_fee_refund_due_egp is null) as fee_partial_open,
 (select pg_catalog.jsonb_build_object('id', c.id, 'status', c.status, 'amount', c.amount_egp, 'courier_name', cp.display_name, 'issued_at', c.issued_at, 'delivered_at', c.delivered_at, 'returned_at', c.returned_at, 'returned_to_name', rp.full_name, 'close_note', c.close_note)
 from public.return_fee_custody c left join public.providers cp on cp.id = c.courier_id left join public.profiles rp on rp.id = c.returned_to
 where c.return_id = r.id order by c.issued_at desc limit 1) as fee_custody,
 (select coalesce(pg_catalog.sum(c2.amount_egp), 0) from public.return_fee_custody c2 where c2.return_id = r.id) as fee_custody_total,
 (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', e.created_at, 'role', e.actor_role, 'from', e.from_status, 'to', e.to_status, 'note', e.note) order by e.id), '[]'::jsonb) from public.return_events e where e.return_id = r.id) as events
 from public.return_requests r join public.orders o on o.id = r.order_id left join public.products p on p.id = o.product_id
 where r.customer_id = v or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = v)
 order by r.created_at desc limit 200) x), '[]'::jsonb);
end $function$;
CREATE OR REPLACE FUNCTION public.merchant_inspect_return(p_return uuid, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; o public.orders%rowtype; v_due integer; v_fee numeric; v_used numeric; v_share numeric;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'handed_over' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_note is not null and char_length(p_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into o from public.orders where id = r.order_id;
  if o.price_egp is null then raise exception 'سعر الطلب غير مسجل. تواصل مع خدمة العملاء' using errcode = '22023'; end if;
  v_due := pg_catalog.round(o.price_egp::numeric * r.qty / o.quantity)::integer;
  -- Wasla-funded refund of the ORIGINAL delivery fee, defect or non-conformity only, in proportion to the returned quantity,
  -- at piaster precision, capped so the returns on one order never refund more than the fee actually paid.
  if r.reason_kind = 'defect' then
    v_fee := public.return_paid_delivery_fee(r.order_id)::numeric;
    if v_fee > 0 then
      select coalesce(pg_catalog.sum(x.wasla_fee_refund_due_egp), 0) into v_used from public.return_requests x where x.order_id = r.order_id and x.id <> p_return;
      v_share := pg_catalog.round(v_fee * r.qty / o.quantity, 2);
      if v_share > v_fee - v_used then v_share := v_fee - v_used; end if;
      if v_share > 0 then update public.return_requests set wasla_fee_refund_due_egp = v_share where id = p_return; end if;
    end if;
  end if;
  update public.return_requests set status = 'inspected', refund_due_egp = v_due, updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'handed_over', 'inspected', p_note);
  perform public.return_notify(r.customer_id, p_return);
end $function$;
CREATE OR REPLACE FUNCTION public.merchant_mark_return_received(p_return uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'approved' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  update public.return_requests set status = 'handed_over', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, 'approved', 'handed_over', null);
  perform public.return_notify(r.customer_id, p_return);
end $function$;
CREATE OR REPLACE FUNCTION public.merchant_record_return_refund(p_return uuid, p_amount integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'inspected' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > r.refund_due_egp then raise exception 'المبلغ لازم يكون من 1 لحد المستحق (% جنيه)', r.refund_due_egp using errcode = '22023'; end if;
  if p_amount = r.refund_due_egp then
    update public.return_requests set status = 'refund_recorded', refund_recorded_egp = p_amount, dispute_egp = 0, refund_recorded_at = pg_catalog.now(), referred_at = null, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'inspected', 'refund_recorded', 'المبلغ المسجل ' || p_amount || ' جنيه');
    perform public.return_notify(r.customer_id, p_return);
  else
    update public.return_requests set status = 'escalated', prev_status = 'inspected', escalation_reason = 'amount_dispute', refund_recorded_egp = p_amount, dispute_egp = r.refund_due_egp - p_amount, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, 'inspected', 'escalated', 'المبلغ المسجل ' || p_amount || ' من ' || r.refund_due_egp || ' جنيه، والفرق متنازع عليه');
    perform public.return_notify(r.customer_id, p_return);
    perform public.return_notify_staff(p_return);
  end if;
end $function$;
CREATE OR REPLACE FUNCTION public.merchant_review_return(p_return uuid, p_decision text, p_code text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_handover text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),''); v_hand text := nullif(trim(coalesce(p_handover,'')),'');
begin
  r := public.return_load_for_merchant(p_return);
  if r.status not in ('requested','under_review') then raise exception 'الحالة الحالية لا تسمح بالرد' using errcode = '22023'; end if;
  if p_decision = 'approve' then
    if v_hand is null or char_length(v_hand) > 200 then raise exception 'اكتب طريقة تسليم المنتج (حتى 200 حرف)' using errcode = '22023'; end if;
    update public.return_requests set status = 'approved', handover_note = v_hand, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, r.status, 'approved', null);
  elsif p_decision = 'reject' then
    if r.reason_kind = 'change_of_mind' and p_code not in ('perishable','hygiene_opened','custom_made','condition_changed','cosmetics','sealed_media','jewelry','other_statutory') then raise exception 'رفض تغيير الرأي لازم يستند لاستثناء من القائمة' using errcode = '22023'; end if;
    if r.reason_kind = 'defect' and p_code not in ('no_defect_found','not_this_order','other') then raise exception 'اختار سبب الرفض' using errcode = '22023'; end if;
    if (p_code in ('other','other_statutory') or r.reason_kind = 'defect') and (v_note is null or char_length(v_note) > 300) then raise exception 'اكتب سبب الرفض (حتى 300 حرف)' using errcode = '22023'; end if;
    if v_note is not null and char_length(v_note) > 300 then raise exception 'سبب الرفض أطول من المسموح' using errcode = '22023'; end if;
    update public.return_requests set status = 'rejected', rejection_code = p_code, rejection_note = v_note, updated_at = pg_catalog.now() where id = p_return;
    perform public.return_log(p_return, r.status, 'rejected', coalesce(v_note, p_code));
  else raise exception 'قرار غير صالح' using errcode = '22023'; end if;
  perform public.return_notify(r.customer_id, p_return);
end $function$;
CREATE OR REPLACE FUNCTION public.merchant_start_return_review(p_return uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype;
begin
  r := public.return_load_for_merchant(p_return);
  if r.status <> 'requested' then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  update public.return_requests set status = 'under_review', updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, 'under_review', null);
  perform public.return_notify(r.customer_id, p_return);
end $function$;
CREATE OR REPLACE FUNCTION public.my_confirmed_order_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select order_id from public.order_confirmations where customer_id = (select auth.uid()) $function$;
CREATE OR REPLACE FUNCTION public.my_loyalty()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); c public.loyalty_config%rowtype; v_pts bigint; v_cb bigint; v_n int; v_tier text;
begin
  if v_uid is null then return null; end if;
  select * into c from public.loyalty_config where id = 1;
  select coalesce(sum(points),0), coalesce(sum(cashback_egp),0), count(*) into v_pts, v_cb, v_n from public.loyalty_events where customer_id = v_uid;
  v_tier := case when v_pts >= c.gold_points then 'gold' when v_pts >= c.silver_points then 'silver' else 'basic' end;
  return jsonb_build_object('points', v_pts, 'cashback_egp', v_cb, 'confirmed_orders', v_n, 'tier', v_tier, 'next_tier_points', case when v_tier = 'basic' then c.silver_points when v_tier = 'silver' then c.gold_points else null end);
end $function$;
CREATE OR REPLACE FUNCTION public.return_cfg(p_key text, p_default text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select value from public.app_settings where key = p_key), p_default) $function$;
CREATE OR REPLACE FUNCTION public.return_load_for_customer(p_return uuid)
 RETURNS return_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := (select auth.uid()); r public.return_requests%rowtype;
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select * into r from public.return_requests where id = p_return and customer_id = v for update;
  if not found then raise exception 'المرتجع مش متاح' using errcode = '42501'; end if;
  return r;
end $function$;
CREATE OR REPLACE FUNCTION public.return_load_for_merchant(p_return uuid)
 RETURNS return_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := (select auth.uid()); r public.return_requests%rowtype;
begin
  if v is null then raise exception 'سجل دخولك الأول' using errcode = '28000'; end if;
  select rr.* into r from public.return_requests rr join public.orders o on o.id = rr.order_id join public.providers p on p.id = o.provider_id where rr.id = p_return and p.user_id = v for update of rr;
  if not found then raise exception 'المرتجع مش متاح' using errcode = '42501'; end if;
  return r;
end $function$;
CREATE OR REPLACE FUNCTION public.return_log(p_return uuid, p_from text, p_to text, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v uuid := (select auth.uid()); r text;
begin
  select role into r from public.profiles where id = v;
  insert into public.return_events(return_id, actor_id, actor_role, from_status, to_status, note) values (p_return, v, coalesce(case when v is null then 'system' else r end, 'system'), p_from, p_to, nullif(trim(coalesce(p_note,'')),''));
end $function$;
CREATE OR REPLACE FUNCTION public.return_notify(p_user uuid, p_ref uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin if p_user is not null then insert into public.notifications(user_id, kind, ref_id) values (p_user, 'return_update', p_ref); end if; end $function$;
CREATE OR REPLACE FUNCTION public.return_notify_staff(p_ref uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.notifications(user_id, kind, ref_id) select id, 'return_update', p_ref from public.profiles where role in ('staff','admin') on conflict do nothing;
end $function$;
CREATE OR REPLACE FUNCTION public.return_paid_delivery_fee(p_order uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(pg_catalog.sum(d.customer_fee_egp), 0)::integer from public.delivery_requests d where d.order_id = p_order and d.status = 'delivered' $function$;
CREATE OR REPLACE FUNCTION public.save_visit_intake(p_order uuid, p_complaint text, p_paths text[], p_consent boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := (select auth.uid()); v_paths text[] := coalesce(p_paths,'{}'); x text;
begin
 if v_uid is null then raise exception 'يلزم تسجيل الدخول' using errcode='42501'; end if;
 if p_consent is not true then raise exception 'لازم توافق على مشاركة الشكوى والصور مع الدكتور' using errcode='42501'; end if;
 if char_length(btrim(coalesce(p_complaint,''))) < 3 then raise exception 'اكتب الشكوى الأول' using errcode='22023'; end if;
 if cardinality(v_paths) > 3 then raise exception 'الحد الأقصى 3 صور' using errcode='22023'; end if;
 if not exists (select 1 from public.orders where id = p_order and customer_id = v_uid and sector = 'clinic' and status in ('new','confirmed')) then
  raise exception 'الحجز غير موجود أو لا يمكن تعديله الآن' using errcode='42501'; end if;
 foreach x in array v_paths loop
  if split_part(x,'/',1) <> p_order::text or not exists (select 1 from storage.objects where bucket_id = 'visit-intake' and name = x) then
   raise exception 'مسار صورة غير صحيح' using errcode='22023'; end if;
 end loop;
 insert into public.visit_intake(order_id, complaint, image_paths, consent_at)
 values (p_order, btrim(p_complaint), v_paths, now())
 on conflict (order_id) do update set complaint = excluded.complaint, image_paths = excluded.image_paths, consent_at = excluded.consent_at;
end $function$;
CREATE OR REPLACE FUNCTION public.staff_issue_fee_custody(p_return uuid, p_courier uuid, p_amount numeric, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests; v_id uuid; v_open numeric; v_all numeric;
begin
 if not public.is_staff() then raise exception 'الصلاحية للموظفين فقط' using errcode = '42501'; end if;
 select * into r from public.return_requests where id = p_return for update;
 if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
 if r.wasla_fee_refund_due_egp is null or r.wasla_fee_refund_due_egp <= 0 then raise exception 'مفيش رد رسوم معتمد على المرتجع ده' using errcode = '22023'; end if;
 if r.wasla_fee_refund_recorded_egp is not null then raise exception 'رد الرسوم اتسجل مدفوع بالفعل. ممنوع صرف تاني' using errcode = '22023'; end if;
 if p_courier is null then raise exception 'اختار المندوب' using errcode = '22023'; end if;
 if p_amount is null or p_amount <= 0 or p_amount > r.wasla_fee_refund_due_egp then raise exception 'العهدة لازم تكون أكبر من صفر وفي حدود المستحق المعتمد (%)', r.wasla_fee_refund_due_egp using errcode = '22023'; end if;
 select coalesce(sum(amount_egp), 0) into v_all from public.return_fee_custody where return_id = p_return;
 if v_all + p_amount > r.wasla_fee_refund_due_egp then raise exception 'مجموع العهد أكبر من المستحق المعتمد (%)', r.wasla_fee_refund_due_egp using errcode = '22023'; end if;
 select amount_egp into v_open from public.return_fee_custody where return_id = p_return and status = 'with_courier' for update;
 if found then raise exception 'فيه عهدة نشطة على المرتجع ده. اقفلها الأول' using errcode = '22023'; end if;
 insert into public.return_fee_custody (return_id, courier_id, amount_egp, issued_by, close_note)
 values (p_return, p_courier, p_amount, auth.uid(), nullif(pg_catalog.btrim(coalesce(p_note,'')), ''::text)) returning id into v_id;
 perform public.return_log(r.id, r.status, r.status, 'تسليم عهدة رد الرسوم للمندوب من الإدارة (من حساب وصلة، مش من فلوس التاجر). ده تسجيل عهدة، مش إثبات استلام العميل.');
 perform public.return_notify_staff(r.id);
 return v_id;
end $function$;
CREATE OR REPLACE FUNCTION public.staff_record_fee_refund(p_return uuid, p_amount numeric, p_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),'');
begin
  if not public.is_staff() then raise exception 'للموظفين فقط' using errcode = '42501'; end if;
  if v_note is not null and char_length(v_note) > 300 then raise exception 'الملاحظة أطول من المسموح' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
  if r.reason_kind <> 'defect' or r.wasla_fee_refund_due_egp is null then raise exception 'مفيش رد رسوم توصيل مستحق على المرتجع ده' using errcode = '22023'; end if;
  if r.wasla_fee_refund_recorded_egp is not null then raise exception 'رد الرسوم اتسجل قبل كده' using errcode = '22023'; end if;
  if r.status not in ('inspected','refund_recorded','refund_confirmed','closed') or (r.status = 'closed' and r.outcome is distinct from 'refunded') then raise exception 'الحالة الحالية لا تسمح' using errcode = '22023'; end if;
  if p_amount is distinct from r.wasla_fee_refund_due_egp then raise exception 'المبلغ لازم يساوي رد الرسوم المستحق (%)', r.wasla_fee_refund_due_egp using errcode = '22023'; end if;
  update public.return_requests set wasla_fee_refund_recorded_egp = p_amount, wasla_fee_refund_recorded_at = pg_catalog.now(), updated_at = pg_catalog.now() where id = p_return;
  perform public.return_log(p_return, r.status, r.status, 'وصلة سجلت رد رسوم التوصيل الأصلية ' || p_amount || ' جنيه من حسابها' || coalesce(': ' || v_note, ''));
  perform public.return_notify(r.customer_id, p_return);
end $function$;
CREATE OR REPLACE FUNCTION public.staff_resolve_return(p_return uuid, p_action text, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.return_requests%rowtype; v_note text := nullif(trim(coalesce(p_note,'')),''); v_to text; v_user uuid;
begin
  if not public.is_staff() then raise exception 'للموظفين فقط' using errcode = '42501'; end if;
  if v_note is null or char_length(v_note) < 3 or char_length(v_note) > 300 then raise exception 'اكتب ملاحظة (من 3 لحد 300 حرف)' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'المرتجع مش موجود' using errcode = '22023'; end if;
  if not (r.status = 'escalated' or (r.status = 'refund_recorded' and r.referred_at is not null and p_action = 'close')) then raise exception 'المرتجع مش مصعّد للدعم' using errcode = '22023'; end if;
  if p_action = 'approve' then
    if r.escalation_reason not in ('rejection_disputed','merchant_late') then raise exception 'الموافقة للرفض أو تأخر التاجر بس' using errcode = '22023'; end if;
    update public.return_requests set status = 'approved', handover_note = v_note, prev_status = null, escalation_reason = null, updated_at = pg_catalog.now() where id = p_return; v_to := 'approved';
  elsif p_action = 'send_back' then
    v_to := case r.escalation_reason when 'amount_dispute' then 'inspected' when 'refund_not_received' then 'refund_recorded' else 'under_review' end;
    update public.return_requests set status = v_to, prev_status = null, escalation_reason = null, merchant_due_at = case when v_to = 'under_review' then pg_catalog.now() + pg_catalog.make_interval(hours => public.return_cfg('returns_merchant_hours','48')::integer) else merchant_due_at end,
      refund_recorded_at = case when v_to = 'refund_recorded' then pg_catalog.now() else refund_recorded_at end, referred_at = null, updated_at = pg_catalog.now() where id = p_return;
  elsif p_action = 'close' then
    if r.wasla_fee_refund_due_egp is not null and r.wasla_fee_refund_confirmed_at is null then raise exception 'رسوم التوصيل المستحقة لسه ما اتأكدش ردها. سجّل الرد أو راجع نزاعه الأول' using errcode = '22023'; end if;
    update public.return_requests set status = 'closed', outcome = 'closed_by_support', updated_at = pg_catalog.now() where id = p_return; v_to := 'closed';
  else raise exception 'إجراء غير صالح' using errcode = '22023'; end if;
  perform public.return_log(p_return, r.status, v_to, v_note);
  perform public.return_notify(r.customer_id, p_return);
  perform public.return_notify((select p.user_id from public.orders o join public.providers p on p.id = o.provider_id where o.id = r.order_id), p_return);
end $function$;
CREATE OR REPLACE FUNCTION public.staff_return_fee_custody(p_custody uuid, p_received_by uuid, p_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.return_fee_custody; r public.return_requests; v_note text := pg_catalog.btrim(coalesce(p_note,''));
begin
 if not public.is_staff() then raise exception 'الصلاحية للموظفين فقط' using errcode = '42501'; end if;
 if p_received_by is null then raise exception 'سجل مين استلم العهدة في الإدارة' using errcode = '22023'; end if;
 if char_length(v_note) < 5 then raise exception 'اكتب إثبات رجوع العهدة (5 حروف على الأقل)' using errcode = '22023'; end if;
 select * into c from public.return_fee_custody where id = p_custody for update;
 if not found then raise exception 'العهدة مش موجودة' using errcode = '22023'; end if;
 if c.status <> 'with_courier' then raise exception 'العهدة اتقفلت قبل كده' using errcode = '22023'; end if;
 select * into r from public.return_requests where id = c.return_id;
 update public.return_fee_custody set status = 'returned', returned_at = pg_catalog.now(), returned_to = p_received_by, close_note = v_note where id = p_custody;
 perform public.return_log(r.id, r.status, r.status, 'رجعت عهدة رد الرسوم للإدارة بإثبات استلام. ده مش تأكيد استلام من العميل، والمرتجع بيفضل زي ما هو.');
 perform public.return_notify_staff(r.id);
end $function$;
CREATE OR REPLACE FUNCTION public.return_events_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin raise exception 'سجل المرتجع لا يتعدل' using errcode = '42501'; end $function$;
CREATE OR REPLACE FUNCTION public.return_fee_custody_mark_delivered()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if new.wasla_fee_refund_confirmed_at is not null and old.wasla_fee_refund_confirmed_at is null then
 update public.return_fee_custody set status = 'delivered', delivered_at = pg_catalog.now()
 where return_id = new.id and status = 'with_courier';
 end if;
 return new;
end $function$;
CREATE OR REPLACE FUNCTION public.return_photo_readable(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_name ~ '^[0-9a-f-]{36}/[1-3]\.jpg$' and exists (
    select 1 from public.return_requests r join public.orders o on o.id = r.order_id
    where r.id::text = split_part(p_name, '/', 1)
      and (r.customer_id = (select auth.uid()) or public.is_staff() or exists (select 1 from public.providers pv where pv.id = o.provider_id and pv.user_id = (select auth.uid()))));
$function$;
CREATE OR REPLACE FUNCTION public.return_photo_upload_ok(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_name ~ '^[0-9a-f-]{36}/[1-3]\.jpg$' and exists (
    select 1 from public.return_requests r
    where r.id::text = split_part(p_name, '/', 1) and r.customer_id = (select auth.uid()) and r.status in ('requested','under_review'));
$function$;
CREATE OR REPLACE FUNCTION public.intake_path_readable(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.orders o where o.id::text = split_part(p_name,'/',1) and o.status <> 'cancelled'
   and (o.customer_id = (select auth.uid())
     or exists(select 1 from public.providers p where p.id = o.provider_id and p.user_id = (select auth.uid() )))) $function$;
CREATE OR REPLACE FUNCTION public.intake_path_upload_ok(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select exists(select 1 from public.orders o where o.id::text = split_part(p_name,'/',1)
   and o.customer_id = (select auth.uid()) and o.sector = 'clinic' and o.status in ('new','confirmed')
   and p_name ~ '^[0-9a-f-]{36}/[1-3]\.(jpg|webp)$') $function$;

-- 8) triggers
do $$ begin if not exists (select 1 from pg_trigger where tgname='return_events_no_change' and tgrelid='public.return_events'::regclass) then CREATE TRIGGER return_events_no_change BEFORE DELETE OR UPDATE ON public.return_events FOR EACH ROW EXECUTE FUNCTION return_events_immutable(); end if; end $$;
do $$ begin if not exists (select 1 from pg_trigger where tgname='return_fee_custody_delivered' and tgrelid='public.return_requests'::regclass) then CREATE TRIGGER return_fee_custody_delivered AFTER UPDATE ON public.return_requests FOR EACH ROW EXECUTE FUNCTION return_fee_custody_mark_delivered(); end if; end $$;

commit;
