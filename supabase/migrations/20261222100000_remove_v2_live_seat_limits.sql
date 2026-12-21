-- Live batches no longer have a seat limit: any number of enrolled students can be given a live seat.
--
-- Every seat check (the live registration trigger, manual enrollment, checkout start, payment
-- fulfilment and the availability list) reads public.v2_live_seat_limit, so it now returns a value
-- no batch reaches. Limits saved earlier stay in v2_batch_seat_limits but no longer apply, and the
-- Admin page that set them has been removed.
begin;

create or replace function public.v2_live_seat_limit(p_batch uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select 1000000;
$$;

revoke all on function public.v2_live_seat_limit(uuid) from public, anon, authenticated, service_role;

commit;
