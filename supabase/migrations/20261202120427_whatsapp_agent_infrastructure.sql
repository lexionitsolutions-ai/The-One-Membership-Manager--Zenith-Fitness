-- Durable WhatsApp automation. No existing contacts are opted in or queued by this migration.
begin;
create table public.wa_settings(
 gym_id uuid primary key references public.gyms(id), agent_enabled boolean not null default false,
 scheduler_enabled boolean not null default false, production_approved boolean not null default false,
 emergency_stop boolean not null default true, test_numbers text[] not null default '{}',
 min_gap_seconds integer not null default 15 check(min_gap_seconds between 10 and 3600),
 contact_gap_seconds integer not null default 60 check(contact_gap_seconds between 30 and 86400),
 hourly_limit integer not null default 20 check(hourly_limit between 1 and 500),
 daily_limit integer not null default 100 check(daily_limit between 1 and 5000),
 outbound_start integer not null default 9 check(outbound_start between 0 and 23),
 outbound_end integer not null default 20 check(outbound_end between 1 and 24),
 check(outbound_start<outbound_end), max_attempts integer not null default 3 check(max_attempts between 1 and 5),
 ai_daily_token_limit integer not null default 100000 check(ai_daily_token_limit between 0 and 10000000),
 ai_budget_day date,ai_tokens_used integer not null default 0, next_send_at timestamptz not null default now(),
 last_send_at timestamptz,last_heartbeat timestamptz,health jsonb not null default '{}',
 updated_at timestamptz not null default now()
);
create table public.wa_contacts(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),
 phone text not null check(phone ~ '^[1-9][0-9]{9,14}$'),name text,
 opted_out boolean not null default false,sales_refused boolean not null default false,
 consent_at timestamptz,consent_source text,human_takeover boolean not null default false,handover_reason text,
 last_inbound_at timestamptz,last_send_at timestamptz,created_at timestamptz not null default now(),
 unique(gym_id,phone),unique(gym_id,id)
);
create table public.wa_messages(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),contact_id uuid not null,
 direction text not null check(direction in ('inbound','outbound','human')),
 provider_id text not null,body text not null check(length(body)<=12000),
 delivery_status text not null default 'received',created_at timestamptz not null default now(),
 foreign key(gym_id,contact_id) references public.wa_contacts(gym_id,id),unique(gym_id,provider_id,direction)
);
create index wa_messages_contact_time on public.wa_messages(gym_id,contact_id,created_at desc);
create table public.wa_jobs(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),contact_id uuid,
 kind text not null check(kind in ('inbound','reply','followup','trial_reminder','member_review','manual','test','command')),
 status text not null default 'pending' check(status in ('pending','claimed','sending','sent','done','failed','uncertain','cancelled')),
 body text not null default '',payload jsonb not null default '{}',dedupe_key text not null,
 due_at timestamptz not null default now(),expires_at timestamptz not null default (now()+interval '24 hours'),
 attempts integer not null default 0,attempted_at timestamptz,lease_token uuid,lease_until timestamptz,provider_id text,
 last_error text,created_at timestamptz not null default now(),sent_at timestamptz,
 foreign key(gym_id,contact_id) references public.wa_contacts(gym_id,id),unique(gym_id,dedupe_key)
);
create index wa_jobs_pending on public.wa_jobs(gym_id,due_at,created_at) where status='pending';
create index wa_jobs_leases on public.wa_jobs(gym_id,lease_until) where status in ('claimed','sending');
create table public.wa_knowledge(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),
 topic text not null,body text not null check(length(body)<=12000),approved boolean not null default false,
 valid_from timestamptz not null default now(),valid_until timestamptz,updated_at timestamptz not null default now(),
 check(valid_until is null or valid_until>valid_from)
);
create table public.wa_events(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),contact_id uuid,
 action text not null,details jsonb not null default '{}',actor_user_id uuid,created_at timestamptz not null default now(),
 foreign key(gym_id,contact_id) references public.wa_contacts(gym_id,id)
);
create table public.wa_trial_slots(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),service text not null,
 starts_at timestamptz not null,ends_at timestamptz not null,capacity integer not null check(capacity between 1 and 50),
 active boolean not null default true,check(ends_at>starts_at),unique(gym_id,id)
);
create table public.wa_trials(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),contact_id uuid not null,slot_id uuid not null,
 status text not null default 'booked' check(status in ('booked','attended','cancelled','missed')),
 created_at timestamptz not null default now(),foreign key(gym_id,contact_id) references public.wa_contacts(gym_id,id),
 foreign key(gym_id,slot_id) references public.wa_trial_slots(gym_id,id),unique(gym_id,slot_id,contact_id)
);
create table public.wa_callbacks(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),contact_id uuid not null,
 due_at timestamptz not null,note text not null default '',status text not null default 'pending' check(status in ('pending','done','cancelled')),
 foreign key(gym_id,contact_id) references public.wa_contacts(gym_id,id),unique(gym_id,contact_id,due_at)
);
create table public.wa_call_targets(
 id uuid primary key default gen_random_uuid(),gym_id uuid not null references public.gyms(id),staff_id uuid not null,
 target_date date not null,target integer not null check(target between 0 and 1000),
 foreign key(gym_id,staff_id) references public.staff(gym_id,id),unique(gym_id,staff_id,target_date)
);
do $$ declare t text; begin
 foreach t in array array['wa_settings','wa_contacts','wa_messages','wa_jobs','wa_knowledge','wa_events','wa_trial_slots','wa_trials','wa_callbacks','wa_call_targets'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
-- Staff access goes through the portal; no browser receives an integration or service-role credential.
create function zenith_private.wa_phone(value text) returns text language sql immutable strict set search_path='' as $$
 select case when length(n)=10 then '91'||n when length(n)=11 and left(n,1)='0' then '91'||substr(n,2) else n end
 from (select regexp_replace(value,'[^0-9]','','g') n) p;
$$;
create function zenith_private.wa_member(target_gym uuid,contact_phone text) returns uuid language sql stable security definer set search_path='' as $$
 select id from public.members where gym_id=target_gym and zenith_private.wa_phone(phone)=contact_phone order by is_archived,created_at desc limit 1;
$$;
revoke all on function zenith_private.wa_phone(text),zenith_private.wa_member(uuid,text) from public,anon,authenticated;

-- The private sender gate is checked both when claiming and immediately before dispatch.
create function zenith_private.wa_eligible(j public.wa_jobs) returns boolean language plpgsql set search_path='' as $$
declare s public.wa_settings;c public.wa_contacts; member_uuid uuid; hour_local integer;
begin
 select * into s from public.wa_settings where gym_id=j.gym_id;
 if j.kind='command' then return s.gym_id is not null;end if;
 select * into c from public.wa_contacts where gym_id=j.gym_id and id=j.contact_id;
 if s.gym_id is null or c.id is null or s.emergency_stop or c.opted_out or j.expires_at<=now() then return false;end if;
 if not s.production_approved and not(c.phone=any(s.test_numbers)) then return false;end if;
 if j.kind='test' and not(c.phone=any(s.test_numbers)) then return false;end if;
 if j.payload ? 'approved_knowledge' and exists(select 1 from jsonb_array_elements(j.payload->'approved_knowledge') expected where not exists(select 1 from public.wa_knowledge k where k.gym_id=j.gym_id and k.id=(expected->>'id')::uuid and k.approved and k.updated_at=(expected->>'updated_at')::timestamptz and k.valid_from<=now() and (k.valid_until is null or k.valid_until>now()))) then return false;end if;
 if c.human_takeover and j.kind<>'manual' then return false;end if;
 if j.kind='inbound' then return s.agent_enabled;end if;
 if j.kind='reply' then return s.agent_enabled and c.last_inbound_at>now()-interval '30 minutes';end if;
 if j.kind in ('manual','test') then return true;end if;
 if not s.scheduler_enabled or c.sales_refused or c.consent_at is null then return false;end if;
 hour_local=extract(hour from now() at time zone 'Asia/Kolkata');
 if hour_local<s.outbound_start or hour_local>=s.outbound_end then return false;end if;
 member_uuid=zenith_private.wa_member(j.gym_id,c.phone);
 if j.kind='followup' then
  if exists(select 1 from public.enquiries e where e.gym_id=j.gym_id and zenith_private.wa_phone(e.phone)=c.phone and (e.status='closed' or e.lead_status in ('Not Interested','Wrong Number'))) then return false;end if;
  if member_uuid is not null then return false;end if;
  return exists(select 1 from public.enquiries e where e.gym_id=j.gym_id and zenith_private.wa_phone(e.phone)=c.phone and e.status not in ('converted','closed') and e.lead_status not in ('Admission Done','Not Interested','Wrong Number'));
 end if;
 if j.kind='member_review' then
  if exists(select 1 from public.members where gym_id=j.gym_id and id=member_uuid and (is_archived or admission_id ~* '^PT')) then return false;end if;
  if to_regclass('public.member_reviews') is not null then
   if exists(select 1 from public.member_reviews r where r.gym_id=j.gym_id and r.member_id=member_uuid and r.status='Not Interested' and r.membership_id=(select p.id from public.memberships p where p.gym_id=j.gym_id and p.member_id=member_uuid and p.status='confirmed' order by end_date desc limit 1)) then return false;end if;
  end if;
  if to_regclass('public.reserved_device_ids') is not null then
   if exists(select 1 from public.members m join public.reserved_device_ids r on r.gym_id=m.gym_id and (r.device_user_id=m.device_user_id or r.admission_id=m.admission_id) where m.gym_id=j.gym_id and m.id=member_uuid) then return false;end if;
  end if;
  return member_uuid is not null and exists(select 1 from public.memberships p where p.gym_id=j.gym_id and p.member_id=member_uuid and p.status='confirmed' and p.end_date<(now() at time zone 'Asia/Kolkata')::date)
   and not exists(select 1 from public.memberships p where p.gym_id=j.gym_id and p.member_id=member_uuid and p.status='confirmed' and p.end_date>=(now() at time zone 'Asia/Kolkata')::date);
 end if;
 if j.kind='trial_reminder' then return exists(select 1 from public.wa_trials t join public.wa_trial_slots slot on slot.gym_id=t.gym_id and slot.id=t.slot_id where t.gym_id=j.gym_id and t.contact_id=c.id and t.id=(j.payload->>'trial_id')::uuid and t.status='booked' and slot.active and slot.starts_at>now());end if;
 return false;
end $$;
revoke all on function zenith_private.wa_eligible(public.wa_jobs) from public,anon,authenticated;

create function public.wa_ingest(target_gym uuid,phone_number text,provider_message_id text,message_body text,from_me boolean default false,unsupported_media boolean default false,explicit_stop boolean default false,explicit_refusal boolean default false,received_at timestamptz default now())
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.wa_contacts; msg uuid; p text=zenith_private.wa_phone(phone_number);arrival timestamptz=least(coalesce(received_at,now()),now());
begin
 if p !~ '^[1-9][0-9]{9,14}$' or length(message_body)>12000 or length(provider_message_id)>200 or provider_message_id='' then raise exception 'Invalid direct message';end if;
 insert into public.wa_contacts(gym_id,phone) values(target_gym,p) on conflict(gym_id,phone) do nothing;
 select * into c from public.wa_contacts where gym_id=target_gym and phone=p for update;
 if from_me and exists(select 1 from public.wa_jobs where gym_id=target_gym and provider_id=provider_message_id) then return jsonb_build_object('duplicate',true);end if;
 insert into public.wa_messages(gym_id,contact_id,direction,provider_id,body,created_at) values(target_gym,c.id,case when from_me then 'human' else 'inbound' end,provider_message_id,message_body,arrival) on conflict do nothing returning id into msg;
 if msg is null then return jsonb_build_object('duplicate',true);end if;
 if from_me then
  update public.wa_contacts set human_takeover=true,handover_reason='Staff replied from WhatsApp' where id=c.id;
  update public.wa_jobs set status='cancelled',last_error='Human takeover' where gym_id=target_gym and contact_id=c.id and status in ('pending','claimed') and kind<>'manual';
 else
  update public.wa_contacts set last_inbound_at=greatest(coalesce(last_inbound_at,arrival),arrival) where id=c.id;
  if explicit_stop or lower(trim(message_body)) in ('stop','unsubscribe','stop messaging me','stop sending messages','do not message me') then
   update public.wa_contacts set opted_out=true where id=c.id;
   update public.wa_jobs set status='cancelled',last_error='Explicit opt-out' where gym_id=target_gym and contact_id=c.id and status in ('pending','claimed');
   insert into public.wa_events(gym_id,contact_id,action) values(target_gym,c.id,'opt_out');
   return jsonb_build_object('duplicate',false,'stopped',true,'contact_id',c.id);
  end if;
  if explicit_refusal then
   update public.wa_contacts set sales_refused=true where id=c.id;
   update public.enquiries set status='closed',lead_status='Not Interested',follow_up_date=null,next_follow_up_date=null where gym_id=target_gym and zenith_private.wa_phone(phone)=p and status<>'converted';
   update public.wa_jobs set status='cancelled',last_error='Explicit refusal' where gym_id=target_gym and contact_id=c.id and kind in ('followup','member_review','trial_reminder') and status in ('pending','claimed');
  end if;
  update public.wa_jobs set status='cancelled',last_error='New inbound message superseded queued reply' where gym_id=target_gym and contact_id=c.id and kind='reply' and status='pending';
  insert into public.wa_jobs(gym_id,contact_id,kind,body,payload,dedupe_key,expires_at) values(target_gym,c.id,'inbound',message_body,jsonb_build_object('message_id',msg,'unsupported',unsupported_media), 'inbound:'||provider_message_id,arrival+interval '30 minutes') on conflict do nothing;
 end if;
 return jsonb_build_object('duplicate',false,'contact_id',c.id);
end $$;

create function public.wa_claim(target_gym uuid,worker_kind text,allow_scheduled boolean default true,allow_replies boolean default true)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.wa_settings;j public.wa_jobs;c public.wa_contacts;
begin
 insert into public.wa_settings(gym_id) values(target_gym) on conflict do nothing;
 select * into s from public.wa_settings where gym_id=target_gym for update;
 update public.wa_jobs jobrow set status='cancelled',last_error='Contact stopped or sales workflow completed' from public.wa_contacts contactrow
  where jobrow.gym_id=target_gym and contactrow.gym_id=jobrow.gym_id and contactrow.id=jobrow.contact_id and jobrow.status='pending'
   and (contactrow.opted_out or (jobrow.kind in ('followup','member_review','trial_reminder') and contactrow.sales_refused)
    or (jobrow.kind='followup' and zenith_private.wa_member(target_gym,contactrow.phone) is not null)
    or (jobrow.kind='member_review' and exists(select 1 from public.memberships p where p.gym_id=target_gym and p.member_id=zenith_private.wa_member(target_gym,contactrow.phone) and p.status='confirmed' and p.end_date>=(now() at time zone 'Asia/Kolkata')::date)));
 -- A process may have crashed after the provider accepted a message: do not automatically resend it.
 update public.wa_jobs set status='uncertain',last_error='Sender stopped during delivery; review before retry' where gym_id=target_gym and status='sending' and lease_until<now();
 update public.wa_jobs set status=case when attempts>=s.max_attempts then 'failed' else 'pending' end,lease_token=null,lease_until=null where gym_id=target_gym and status='claimed' and lease_until<now();
 update public.wa_jobs set status='cancelled',last_error='Expired before delivery' where gym_id=target_gym and status='pending' and expires_at<=now();
 if s.emergency_stop and worker_kind<>'command' then return null;end if;
 if worker_kind='outbound' and (s.next_send_at>now() or exists(select 1 from public.wa_jobs where gym_id=target_gym and status in ('claimed','sending') and kind not in ('inbound','command'))) then return null;end if;
 for j in select * from public.wa_jobs where gym_id=target_gym and status='pending' and due_at<=now()
  and case worker_kind when 'inbound' then kind='inbound' when 'command' then kind='command' else kind not in ('inbound','command') end
  and (allow_scheduled or kind in ('inbound','command','reply','manual','test')) and (allow_replies or kind<>'reply')
  and (kind<>'inbound' or not exists(select 1 from public.wa_jobs other where other.gym_id=target_gym and other.contact_id=wa_jobs.contact_id and other.kind='inbound' and other.status='claimed' and other.lease_until>now()))
  order by case when kind in ('reply','manual','test') then 0 else 1 end,due_at,created_at for update skip locked limit 100 loop
  if not zenith_private.wa_eligible(j) then continue;end if;
  select * into c from public.wa_contacts where id=j.contact_id;
  if worker_kind='outbound' then
   if c.last_send_at>now()-make_interval(secs=>s.contact_gap_seconds) then continue;end if;
   if (select coalesce(sum(attempts),0) from public.wa_jobs where gym_id=target_gym and kind not in ('inbound','command') and attempted_at>now()-interval '1 hour')>=s.hourly_limit then return null;end if;
   if (select coalesce(sum(attempts),0) from public.wa_jobs where gym_id=target_gym and kind not in ('inbound','command') and (attempted_at at time zone 'Asia/Kolkata')::date=(now() at time zone 'Asia/Kolkata')::date)>=s.daily_limit then return null;end if;
   update public.wa_settings set next_send_at=now()+make_interval(secs=>s.min_gap_seconds) where gym_id=target_gym;
  end if;
  if worker_kind='inbound' then
   select message.body into j.body from public.wa_messages message where message.gym_id=target_gym and message.contact_id=j.contact_id and message.direction='inbound' order by message.created_at desc limit 1;
   update public.wa_jobs set status='done',last_error='Combined into another pending conversation turn' where gym_id=target_gym and contact_id=j.contact_id and kind='inbound' and status='pending' and id<>j.id;
  end if;
  update public.wa_jobs set status='claimed',body=j.body,attempts=attempts+1,attempted_at=now(),lease_token=gen_random_uuid(),lease_until=now()+case when worker_kind='inbound' then interval '5 minutes' else interval '2 minutes' end,provider_id=replace(id::text,'-','') where id=j.id returning * into j;
  return to_jsonb(j)||jsonb_build_object('phone',c.phone);
 end loop;
 return null;
end $$;

create function public.wa_begin_send(target_gym uuid,job_id uuid,lease uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare j public.wa_jobs;
begin
 perform 1 from public.wa_settings where gym_id=target_gym for update;
 select * into j from public.wa_jobs where gym_id=target_gym and id=job_id and status='claimed' and lease_token=lease and lease_until>now() for update;
 if not found then return false;end if;
 if not zenith_private.wa_eligible(j) then update public.wa_jobs set status='cancelled',last_error='No longer eligible' where id=j.id;return false;end if;
 update public.wa_jobs set status='sending',lease_until=now()+interval '2 minutes' where id=j.id;return true;
end $$;
create function public.wa_finish(target_gym uuid,job_id uuid,lease uuid,outcome text,provider_message_id text default null,error_text text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare j public.wa_jobs;s public.wa_settings;
begin
 select * into s from public.wa_settings where gym_id=target_gym;
 select * into j from public.wa_jobs where gym_id=target_gym and id=job_id and lease_token=lease and status in ('claimed','sending') and lease_until>now() for update;
 if not found then return false;end if;
 if outcome not in ('sent','done','failed','uncertain','retry') then raise exception 'Invalid result';end if;
 update public.wa_jobs set status=case when outcome='retry' then case when attempts>=s.max_attempts then 'failed' else 'pending' end else outcome end,
  due_at=case when outcome='retry' then now()+make_interval(secs=>least(3600,60*power(2,attempts)::integer)) else due_at end,
  sent_at=case when outcome='sent' then now() else sent_at end,provider_id=coalesce(provider_message_id,provider_id),last_error=left(error_text,500),lease_until=null where id=j.id;
 if outcome='sent' then
  update public.wa_contacts set last_send_at=now() where id=j.contact_id;
  update public.wa_settings set last_send_at=now(),next_send_at=greatest(next_send_at,now()+make_interval(secs=>min_gap_seconds)) where gym_id=target_gym;
  insert into public.wa_messages(gym_id,contact_id,direction,provider_id,body,delivery_status) values(target_gym,j.contact_id,'outbound',coalesce(provider_message_id,j.provider_id),j.body,'sent') on conflict do nothing;
 end if;
 return true;
end $$;

create function public.wa_enqueue(target_gym uuid,contact_uuid uuid,message_kind text,message_body text,due timestamptz,expiry timestamptz,unique_key text,metadata jsonb default '{}')
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
 if message_kind not in ('reply','followup','trial_reminder','member_review','manual','test','command') or length(message_body)>2000 or expiry<=due or expiry>now()+interval '90 days' then raise exception 'Invalid scheduled message';end if;
 insert into public.wa_jobs(gym_id,contact_id,kind,body,due_at,expires_at,dedupe_key,payload) values(target_gym,contact_uuid,message_kind,message_body,due,expiry,unique_key,metadata)
 on conflict(gym_id,dedupe_key) do update set dedupe_key=excluded.dedupe_key returning id into result;return result;
end $$;

create function public.wa_book_trial(target_gym uuid,contact_uuid uuid,slot_uuid uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare slot public.wa_trial_slots;result_id uuid;
begin
 if not exists(select 1 from public.wa_contacts where gym_id=target_gym and id=contact_uuid) then raise exception 'Contact not found';end if;
 select * into slot from public.wa_trial_slots where gym_id=target_gym and id=slot_uuid and active and starts_at>now() for update;
 if not found or (select count(*) from public.wa_trials where gym_id=target_gym and slot_id=slot_uuid and status='booked' and contact_id<>contact_uuid)>=slot.capacity then raise exception 'Trial slot is not available';end if;
 insert into public.wa_trials(gym_id,contact_id,slot_id) values(target_gym,contact_uuid,slot_uuid) on conflict(gym_id,slot_id,contact_id) do update set status='booked' returning id into result_id;
 return result_id;
end $$;
create function public.wa_tool(target_gym uuid,job_id uuid,lease uuid,tool_name text,args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j public.wa_jobs;c public.wa_contacts;m uuid;lead public.enquiries;slot public.wa_trial_slots;result_id uuid;due timestamptz;
begin
 select * into j from public.wa_jobs where gym_id=target_gym and id=job_id and kind='inbound' and status='claimed' and lease_token=lease and lease_until>now();
 if not found then raise exception 'Active inbound conversation required';end if;
 select * into c from public.wa_contacts where gym_id=target_gym and id=j.contact_id for update;
 if c.opted_out or c.human_takeover then raise exception 'Conversation is stopped';end if;
 m=zenith_private.wa_member(target_gym,c.phone);
 if tool_name not in ('opt_out','not_interested','handover') and not exists(select 1 from public.wa_settings where gym_id=target_gym and agent_enabled and not emergency_stop) then raise exception 'Agent is paused';end if;
 if tool_name='lookup_contact' then
  return jsonb_build_object('kind',case when m is null then case when exists(select 1 from public.enquiries where gym_id=target_gym and zenith_private.wa_phone(phone)=c.phone) then 'prospect' else 'unknown' end
   when exists(select 1 from public.memberships where gym_id=target_gym and member_id=m and status='confirmed' and end_date>=(now() at time zone 'Asia/Kolkata')::date) then 'existing_member' else 'former_member' end,'private_details_available',false);
 elsif tool_name='approved_info' then
  update public.wa_jobs set payload=payload||jsonb_build_object('approved_knowledge',coalesce((select jsonb_agg(jsonb_build_object('id',id,'updated_at',updated_at,'valid_until',valid_until)) from public.wa_knowledge where gym_id=target_gym and approved and valid_from<=now() and (valid_until is null or valid_until>now())),'[]'::jsonb)) where id=j.id;
  return jsonb_build_object('information',coalesce((select jsonb_agg(jsonb_build_object('topic',topic,'information',body)) from public.wa_knowledge where gym_id=target_gym and approved and valid_from<=now() and (valid_until is null or valid_until>now())),'[]'::jsonb));
 elsif tool_name='create_enquiry' then
  if m is not null then return jsonb_build_object('saved',false,'reason','Existing member; no prospect created');end if;
  if coalesce((args->>'genuine_interest')::boolean,false) is not true or length(trim(coalesce(args->>'name','')))=0 or args->>'service' not in ('Gym','Zumba','Personal Training','Happy Hours','Other') then raise exception 'Name, service and genuine interest required';end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(target_gym::text||c.phone,24));
  select * into lead from public.enquiries where gym_id=target_gym and zenith_private.wa_phone(phone)=c.phone order by created_at desc limit 1;
  if found then return jsonb_build_object('saved',true,'existing',true);end if;
  insert into public.enquiries(gym_id,full_name,phone,interested_plan,source,status,lead_status,notes) values(target_gym,left(args->>'name',150),c.phone,args->>'service','WhatsApp','new','Pending',left(args->>'requirements',2000)) returning id into result_id;
  update public.wa_contacts set name=left(args->>'name',150) where id=c.id;
 elsif tool_name='schedule_callback' then
  due=(args->>'due_at')::timestamptz;
  if due is null or due<=now() or due>now()+interval '90 days' then raise exception 'A future callback date/time within 90 days is required';end if;
  insert into public.wa_callbacks(gym_id,contact_id,due_at,note) values(target_gym,c.id,due,left(coalesce(args->>'note',''),2000)) on conflict(gym_id,contact_id,due_at) do update set note=excluded.note returning id into result_id;
  if m is null then update public.enquiries set lead_status='Call Later',status='contacted',next_follow_up_date=(due at time zone 'Asia/Kolkata')::date where gym_id=target_gym and zenith_private.wa_phone(phone)=c.phone and status not in ('closed','converted');end if;
 elsif tool_name='record_consent' then
  if length(coalesce(args->>'evidence',''))<4 or position(lower(args->>'evidence') in lower(j.body))=0 then raise exception 'Explicit inbound consent evidence required';end if;
  update public.wa_contacts set consent_at=now(),consent_source=left(args->>'evidence',500) where id=c.id;
 elsif tool_name='trial_slots' then
  return jsonb_build_object('slots',coalesce((select jsonb_agg(to_jsonb(s)) from (select id,service,starts_at,ends_at,capacity-(select count(*) from public.wa_trials t where t.gym_id=target_gym and t.slot_id=wa_trial_slots.id and t.status='booked') available from public.wa_trial_slots where gym_id=target_gym and active and starts_at>now() and starts_at<now()+interval '14 days') s where available>0),'[]'::jsonb));
 elsif tool_name='book_trial' then
  result_id=public.wa_book_trial(target_gym,c.id,(args->>'slot_id')::uuid);
 elsif tool_name in ('opt_out','not_interested','handover') then
  if tool_name='opt_out' then update public.wa_contacts set opted_out=true where id=c.id;
  elsif tool_name='not_interested' then update public.wa_contacts set sales_refused=true where id=c.id;
   update public.enquiries set status='closed',lead_status='Not Interested',next_follow_up_date=null,follow_up_date=null where gym_id=target_gym and zenith_private.wa_phone(phone)=c.phone and status<>'converted';
  else update public.wa_contacts set human_takeover=true,handover_reason=left(coalesce(args->>'reason','Receptionist assistance requested'),500) where id=c.id;end if;
  update public.wa_jobs set status='cancelled',last_error=tool_name where gym_id=target_gym and contact_id=c.id and id<>j.id and status in ('pending','claimed') and (tool_name<>'not_interested' or kind in ('followup','member_review','trial_reminder'));
 else raise exception 'Unsupported agent tool';end if;
 insert into public.wa_events(gym_id,contact_id,action,details) values(target_gym,c.id,tool_name,jsonb_build_object('job_id',j.id,'result_id',result_id,'due_at',due));
 return jsonb_build_object('saved',true,'id',result_id,'due_at',due);
end $$;

create function public.wa_reserve_ai(target_gym uuid,reserve_tokens integer) returns boolean language plpgsql security definer set search_path='' as $$
declare s public.wa_settings;today date=(now() at time zone 'Asia/Kolkata')::date;
begin
 select * into s from public.wa_settings where gym_id=target_gym for update;
 if s.ai_budget_day is distinct from today then update public.wa_settings set ai_tokens_used=0,ai_budget_day=today where gym_id=target_gym;s.ai_tokens_used=0;end if;
 if s.emergency_stop or not s.agent_enabled then return false;end if;
 if reserve_tokens<1 or s.ai_tokens_used+reserve_tokens>s.ai_daily_token_limit then return false;end if;
 update public.wa_settings set ai_tokens_used=ai_tokens_used+reserve_tokens where gym_id=target_gym;return true;
end $$;
create function public.wa_overview(target_gym uuid) returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('pending',(select count(*) from public.wa_jobs where gym_id=target_gym and kind<>'command' and status in ('pending','claimed','sending')),
 'failed',(select count(*) from public.wa_jobs where gym_id=target_gym and status in ('failed','uncertain')),
 'handover',(select count(*) from public.wa_contacts where gym_id=target_gym and human_takeover),
 'sent_today',(select count(*) from public.wa_jobs where gym_id=target_gym and status='sent' and (sent_at at time zone 'Asia/Kolkata')::date=(now() at time zone 'Asia/Kolkata')::date));
$$;
create function public.wa_receipt(target_gym uuid,message_id text,delivery text) returns boolean language plpgsql security definer set search_path='' as $$
declare j public.wa_jobs;
begin
 if delivery not in ('delivered','read','played') then return false;end if;
 select * into j from public.wa_jobs where gym_id=target_gym and provider_id=message_id and status in ('sending','uncertain','sent') and kind not in ('inbound','command') for update;
 if not found then return false;end if;
 if j.status<>'sent' then
  update public.wa_jobs set status='sent',sent_at=now(),lease_until=null,last_error=null where id=j.id;
  update public.wa_contacts set last_send_at=now() where id=j.contact_id;
  update public.wa_settings set last_send_at=now(),next_send_at=greatest(next_send_at,now()+make_interval(secs=>min_gap_seconds)) where gym_id=target_gym;
 end if;
 insert into public.wa_messages(gym_id,contact_id,direction,provider_id,body,delivery_status) values(target_gym,j.contact_id,'outbound',message_id,j.body,delivery)
 on conflict(gym_id,provider_id,direction) do update set delivery_status=excluded.delivery_status
 where case wa_messages.delivery_status when 'read' then 3 when 'played' then 4 when 'delivered' then 2 else 1 end < case delivery when 'read' then 3 when 'played' then 4 else 2 end;
 return true;
end $$;
-- Integration-only RPCs: no anonymous or ordinary browser execution.
do $$ declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('wa_ingest','wa_claim','wa_begin_send','wa_finish','wa_enqueue','wa_tool','wa_reserve_ai','wa_overview','wa_receipt','wa_book_trial') loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
commit;
