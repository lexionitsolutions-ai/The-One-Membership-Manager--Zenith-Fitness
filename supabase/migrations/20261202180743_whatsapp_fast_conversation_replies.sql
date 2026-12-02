-- Reply immediately in an active conversation; keep scheduled campaign pacing.
begin;
create or replace function public.wa_claim(target_gym uuid,worker_kind text,allow_scheduled boolean default true,allow_replies boolean default true)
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
 if worker_kind='outbound' and (exists(select 1 from public.wa_jobs where gym_id=target_gym and status in ('claimed','sending') and kind not in ('inbound','command'))) then return null;end if;
 for j in select * from public.wa_jobs where gym_id=target_gym and status='pending' and due_at<=now()
  and case worker_kind when 'inbound' then kind='inbound' when 'command' then kind='command' else kind not in ('inbound','command') end
  and (allow_scheduled or kind in ('inbound','command','reply','manual','test')) and (allow_replies or kind<>'reply')
  and (kind<>'inbound' or not exists(select 1 from public.wa_jobs other where other.gym_id=target_gym and other.contact_id=wa_jobs.contact_id and other.kind='inbound' and other.status='claimed' and other.lease_until>now()))
  order by case when kind in ('reply','manual','test') then 0 else 1 end,due_at,created_at for update skip locked limit 100 loop
  if not zenith_private.wa_eligible(j) then continue;end if;
  select * into c from public.wa_contacts where id=j.contact_id;
  if worker_kind='outbound' then
   -- Conversational replies bypass campaign gaps; the single-sender lease and all eligibility/cap checks remain.
   if j.kind<>'reply' and (s.next_send_at>now() or c.last_send_at>now()-make_interval(secs=>s.contact_gap_seconds)) then continue;end if;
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


commit;
