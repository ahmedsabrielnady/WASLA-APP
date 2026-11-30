x- DRAFT - NOT APPLIED to production.
-- Why: the store and restaurant panels only render when the sector has at least one service item,
-- because approval links a provider to a service item (provider_service_coverage) and the panel
-- is built from what the customer can actually order.
-- Production currently has no service item for sector 'market' or sector 'food', so an approved
-- merchant or restaurant has nothing to be covered for and the section shows an empty state.
-- Verified by reading production: service_items sectors are car, clinic, delivery, maintenance, nursing only.
--
-- What this does: adds one service item per missing sector, with a zero price so no amount is invented.
-- It does not approve anyone and does not create coverage rows; linking a provider to the new item
-- happens through the existing approval flow.
-- Apply only after the owner approves it for production.

insert into public.service_items (sector, name, price_egp, active, public_orderable)
select 'market', 'بقالة وسوبرماركت', 0, true, false
where not exists (select 1 from public.service_items where sector = 'market');

insert into public.service_items (sector, name, price_egp, active, public_orderable)
select 'food', 'وجبات من المطاعم', 0, true, false
where not exists (select 1 from public.service_items where sector = 'food');

-- Verification after a future apply:
-- select sector, count(*) from public.service_items group by sector order by sector;
-- expect market = 1 and food = 1 in addition to the existing five sectors.
