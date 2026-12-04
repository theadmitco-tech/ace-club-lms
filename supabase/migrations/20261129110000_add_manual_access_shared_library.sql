begin;

-- Manual grants remain independent of the verified payment ledger.
create table public.v2_manual_access (
 id uuid primary key, student_id uuid not null references public.profiles(id),
 product_code text not null references public.v2_products(code),
 starts_at timestamptz not null default statement_timestamp(),
 expires_at timestamptz not null default statement_timestamp()+interval '6 months',
 revoked_at timestamptz, actor_id uuid not null references public.profiles(id),
 reason text not null check(length(btrim(reason)) between 1 and 500),
 batch_id uuid references public.v2_course_batches(id), live boolean not null default false,
 check(expires_at>starts_at)
);
alter table public.v2_manual_access enable row level security;
revoke all on public.v2_manual_access from public,anon,authenticated,service_role;
grant select on public.v2_manual_access to authenticated;
create policy manual_access_read on public.v2_manual_access for select to authenticated
 using(public.is_portal_admin() or student_id=auth.uid());

alter function public.can_access_v2_product(text,text) rename to v2_paid_access;
alter function public.get_my_v2_access() rename to v2_paid_access_list;
alter function public.v2_student_has_product(uuid,text) rename to v2_paid_student_has_product;
revoke all on function public.v2_paid_access(text,text),public.v2_paid_access_list(),public.v2_paid_student_has_product(uuid,text) from public,anon,authenticated,service_role;
create function public.v2_manual_has_product(p_student uuid,p_product text,p_section text default null)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.v2_manual_access a join public.profiles s on s.id=a.student_id
 join public.v2_products product on product.code=coalesce(public.v2_entitlement_product_code(p_product),p_product)
 where a.student_id=p_student and s.role='student' and s.is_active
 and (a.product_code=product.code or (a.product_code='full_batch' and product.code in ('quant_crash','verbal_crash','di_crash')))
 and (p_section is null or p_section=any(product.sections))
 and public.v2_access_window_contains(a.starts_at,a.expires_at,a.revoked_at,statement_timestamp()));
$$;
create function public.can_access_v2_product(p_product_code text,p_section text default null)
returns boolean language sql stable security definer set search_path='' as $$
 select public.v2_paid_access(p_product_code,p_section) or public.v2_manual_has_product(auth.uid(),p_product_code,p_section);
$$;
create function public.v2_student_has_product(p_student uuid,p_product text)
returns boolean language sql stable security definer set search_path='' as $$
 select public.v2_paid_student_has_product(p_student,p_product) or public.v2_manual_has_product(p_student,p_product);
$$;
create function public.get_my_v2_access() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('product_code',code,'sections',sections,'expires_at',expires_at) order by code),'[]')
 from (select product.code,product.sections,max(a.expires_at) expires_at from public.v2_products product
 join (select x->>'product_code' code,(x->>'expires_at')::timestamptz expires_at from jsonb_array_elements(public.v2_paid_access_list()) x
 union all select product.code,a.expires_at from public.v2_manual_access a join public.v2_products product
 on a.product_code=product.code or (a.product_code='full_batch' and product.code in ('quant_crash','verbal_crash','di_crash'))
 join public.profiles s on s.id=a.student_id where a.student_id=auth.uid() and s.role='student' and s.is_active
 and public.v2_access_window_contains(a.starts_at,a.expires_at,a.revoked_at,statement_timestamp())) a on a.code=product.code
 group by product.code,product.sections) grants;
$$;

-- A cohort is operational only while explicitly active. Historical rows remain available.
create function public.v2_single_live_batch() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.active then
  perform 1 from public.profiles where id=new.student_id for update;
  if tg_table_name='v2_live_registrations' or exists(select 1 from public.v2_course_batch_revisions r
    where r.batch_id=new.batch_id and r.revision=(select max(revision) from public.v2_course_batch_revisions where batch_id=new.batch_id)
    and exists(select 1 from jsonb_array_elements(r.document->'events') e where e->>'kind'='live')) then
   if exists(select 1 from public.v2_batch_enrollments e join public.v2_course_batch_revisions r on r.batch_id=e.batch_id
     and r.revision=(select max(revision) from public.v2_course_batch_revisions where batch_id=e.batch_id)
     where e.student_id=new.student_id and e.active and e.batch_id<>new.batch_id
     and exists(select 1 from jsonb_array_elements(r.document->'events') x where x->>'kind'='live'))
    or exists(select 1 from public.v2_live_registrations where student_id=new.student_id and active and batch_id<>new.batch_id)
   then raise exception 'Student already has an active live batch. End the existing enrollment and live seat before transferring.' using errcode='22023';end if;
  end if;
 end if;
 return new;
end;$$;
create trigger v2_single_live_enrollment before insert or update on public.v2_batch_enrollments for each row execute function public.v2_single_live_batch();
create trigger v2_single_live_registration before insert or update on public.v2_live_registrations for each row execute function public.v2_single_live_batch();
create function public.v2_single_live_checkout() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.profiles where id=new.student_id for update;
 if cardinality(new.live_batches)>1 then raise exception 'Only one active live batch is allowed' using errcode='22023';end if;
 if cardinality(new.live_batches)=1 and (
 exists(select 1 from public.v2_live_registrations r where r.student_id=new.student_id and r.active and not r.batch_id=any(new.live_batches))
 or exists(select 1 from public.v2_batch_enrollments e join public.v2_course_batch_revisions r on r.batch_id=e.batch_id
 and r.revision=(select max(revision) from public.v2_course_batch_revisions where batch_id=e.batch_id)
 where e.student_id=new.student_id and e.active and not e.batch_id=any(new.live_batches)
 and exists(select 1 from jsonb_array_elements(r.document->'events') x where x->>'kind'='live'))
 or exists(select 1 from public.v2_checkout_intents c where c.student_id=new.student_id and c.id<>new.id
 and c.state in ('prepared','creating','ready') and c.hold_until>statement_timestamp() and cardinality(c.live_batches)>0 and c.live_batches<>new.live_batches))
 then raise exception 'Student already has an active live batch' using errcode='22023';end if;
 return new;
end;$$;
create trigger v2_single_live_checkout before insert or update of live_batches on public.v2_checkout_intents for each row execute function public.v2_single_live_checkout();
create function public.end_v2_live_batch(p_student uuid,p_batch uuid,p_enrollment_revision integer,p_live_revision integer) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.v2_content_assert_admin();
 perform 1 from public.profiles where id=p_student for update;
 if coalesce((select revision from public.v2_batch_enrollments where batch_id=p_batch and student_id=p_student),0) is distinct from p_enrollment_revision
 or coalesce((select revision from public.v2_live_registrations where batch_id=p_batch and student_id=p_student),0) is distinct from p_live_revision
 then raise exception 'Enrollment changed; reload before ending the batch' using errcode='PT409';end if;
 if p_live_revision>0 then perform public.set_v2_live_registration(p_batch,p_student,false,p_live_revision);end if;
 if p_enrollment_revision>0 then perform public.set_v2_batch_enrollment(p_batch,p_student,false,p_enrollment_revision);end if;
end;$$;

-- Sources are selected explicitly by Admin; ambiguous libraries are never guessed.
create table public.v2_library_sources (
 section text primary key check(section in ('quant','verbal','di')),
 batch_id uuid not null references public.v2_course_batches(id),
 actor_id uuid not null references public.profiles(id), updated_at timestamptz not null default statement_timestamp()
);
create table public.v2_library_source_audit (
 id bigint generated always as identity primary key, section text not null, batch_id uuid not null,
 actor_id uuid not null references public.profiles(id), created_at timestamptz not null default statement_timestamp()
);
alter table public.v2_library_sources enable row level security;
alter table public.v2_library_source_audit enable row level security;
revoke all on public.v2_library_sources,public.v2_library_source_audit from public,anon,authenticated,service_role;
grant select on public.v2_library_sources,public.v2_library_source_audit to authenticated;
create policy library_sources_admin on public.v2_library_sources for select to authenticated using(public.is_portal_admin());
create policy library_audit_admin on public.v2_library_source_audit for select to authenticated using(public.is_portal_admin());
-- Only an unambiguous existing subject library can be adopted automatically.
insert into public.v2_library_sources(section,batch_id,actor_id)
 select section,batch_id,actor_id from (
 select b.product_code section,b.id batch_id,p.actor_id,count(*) over(partition by b.product_code) candidates
 from public.v2_course_batches b
 join lateral(select * from public.v2_batch_publication_revisions where batch_id=b.id order by revision desc limit 1) p on p.document->>'state'='published'
 join public.v2_course_batch_revisions r on r.batch_id=b.id and r.revision=p.batch_revision
 where b.product_code in ('quant','verbal','di')
 and not exists(select 1 from jsonb_array_elements(r.document->'events') e where e->>'kind'='live')
 and exists(select 1 from jsonb_array_elements(r.document->'sessions') s where s->>'section'=b.product_code)
 ) candidates where candidates=1;
create function public.set_v2_library_source(p_section text,p_batch uuid) returns void language plpgsql security definer set search_path='' as $$
declare source jsonb;
begin
 perform public.v2_content_assert_admin();
 perform pg_advisory_xact_lock(hashtextextended('v2-content-publishing',0));
 source:=public.v2_curriculum_source(p_batch);
 if p_section is null or p_section not in ('quant','verbal','di') or source is null
 or not exists(select 1 from jsonb_array_elements(source->'sessions') s where s->>'section'=p_section)
 or exists(select 1 from public.v2_course_batch_revisions r where r.batch_id=p_batch
 and r.revision=(select max(revision) from public.v2_course_batch_revisions where batch_id=p_batch)
 and exists(select 1 from jsonb_array_elements(r.document->'events') e where e->>'kind'='live'))
 then raise exception 'A published subject library without live events is required' using errcode='22023';end if;
 insert into public.v2_library_sources values(p_section,p_batch,auth.uid(),statement_timestamp())
 on conflict(section) do update set batch_id=excluded.batch_id,actor_id=excluded.actor_id,updated_at=excluded.updated_at;
 insert into public.v2_library_source_audit(section,batch_id,actor_id) values(p_section,p_batch,auth.uid());
end;$$;

alter function public.v2_compose_content(jsonb,uuid,integer,boolean) rename to v2_compose_cohort_content;
create function public.v2_compose_content(p_course jsonb,p_preview_id uuid default null,p_preview_revision integer default null,p_preview_visible boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; source jsonb; sessions jsonb:='[]'; v_section text; library uuid;
begin
 if p_course is null then return null;end if;
 result:=public.v2_compose_cohort_content(p_course,p_preview_id,p_preview_revision,p_preview_visible);
 for v_section in select unnest(array['quant','verbal','di']) loop
  if p_course->>'productCode'<> 'full_course' and p_course->>'productCode'<>v_section then continue;end if;
  select batch_id into library from public.v2_library_sources l where l.section=v_section;
  if library is null then
   select sessions||coalesce(jsonb_agg(s),'[]') into sessions from jsonb_array_elements(result->'sessions') s where s->>'section'=v_section;
  else
   source:=public.v2_curriculum_source(library);
   if source is null then continue;end if;
   source:=public.v2_compose_local_content(source,p_preview_id,p_preview_revision,p_preview_visible);
   select sessions||coalesce(jsonb_agg(s),'[]') into sessions from jsonb_array_elements(source->'sessions') s where s->>'section'=v_section;
  end if;
 end loop;
 select sessions||coalesce(jsonb_agg(s),'[]') into sessions from jsonb_array_elements(result->'sessions') s where s->>'section'='programme';
 return jsonb_set(result,'{sessions}',sessions);
end;$$;
alter function public.v2_content_placements(jsonb,uuid,integer,boolean) rename to v2_cohort_content_placements;
create function public.v2_content_placements(p_course jsonb,p_preview_id uuid default null,p_preview_revision integer default null,p_preview_visible boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;source jsonb;library record;
begin
 if p_course is null then return '[]';end if;
 result:=public.v2_cohort_content_placements(p_course,p_preview_id,p_preview_revision,p_preview_visible);
 for library in select distinct batch_id from public.v2_library_sources loop
  source:=public.v2_curriculum_source(library.batch_id);
  if source is not null then
   source:=jsonb_set(source,'{sessions}',p_course->'sessions');
   result:=result||public.v2_local_content_placements(source,p_preview_id,p_preview_revision,p_preview_visible);
  end if;
 end loop;
 return (select coalesce(jsonb_agg(x),'[]') from (select distinct value x from jsonb_array_elements(result)) unique_items);
end;$$;
alter function public.v2_curriculum_identity(uuid,uuid) rename to v2_cohort_curriculum_identity;
create function public.v2_curriculum_identity(p_batch uuid,p_session uuid) returns uuid language sql stable security definer set search_path='' as $$
 select coalesce((select l.batch_id from public.v2_library_sources l
 cross join lateral jsonb_array_elements(public.v2_curriculum_source(l.batch_id)->'sessions') s
 where s->>'section'=l.section and s->>'key'=p_session::text limit 1),public.v2_cohort_curriculum_identity(p_batch,p_session));
$$;
alter function public.v2_content_scope(uuid,integer,text) rename to v2_cohort_content_scope;
create function public.v2_content_scope(p_id uuid,p_revision integer,p_action text) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;targets jsonb;
begin
 result:=public.v2_cohort_content_scope(p_id,p_revision,p_action);
 select coalesce(jsonb_agg(distinct target||jsonb_build_object('batchId',b.id,'courseTitle',coalesce(p.document->>'title','Future cohort'),'publicationRevision',coalesce(p.revision,1))),'[]') into targets
 from jsonb_array_elements(result->'targets') target
 join public.v2_library_sources l on l.batch_id=(target->>'batchId')::uuid
 join public.v2_course_batches b on b.id<>l.batch_id and (b.product_code='full_course' or b.product_code=l.section)
 left join lateral(select * from public.v2_batch_publication_revisions where batch_id=b.id order by revision desc limit 1) p on true;
 return result||jsonb_build_object('targets',(result->'targets')||targets,'fingerprint',encode(sha256(convert_to((result->>'fingerprint')||targets::text||coalesce((select jsonb_agg(to_jsonb(l) order by section)::text from public.v2_library_sources l),'[]'),'UTF8')),'hex'));
end;$$;

create function public.grant_v2_manual_enrollment(p_request uuid,p_student uuid,p_product text,p_batch uuid,p_live boolean,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare grant_row public.v2_manual_access%rowtype; code text;rev integer;source record;
begin
 perform public.v2_content_assert_admin();
 if p_request is null or p_student is null or p_live is null or p_reason is null or length(btrim(p_reason)) not between 1 and 500
 or p_product not in ('full_batch','quant_crash','verbal_crash','di_crash') or p_product is null then raise exception 'Student, course and reason are required' using errcode='22023';end if;
 perform 1 from public.profiles where id=p_student and role='student' for update;
 if not found then raise exception 'Student account required' using errcode='22023';end if;
 select * into grant_row from public.v2_manual_access where id=p_request;
 if found then
  if grant_row.student_id<>p_student or grant_row.product_code<>p_product or grant_row.reason<>btrim(p_reason) or grant_row.batch_id is distinct from p_batch or grant_row.live<>p_live then raise exception 'Request already used';end if;
  return jsonb_build_object('studentId',p_student,'expiresAt',grant_row.expires_at,'replayed',true);
 end if;
 if p_live and p_batch is null then raise exception 'Live batch required';end if;
 if exists(select 1 from unnest(case when p_product='full_batch' then array['quant','verbal','di'] else array[replace(p_product,'_crash','')] end) s
 where not exists(select 1 from public.v2_library_sources l where l.section=s and public.v2_curriculum_source(l.batch_id) is not null))
 then raise exception 'Configure the published shared library sources before granting access';end if;
 if p_batch is not null then
  select public.v2_entitlement_product_code(product_code) into code from public.v2_course_batches where id=p_batch;
  if code is null or (p_product<>code and p_product<>'full_batch') then raise exception 'Selected batch does not match course access';end if;
 end if;
 update public.profiles set is_active=true where id=p_student;
 insert into public.v2_manual_access(id,student_id,product_code,actor_id,reason,batch_id,live) values(p_request,p_student,p_product,auth.uid(),btrim(p_reason),p_batch,p_live) returning * into grant_row;
 for source in select distinct batch_id from public.v2_library_sources where p_product='full_batch' or section=replace(p_product,'_crash','')
 union select p_batch where p_batch is not null loop
  select coalesce((select revision from public.v2_batch_enrollments where batch_id=source.batch_id and student_id=p_student),0) into rev;
  perform public.set_v2_batch_enrollment(source.batch_id,p_student,true,rev);
 end loop;
 if p_live then
  select coalesce((select revision from public.v2_live_registrations where batch_id=p_batch and student_id=p_student),0) into rev;
  perform public.set_v2_live_registration(p_batch,p_student,true,rev);
 end if;
 return jsonb_build_object('studentId',p_student,'expiresAt',grant_row.expires_at,'replayed',false);
end;$$;

revoke all on function public.v2_manual_has_product(uuid,text,text),public.v2_single_live_batch(),public.v2_compose_cohort_content(jsonb,uuid,integer,boolean),public.v2_compose_content(jsonb,uuid,integer,boolean),public.v2_cohort_content_placements(jsonb,uuid,integer,boolean),public.v2_content_placements(jsonb,uuid,integer,boolean),public.v2_cohort_curriculum_identity(uuid,uuid),public.v2_curriculum_identity(uuid,uuid),public.v2_student_has_product(uuid,text),public.set_v2_library_source(text,uuid),public.grant_v2_manual_enrollment(uuid,uuid,text,uuid,boolean,text),public.can_access_v2_product(text,text),public.get_my_v2_access() from public,anon,authenticated,service_role;
grant execute on function public.set_v2_library_source(text,uuid),public.grant_v2_manual_enrollment(uuid,uuid,text,uuid,boolean,text),public.can_access_v2_product(text,text),public.get_my_v2_access() to authenticated;
revoke all on function public.v2_single_live_checkout(),public.v2_cohort_content_scope(uuid,integer,text),public.v2_content_scope(uuid,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.v2_content_scope(uuid,integer,text) to authenticated;
revoke all on function public.end_v2_live_batch(uuid,uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.end_v2_live_batch(uuid,uuid,integer,integer) to authenticated;
commit;
