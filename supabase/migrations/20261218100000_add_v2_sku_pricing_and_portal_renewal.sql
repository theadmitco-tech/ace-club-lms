-- Course selection page pricing, one portal end date per student and the monthly portal renewal.
--
-- * Live Course (full_batch) costs Rs 30,000 from now on; recorded subjects keep 10,000 / 18,000 / 25,000,
--   priced by the number of new subjects in one purchase. Owned subjects can't be bought again and
--   earlier purchases earn no discount.
-- * Each new purchase gives three months of portal access from its payment date. The student's single
--   end date never moves earlier, so access bought under the earlier six-month rule keeps its date.
-- * Everything a student has ever bought (and not had revoked) opens while the portal is open.
-- * Recorded subjects come through the shared library batches; only the Live Course takes a live seat.
-- * After the portal ends, Rs 250 renews it for one month.
--
-- Checkouts prepared before this migration keep their original behaviour when they are paid.
begin;

insert into public.v2_price_versions(id,product_kind,crash_count,amount_paise,effective_from)
values('a1000000-0000-4000-8000-000000000005','full_batch',0,3000000,statement_timestamp())
on conflict(id) do nothing;

create table public.v2_portal_renewal_prices(
 id uuid primary key,
 amount_paise integer not null check(amount_paise>0),
 currency text not null default 'INR' check(currency='INR'),
 months integer not null check(months between 1 and 12),
 effective_from timestamptz not null unique
);
insert into public.v2_portal_renewal_prices(id,amount_paise,months,effective_from)
values('a2000000-0000-4000-8000-000000000001',25000,1,'-infinity');
create trigger v2_renewal_price_history_immutable before update or delete on public.v2_portal_renewal_prices
 for each row execute function public.reject_v2_price_rewrite();
alter table public.v2_portal_renewal_prices enable row level security;
revoke all on public.v2_portal_renewal_prices from public,anon,authenticated,service_role;
grant select on public.v2_portal_renewal_prices to anon,authenticated;
create policy v2_renewal_prices_read on public.v2_portal_renewal_prices for select to anon,authenticated using(true);

create table public.v2_portal_access(
 student_id uuid primary key references public.profiles(id) on delete restrict,
 expires_at timestamptz not null check(isfinite(expires_at)),
 updated_at timestamptz not null default statement_timestamp()
);
alter table public.v2_portal_access enable row level security;
revoke all on public.v2_portal_access from public,anon,authenticated,service_role;

-- Purchases made under the portal rule; their own six-month column is not their end date.
alter table public.v2_purchases add column portal_managed boolean not null default false;

alter table public.v2_checkout_intents
 add column kind text not null default 'course' check(kind in ('course','renewal')),
 add column portal_months integer check(portal_months between 1 and 12),
 add column renewal_price_id uuid references public.v2_portal_renewal_prices(id),
 alter column price_version_id drop not null;
alter table public.v2_checkout_intents add constraint v2_checkout_kind_shape check(
 (kind='course' and price_version_id is not null and renewal_price_id is null)
 or (kind='renewal' and price_version_id is null and renewal_price_id is not null and portal_months is not null
  and cardinality(products)=0 and live_batches='{}' and batches='[]'::jsonb and base_purchase_id is null));

-- Full Course access covers each subject's recorded course.
create function public.v2_covered_products(p_codes text[]) returns text[] language sql immutable set search_path='' as $$
 select coalesce(array_agg(distinct code order by code),'{}') from (
  select unnest(coalesce(p_codes,'{}')) code
  union select unnest(array['quant_crash','verbal_crash','di_crash']) where 'full_batch'=any(coalesce(p_codes,'{}'))
 ) c;
$$;

-- Products the student has paid for at any time, excluding revoked purchases.
create function public.v2_paid_owned_products(p_student uuid) returns text[] language sql stable security definer set search_path='' as $$
 select coalesce(array_agg(distinct code order by code),'{}') from (
  select unnest(public.v2_effective_purchase_products(p.id)) code from public.v2_purchases p
  where p.student_id=p_student and p.revoked_at is null and p.confirmed_at<=statement_timestamp()
 ) o;
$$;

-- Paid and current Admin-granted products, with Full Course covering each subject; used to refuse repeat purchases.
create function public.v2_owned_products(p_student uuid) returns text[] language sql stable security definer set search_path='' as $$
 select public.v2_covered_products(public.v2_paid_owned_products(p_student)||coalesce((select array_agg(a.product_code) from public.v2_manual_access a
  where a.student_id=p_student and public.v2_access_window_contains(a.starts_at,a.expires_at,a.revoked_at,statement_timestamp())),'{}'));
$$;

-- The single portal end date: the portal record, or a purchase made under the earlier six-month rule, whichever is later.
create function public.v2_portal_expires_at(p_student uuid) returns timestamptz language sql stable security definer set search_path='' as $$
 select nullif(greatest(
  coalesce((select expires_at from public.v2_portal_access where student_id=p_student),'-infinity'::timestamptz),
  coalesce((select max(expires_at) from public.v2_purchases where student_id=p_student and revoked_at is null and not portal_managed),'-infinity'::timestamptz)
 ),'-infinity'::timestamptz);
$$;

create function public.v2_portal_open(p_student uuid) returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(statement_timestamp()<public.v2_portal_expires_at(p_student),false);
$$;

create or replace function public.v2_paid_access(p_product_code text,p_section text default null)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles s join public.v2_products product on product.code=any(public.v2_covered_products(public.v2_paid_owned_products(s.id)))
 where s.id=auth.uid() and s.role='student' and s.is_active and product.code=p_product_code
 and (p_section is null or p_section=any(product.sections)) and public.v2_portal_open(s.id));
$$;

create or replace function public.v2_paid_access_list() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('product_code',product.code,'sections',product.sections,'expires_at',public.v2_portal_expires_at(s.id)) order by product.code),'[]')
 from public.profiles s join public.v2_products product on product.code=any(public.v2_paid_owned_products(s.id))
 where s.id=auth.uid() and s.role='student' and s.is_active and public.v2_portal_open(s.id);
$$;

create or replace function public.v2_paid_student_has_product(p_student uuid,p_product text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles s where s.id=p_student and s.role='student' and s.is_active
 and public.v2_entitlement_product_code(p_product)=any(public.v2_covered_products(public.v2_paid_owned_products(s.id)))
 and public.v2_portal_open(s.id));
$$;

create or replace function public.get_my_v2_purchase_packages() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'products',public.v2_effective_purchase_products(p.id),'expiresAt',public.v2_portal_expires_at(s.id)) order by p.id),'[]')
 from public.v2_purchases p join public.profiles s on s.id=p.student_id where s.id=auth.uid() and s.role='student' and s.is_active
 and p.revoked_at is null and public.v2_portal_open(s.id);
$$;

-- What the course page and My access need: owned products, the portal end date and renewal eligibility.
create function public.get_my_v2_portal() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'owned',to_jsonb(public.v2_owned_products(s.id)),
  'expiresAt',public.v2_portal_expires_at(s.id),
  'open',public.v2_portal_open(s.id),
  'renewal',case when cardinality(public.v2_paid_owned_products(s.id))>0 and not public.v2_portal_open(s.id) then
   (select jsonb_build_object('amountPaise',r.amount_paise,'currency',r.currency,'months',r.months) from public.v2_portal_renewal_prices r
    where r.effective_from<=statement_timestamp() order by r.effective_from desc limit 1) end)
 from public.profiles s where s.id=auth.uid() and s.role='student';
$$;

create or replace function public.get_my_v2_checkouts() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'products',c.products,'batches',c.batches,'liveBatches',c.live_batches,'amountPaise',c.amount_paise,'currency',c.currency,'state',c.state,'holdUntil',c.hold_until,'createdAt',c.created_at,'confirmedAt',c.verified_at,
  'expiresAt',case when c.kind='renewal' or p.portal_managed then public.v2_portal_expires_at(c.student_id) else p.expires_at end,
  'upgrade',c.base_purchase_id is not null,'renewal',c.kind='renewal') order by c.created_at desc),'[]')
 from (select * from public.v2_checkout_intents where student_id=auth.uid() order by created_at desc limit 20) c
 left join public.v2_purchases p on p.id=c.purchase_id;
$$;

create or replace function public.prepare_v2_checkout(p_id uuid,p_products text[],p_batch_ids uuid[],p_live_ids uuid[],p_name text,p_whatsapp text,p_upgrade boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_student uuid:=auth.uid(); v_codes text[]; v_old public.v2_checkout_intents%rowtype;
 v_quote jsonb; v_batch uuid; v_item jsonb; v_batches jsonb:='[]'; v_amount integer; v_email text; v_sections text[];
begin
 if v_student is null then raise exception 'Verified Google sign-in required' using errcode='42501'; end if;
 perform 1 from public.profiles where id=v_student for update;
 if not public.v2_checkout_buyer_eligible(v_student) then raise exception 'Student checkout is unavailable for this account' using errcode='42501'; end if;
 if p_id is null or p_upgrade is null or length(btrim(p_name)) not between 1 and 120 or p_name is null
 or p_whatsapp is null or p_whatsapp !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Name and international WhatsApp number required' using errcode='22023'; end if;
 if p_upgrade then raise exception 'Add new subjects as a new purchase' using errcode='22023'; end if;
 select product_codes into v_codes from public.v2_purchase_shape(p_products);
 if p_batch_ids is null or p_live_ids is null then raise exception 'Invalid batch selection' using errcode='22023'; end if;
 if 'full_batch'=any(v_codes) then
  if cardinality(p_batch_ids)<>1 or p_live_ids is distinct from p_batch_ids then raise exception 'Choose one live batch for the Live Course' using errcode='22023'; end if;
 elsif cardinality(p_batch_ids)<>0 or cardinality(p_live_ids)<>0 then raise exception 'Recorded courses do not include a live batch' using errcode='22023'; end if;
 select * into v_old from public.v2_checkout_intents where id=p_id;
 if found then
  if v_old.student_id<>v_student or v_old.kind<>'course' or v_old.portal_months is null or v_old.products<>v_codes
   or v_old.live_batches<>(select coalesce(array_agg(x order by x),'{}') from unnest(p_live_ids) x)
   or v_old.full_name<>btrim(p_name) or v_old.whatsapp<>p_whatsapp
   or coalesce((select array_agg((x->>'batchId')::uuid order by x->>'batchId') from jsonb_array_elements(v_old.batches) x),'{}')<>coalesce((select array_agg(x order by x) from unnest(p_batch_ids) x),'{}')
  then raise exception 'Checkout identifier already used' using errcode='22023'; end if;
  return jsonb_build_object('id',v_old.id,'amountPaise',v_old.amount_paise,'currency',v_old.currency,'state',v_old.state,'holdUntil',v_old.hold_until);
 end if;
 if exists(select 1 from public.v2_checkout_intents where student_id=v_student and state in ('prepared','creating','ready') and hold_until>statement_timestamp()) then
  raise exception 'An active checkout already exists; resume it or wait for its expiry' using errcode='22023'; end if;
 if (select count(*) from public.v2_checkout_intents where student_id=v_student and created_at>statement_timestamp()-interval '1 day')>=20 then raise exception 'Checkout limit reached' using errcode='22023'; end if;
 if v_codes&&public.v2_owned_products(v_student) then raise exception 'You already have one of these courses' using errcode='22023'; end if;
 select array_agg(distinct s) into v_sections from public.v2_products p cross join unnest(p.sections) s where p.code=any(v_codes);
 if exists(select 1 from unnest(v_sections) s where not exists(select 1 from public.v2_library_sources l where l.section=s and public.v2_curriculum_source(l.batch_id) is not null))
 then raise exception 'This course is not open for purchase yet' using errcode='22023'; end if;
 v_quote:=public.quote_v2_products(v_codes); v_amount:=(v_quote->>'amount_paise')::integer;
 for v_batch in select x from unnest(p_batch_ids) x order by x loop
  perform 1 from public.v2_course_batches where id=v_batch for update;
  select x into v_item from jsonb_array_elements(public.list_v2_sales_catalogue()) x where x->>'batchId'=v_batch::text;
  if v_item is null or v_item->>'entitlementProductCode' is distinct from 'full_batch' then raise exception 'Published live batch unavailable' using errcode='22023'; end if;
  if not exists(select 1 from jsonb_array_elements(v_item->'events') e where (e->>'endsAt')::timestamptz>statement_timestamp()) then raise exception 'Upcoming live batch required' using errcode='22023'; end if;
  if not exists(select 1 from public.v2_live_registrations where batch_id=v_batch and student_id=v_student and active)
  and public.v2_live_occupied(v_batch)>=public.v2_live_seat_limit(v_batch) then raise exception 'Live batch is full' using errcode='22023'; end if;
  v_batches:=v_batches||jsonb_build_array(jsonb_build_object('batchId',v_batch,'publicationRevision',v_item->'publicationRevision'));
 end loop;
 select lower(email) into v_email from auth.users where id=v_student;
 insert into public.v2_checkout_intents(id,student_id,products,batches,live_batches,full_name,whatsapp,email,amount_paise,currency,price_version_id,kind,portal_months)
 values(p_id,v_student,v_codes,v_batches,(select coalesce(array_agg(x order by x),'{}') from unnest(p_live_ids) x),btrim(p_name),p_whatsapp,v_email,v_amount,'INR',(v_quote->>'price_version_id')::uuid,'course',3);
 return jsonb_build_object('id',p_id,'amountPaise',v_amount,'currency','INR','state','prepared','holdUntil',statement_timestamp()+interval '15 minutes',
  'expiresAt',greatest(statement_timestamp()+interval '3 months',coalesce(public.v2_portal_expires_at(v_student),'-infinity'::timestamptz)));
end; $$;

create function public.prepare_v2_renewal(p_id uuid,p_name text,p_whatsapp text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_student uuid:=auth.uid(); v_old public.v2_checkout_intents%rowtype; v_price public.v2_portal_renewal_prices%rowtype; v_email text;
begin
 if v_student is null then raise exception 'Verified Google sign-in required' using errcode='42501'; end if;
 perform 1 from public.profiles where id=v_student for update;
 if not public.v2_checkout_buyer_eligible(v_student) then raise exception 'Student checkout is unavailable for this account' using errcode='42501'; end if;
 if p_id is null or p_name is null or length(btrim(p_name)) not between 1 and 120
 or p_whatsapp is null or p_whatsapp !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'Name and international WhatsApp number required' using errcode='22023'; end if;
 select * into v_old from public.v2_checkout_intents where id=p_id;
 if found then
  if v_old.student_id<>v_student or v_old.kind<>'renewal' or v_old.full_name<>btrim(p_name) or v_old.whatsapp<>p_whatsapp then raise exception 'Checkout identifier already used' using errcode='22023'; end if;
  return jsonb_build_object('id',v_old.id,'amountPaise',v_old.amount_paise,'currency',v_old.currency,'state',v_old.state,'holdUntil',v_old.hold_until);
 end if;
 if exists(select 1 from public.v2_checkout_intents where student_id=v_student and state in ('prepared','creating','ready') and hold_until>statement_timestamp()) then
  raise exception 'An active checkout already exists; resume it or wait for its expiry' using errcode='22023'; end if;
 if (select count(*) from public.v2_checkout_intents where student_id=v_student and created_at>statement_timestamp()-interval '1 day')>=20 then raise exception 'Checkout limit reached' using errcode='22023'; end if;
 if cardinality(public.v2_paid_owned_products(v_student))=0 then raise exception 'There is no purchased course to renew' using errcode='22023'; end if;
 if public.v2_portal_open(v_student) then raise exception 'Portal access is still active; renewal opens after it ends' using errcode='22023'; end if;
 select * into v_price from public.v2_portal_renewal_prices where effective_from<=statement_timestamp() order by effective_from desc limit 1;
 if not found then raise exception 'Renewal price unavailable' using errcode='22023'; end if;
 select lower(email) into v_email from auth.users where id=v_student;
 insert into public.v2_checkout_intents(id,student_id,products,batches,live_batches,full_name,whatsapp,email,amount_paise,currency,kind,portal_months,renewal_price_id)
 values(p_id,v_student,'{}','[]','{}',btrim(p_name),p_whatsapp,v_email,v_price.amount_paise,'INR','renewal',v_price.months,v_price.id);
 return jsonb_build_object('id',p_id,'amountPaise',v_price.amount_paise,'currency','INR','state','prepared','holdUntil',statement_timestamp()+interval '15 minutes',
  'expiresAt',statement_timestamp()+make_interval(months=>v_price.months));
end; $$;

create or replace function public.fulfill_v2_checkout(p_id uuid,p_order text,p_payment text,p_amount integer,p_currency text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.v2_checkout_intents%rowtype; v_base public.v2_purchases%rowtype;
 v_batch uuid; v_entry jsonb; v_pub public.v2_batch_publication_revisions%rowtype; v_revision integer; v_purchase uuid;
 v_previous timestamptz; v_sections text[];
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
  if c.kind='renewal' then
   -- A paid renewal always adds its months, counted from the later of payment and the current end date.
   if cardinality(public.v2_paid_owned_products(c.student_id))=0 then raise exception 'Nothing to renew'; end if;
   v_previous:=public.v2_portal_expires_at(c.student_id);
   insert into public.v2_portal_access(student_id,expires_at)
    values(c.student_id,greatest(c.verified_at,coalesce(v_previous,c.verified_at))+make_interval(months=>c.portal_months))
    on conflict(student_id) do update set expires_at=excluded.expires_at,updated_at=statement_timestamp();
   update public.v2_checkout_intents set state='fulfilled',fulfilled_at=statement_timestamp(),issue=null where id=c.id;
   return jsonb_build_object('state','fulfilled','id',c.id,'replayed',false);
  end if;
  if c.portal_months is not null then
   if c.products&&public.v2_owned_products(c.student_id) then raise exception 'Purchased access is already active'; end if;
  elsif c.base_purchase_id is not null then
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
  v_previous:=public.v2_portal_expires_at(c.student_id);
  if c.base_purchase_id is null then
   v_purchase:=public.grant_v2_purchase(c.student_id,c.products,'razorpay:'||p_payment,c.verified_at,c.price_version_id,c.amount_paise,c.currency);
  else
   v_purchase:=c.base_purchase_id;
   insert into public.v2_purchase_upgrades(checkout_id,purchase_id,products,amount_paise,confirmed_at)
   values(c.id,v_purchase,c.products,c.amount_paise,c.verified_at);
  end if;
  if c.portal_months is not null then
   update public.v2_purchases set portal_managed=true where id=v_purchase;
   insert into public.v2_portal_access(student_id,expires_at)
    values(c.student_id,greatest(c.verified_at+make_interval(months=>c.portal_months),coalesce(v_previous,'-infinity'::timestamptz)))
    on conflict(student_id) do update set expires_at=excluded.expires_at,updated_at=statement_timestamp();
  end if;
  -- Only a newly marked signup may be activated; existing disabled accounts are excluded above.
  update public.profiles set is_active=true,full_name=c.full_name where id=c.student_id and not is_active;
  if c.portal_months is not null then
   select array_agg(distinct s) into v_sections from public.v2_products p cross join unnest(p.sections) s where p.code=any(c.products);
  end if;
  for v_batch in select (x->>'batchId')::uuid from jsonb_array_elements(c.batches) x
   union select l.batch_id from public.v2_library_sources l where l.section=any(coalesce(v_sections,'{}')) loop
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
  -- The subtransaction rolls back all grants, activation, portal dates and enrollment before recording review state.
  update public.v2_checkout_intents set state='review',issue='fulfillment_conflict' where id=c.id;
  return jsonb_build_object('state','review','id',c.id,'replayed',false);
 end;
 return jsonb_build_object('state','fulfilled','id',c.id,'replayed',false);
end; $$;

create or replace function public.list_v2_checkout_exceptions() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not public.is_portal_admin() then raise exception 'Active Admin access required' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'state',state,'amountPaise',amount_paise,'products',products,'createdAt',created_at,'issue',issue,'renewal',kind='renewal') order by created_at),'[]')
 from public.v2_checkout_intents where state='review' or (state in ('creating','ready') and hold_until<=statement_timestamp()));
end; $$;

revoke all on function public.v2_covered_products(text[]),public.v2_paid_owned_products(uuid),public.v2_owned_products(uuid),
 public.v2_portal_expires_at(uuid),public.v2_portal_open(uuid) from public,anon,authenticated,service_role;
revoke all on function public.get_my_v2_portal(),public.prepare_v2_renewal(uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_my_v2_portal(),public.prepare_v2_renewal(uuid,text,text) to authenticated;

commit;
