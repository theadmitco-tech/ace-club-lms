-- Live seats per batch, set by Admin instead of a fixed eight. Batches without a value keep eight,
-- so existing batches behave as before until an Admin changes them. The four places that compared
-- with eight (seat trigger, checkout start, payment fulfilment, availability) now read the batch's
-- limit; their bodies are otherwise identical to their latest definitions. A limit can't be set
-- below the seats already taken or held by an in-progress checkout.
begin;

create table public.v2_batch_seat_limits (
  batch_id uuid primary key references public.v2_course_batches(id) on delete cascade,
  seat_limit integer not null check (seat_limit between 1 and 500),
  actor_id uuid not null references public.profiles(id),
  updated_at timestamptz not null default statement_timestamp()
);
alter table public.v2_batch_seat_limits enable row level security;
revoke all on table public.v2_batch_seat_limits from public, anon, authenticated, service_role;

create or replace function public.v2_live_seat_limit(p_batch uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select seat_limit from public.v2_batch_seat_limits where batch_id = p_batch), 8);
$$;

create or replace function public.get_v2_batch_seat_limit(p_batch uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.v2_require_active_admin();
  return jsonb_build_object('limit', public.v2_live_seat_limit(p_batch), 'taken', public.v2_live_occupied(p_batch));
end; $$;

create or replace function public.set_v2_batch_seat_limit(p_batch uuid, p_limit integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_taken integer;
begin
  perform public.v2_require_active_admin();
  if p_limit is null or p_limit < 1 or p_limit > 500 then raise exception 'Enter between 1 and 500 live seats' using errcode = '22023'; end if;
  -- The same lock the seat trigger takes, so no seat is given while the limit changes.
  perform 1 from public.v2_course_batches where id = p_batch for update;
  if not found then raise exception 'Batch unavailable' using errcode = '22023'; end if;
  v_taken := public.v2_live_occupied(p_batch);
  if p_limit < v_taken then
    raise exception '% live seats are already taken or being paid for, so the limit must be at least %', v_taken, v_taken using errcode = '22023';
  end if;
  insert into public.v2_batch_seat_limits(batch_id, seat_limit, actor_id) values (p_batch, p_limit, auth.uid())
  on conflict (batch_id) do update set seat_limit = excluded.seat_limit, actor_id = excluded.actor_id, updated_at = statement_timestamp();
  return jsonb_build_object('limit', p_limit, 'taken', v_taken);
end; $$;

create or replace function public.list_v2_live_availability() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('batchId',item->>'batchId','placesRemaining',greatest(0,public.v2_live_seat_limit((item->>'batchId')::uuid)-public.v2_live_occupied((item->>'batchId')::uuid)),'capacity',public.v2_live_seat_limit((item->>'batchId')::uuid))),'[]')
 from jsonb_array_elements(public.list_v2_sales_catalogue()) item where jsonb_array_length(item->'events')>0;
$$;

create or replace function public.prepare_v2_checkout(p_id uuid,p_products text[],p_batch_ids uuid[],p_live_ids uuid[],p_name text,p_whatsapp text,p_upgrade boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_student uuid:=auth.uid(); v_codes text[]; v_old public.v2_checkout_intents%rowtype;
 v_quote jsonb; v_prior_quote jsonb; v_base public.v2_purchases%rowtype; v_current text[]; v_count integer;
 v_batch uuid; v_item jsonb; v_batches jsonb:='[]'; v_mapped text[]:='{}'; v_amount integer; v_email text;
begin
 if v_student is null then raise exception 'Verified Google sign-in required' using errcode='42501'; end if;
 perform 1 from public.profiles where id=v_student for update;
 if not public.v2_checkout_buyer_eligible(v_student) then raise exception 'Student checkout is unavailable for this account' using errcode='42501'; end if;
 if p_id is null or p_upgrade is null or length(btrim(p_name)) not between 1 and 120 or p_name is null
 or p_whatsapp is null or p_whatsapp !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Name and international WhatsApp number required' using errcode='22023'; end if;
 select product_codes into v_codes from public.v2_purchase_shape(p_products);
 if p_batch_ids is null or cardinality(p_batch_ids)<>cardinality(v_codes) or p_live_ids is null
 or cardinality(p_live_ids)>cardinality(p_batch_ids) or not p_live_ids<@p_batch_ids
 or cardinality(p_batch_ids)<>(select count(distinct x) from unnest(p_batch_ids) x)
 or cardinality(p_live_ids)<>(select count(distinct x) from unnest(p_live_ids) x) then raise exception 'Invalid batch selection' using errcode='22023'; end if;
 select * into v_old from public.v2_checkout_intents where id=p_id;
 if found then
  if v_old.student_id<>v_student or v_old.products<>v_codes or v_old.live_batches<>(select coalesce(array_agg(x order by x),'{}') from unnest(p_live_ids) x)
   or (v_old.base_purchase_id is not null)<>p_upgrade or v_old.full_name<>btrim(p_name) or v_old.whatsapp<>p_whatsapp
   or (select array_agg((x->>'batchId')::uuid order by x->>'batchId') from jsonb_array_elements(v_old.batches) x)<>(select array_agg(x order by x) from unnest(p_batch_ids) x)
  then raise exception 'Checkout identifier already used' using errcode='22023'; end if;
  return jsonb_build_object('id',v_old.id,'amountPaise',v_old.amount_paise,'currency',v_old.currency,'state',v_old.state,'holdUntil',v_old.hold_until);
 end if;
 if exists(select 1 from public.v2_checkout_intents where student_id=v_student and state in ('prepared','creating','ready') and hold_until>statement_timestamp()) then
  raise exception 'An active checkout already exists; resume it or wait for its expiry' using errcode='22023'; end if;
 if (select count(*) from public.v2_checkout_intents where student_id=v_student and created_at>statement_timestamp()-interval '1 day')>=20 then raise exception 'Checkout limit reached' using errcode='22023'; end if;
 v_quote:=public.quote_v2_products(v_codes); v_amount:=(v_quote->>'amount_paise')::integer;
 select count(*) into v_count from public.v2_purchases p where p.student_id=v_student and public.v2_access_window_contains(p.confirmed_at,p.expires_at,p.revoked_at,statement_timestamp());
 if p_upgrade then
  if v_count<>1 or 'full_batch'=any(v_codes) then raise exception 'Exactly one active individual package required' using errcode='22023'; end if;
  select * into v_base from public.v2_purchases p where p.student_id=v_student and public.v2_access_window_contains(p.confirmed_at,p.expires_at,p.revoked_at,statement_timestamp()) for update;
  v_current:=public.v2_effective_purchase_products(v_base.id);
  if 'full_batch'=any(v_current) or not v_current<@v_codes or cardinality(v_current)>=cardinality(v_codes) then raise exception 'A larger individual package is required' using errcode='22023'; end if;
  v_prior_quote:=public.quote_v2_products(v_current); v_amount:=v_amount-(v_prior_quote->>'amount_paise')::integer;
  if v_amount<=0 then raise exception 'Upgrade price unavailable' using errcode='22023'; end if;
 elsif exists(select 1 from public.v2_purchases p where p.student_id=v_student and public.v2_access_window_contains(p.confirmed_at,p.expires_at,p.revoked_at,statement_timestamp()) and public.v2_effective_purchase_products(p.id)&&v_codes) then
  raise exception 'Selected access is already active; use an eligible upgrade' using errcode='22023';
 end if;
 for v_batch in select x from unnest(p_batch_ids) x order by x loop
  perform 1 from public.v2_course_batches where id=v_batch for update;
  select x into v_item from jsonb_array_elements(public.list_v2_sales_catalogue()) x where x->>'batchId'=v_batch::text;
  if v_item is null then raise exception 'Published batch unavailable' using errcode='22023'; end if;
  v_mapped:=array_append(v_mapped,v_item->>'entitlementProductCode');
  if v_batch=any(p_live_ids) then
   if not exists(select 1 from jsonb_array_elements(v_item->'events') e where (e->>'endsAt')::timestamptz>statement_timestamp()) then raise exception 'Upcoming live batch required' using errcode='22023'; end if;
   if not exists(select 1 from public.v2_live_registrations where batch_id=v_batch and student_id=v_student and active)
   and public.v2_live_occupied(v_batch)>=public.v2_live_seat_limit(v_batch) then raise exception 'Live batch is full' using errcode='22023'; end if;
  end if;
  v_batches:=v_batches||jsonb_build_array(jsonb_build_object('batchId',v_batch,'publicationRevision',v_item->'publicationRevision'));
 end loop;
 if (select array_agg(x order by x) from unnest(v_mapped) x)<>v_codes then raise exception 'Batches must match selected products exactly' using errcode='22023'; end if;
 select lower(email) into v_email from auth.users where id=v_student;
 insert into public.v2_checkout_intents(id,student_id,products,batches,live_batches,full_name,whatsapp,email,amount_paise,currency,price_version_id,base_purchase_id,previous_products,previous_price_version_id)
 values(p_id,v_student,v_codes,v_batches,(select coalesce(array_agg(x order by x),'{}') from unnest(p_live_ids) x),btrim(p_name),p_whatsapp,v_email,v_amount,'INR',(v_quote->>'price_version_id')::uuid,v_base.id,v_current,(v_prior_quote->>'price_version_id')::uuid);
 return jsonb_build_object('id',p_id,'amountPaise',v_amount,'currency','INR','state','prepared','holdUntil',statement_timestamp()+interval '15 minutes','expiresAt',v_base.expires_at);
end; $$;

create or replace function public.v2_enforce_live_capacity() returns trigger language plpgsql security definer set search_path='' as $$
declare v_occupied integer;
begin
 if new.active then
  perform 1 from public.v2_course_batches where id=new.batch_id for update;
  select count(distinct student_id) into v_occupied from (
   select student_id from public.v2_live_registrations where batch_id=new.batch_id and active and student_id<>new.student_id
   union all select student_id from public.v2_checkout_intents where new.batch_id=any(live_batches)
   and student_id<>new.student_id and state in ('prepared','creating','ready') and hold_until>statement_timestamp()
  ) places;
  if v_occupied>=public.v2_live_seat_limit(new.batch_id) then raise exception 'Live batch is full' using errcode='22023'; end if;
 end if;
 return new;
end; $$;

create or replace function public.fulfill_v2_checkout(p_id uuid,p_order text,p_payment text,p_amount integer,p_currency text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.v2_checkout_intents%rowtype; v_base public.v2_purchases%rowtype;
 v_batch uuid; v_entry jsonb; v_pub public.v2_batch_publication_revisions%rowtype; v_revision integer; v_purchase uuid;
begin
 select student_id into c.student_id from public.v2_checkout_intents where id=p_id;
 if not found then raise exception 'Checkout unavailable'; end if;
 perform 1 from public.profiles where id=c.student_id for update;
 select * into strict c from public.v2_checkout_intents where id=p_id for update;
 if p_order is null or p_order is distinct from c.provider_order_id or p_amount is distinct from c.amount_paise or p_currency is distinct from c.currency
 or p_payment is null or p_payment !~ '^pay_[A-Za-z0-9]+$' then raise exception 'Verified payment does not match checkout'; end if;
 if c.provider_payment_id is not null and c.provider_payment_id<>p_payment then raise exception 'Checkout already has a different captured payment'; end if;
 if c.state='fulfilled' then return jsonb_build_object('state','fulfilled','id',c.id,'replayed',true); end if;
 if c.state not in ('ready','review') then raise exception 'Checkout is not ready'; end if;
 update public.v2_checkout_intents set provider_payment_id=p_payment,verified_at=coalesce(verified_at,statement_timestamp()) where id=c.id returning * into c;
 begin
  if not public.v2_checkout_buyer_eligible(c.student_id) then raise exception 'Account no longer eligible'; end if;
  if c.base_purchase_id is not null then
   select * into strict v_base from public.v2_purchases where id=c.base_purchase_id for update;
   if v_base.student_id<>c.student_id or not public.v2_access_window_contains(v_base.confirmed_at,v_base.expires_at,v_base.revoked_at,statement_timestamp())
    or public.v2_effective_purchase_products(v_base.id) is distinct from c.previous_products
    or (select count(*) from public.v2_purchases p where p.student_id=c.student_id and public.v2_access_window_contains(p.confirmed_at,p.expires_at,p.revoked_at,statement_timestamp()))<>1
   then raise exception 'Upgrade eligibility changed'; end if;
  elsif exists(select 1 from public.v2_purchases p where p.student_id=c.student_id and public.v2_access_window_contains(p.confirmed_at,p.expires_at,p.revoked_at,statement_timestamp()) and public.v2_effective_purchase_products(p.id)&&c.products) then
   raise exception 'Purchased access is already active';
  end if;
  for v_entry in select x from jsonb_array_elements(c.batches) x order by x->>'batchId' loop
   v_batch:=(v_entry->>'batchId')::uuid;
   perform 1 from public.v2_course_batches where id=v_batch for update;
   select * into v_pub from public.v2_batch_publication_revisions where batch_id=v_batch order by revision desc limit 1;
   if v_pub.document->>'state' is distinct from 'published' or v_pub.revision is distinct from (v_entry->>'publicationRevision')::integer then raise exception 'Publication changed'; end if;
   if v_batch=any(c.live_batches) then
    if not exists(select 1 from jsonb_array_elements(v_pub.document->'events') e where e->>'kind'='live' and (e->>'endsAt')::timestamptz>statement_timestamp()) then raise exception 'Live batch ended'; end if;
    if not exists(select 1 from public.v2_live_registrations where batch_id=v_batch and student_id=c.student_id and active)
     and public.v2_live_occupied(v_batch,c.id)>=public.v2_live_seat_limit(v_batch) then raise exception 'Live batch is full'; end if;
   end if;
  end loop;
  if c.base_purchase_id is null then
   v_purchase:=public.grant_v2_purchase(c.student_id,c.products,'razorpay:'||p_payment,c.verified_at,c.price_version_id,c.amount_paise,c.currency);
  else
   v_purchase:=c.base_purchase_id;
   insert into public.v2_purchase_upgrades(checkout_id,purchase_id,products,amount_paise,confirmed_at)
   values(c.id,v_purchase,c.products,c.amount_paise,c.verified_at);
  end if;
  -- Only a newly marked signup may be activated; existing disabled accounts are excluded above.
  update public.profiles set is_active=true,full_name=c.full_name where id=c.student_id and not is_active;
  for v_entry in select x from jsonb_array_elements(c.batches) x order by x->>'batchId' loop
   v_batch:=(v_entry->>'batchId')::uuid;
   insert into public.v2_batch_enrollments(batch_id,student_id,active,revision,actor_id)
    values(v_batch,c.student_id,true,1,c.student_id)
    on conflict(batch_id,student_id) do update set active=true,revision=public.v2_batch_enrollments.revision+1,actor_id=c.student_id,updated_at=statement_timestamp();
   if v_batch=any(c.live_batches) and not exists(select 1 from public.v2_live_registrations where batch_id=v_batch and student_id=c.student_id and active) then
    insert into public.v2_live_registrations(batch_id,student_id,active,provenance,revision,actor_id)
     values(v_batch,c.student_id,true,'verified_payment',1,c.student_id)
     on conflict(batch_id,student_id) do update set active=true,provenance='verified_payment',revision=public.v2_live_registrations.revision+1,actor_id=c.student_id,updated_at=statement_timestamp()
     returning revision into v_revision;
    insert into public.v2_live_registration_audit(batch_id,student_id,revision,active,actor_id) values(v_batch,c.student_id,v_revision,true,c.student_id);
   end if;
  end loop;
  update public.v2_checkout_intents set state='fulfilled',purchase_id=v_purchase,fulfilled_at=statement_timestamp(),issue=null where id=c.id;
 exception when others then
  -- The subtransaction rolls back all grants, activation and enrollment before recording review state.
  update public.v2_checkout_intents set state='review',issue='fulfillment_conflict' where id=c.id;
  return jsonb_build_object('state','review','id',c.id,'replayed',false);
 end;
 return jsonb_build_object('state','fulfilled','id',c.id,'replayed',false);
end; $$;

revoke all on function public.v2_live_seat_limit(uuid), public.get_v2_batch_seat_limit(uuid), public.set_v2_batch_seat_limit(uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.get_v2_batch_seat_limit(uuid), public.set_v2_batch_seat_limit(uuid, integer) to authenticated;

commit;
