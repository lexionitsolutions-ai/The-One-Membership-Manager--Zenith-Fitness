-- Convert enquiries atomically with confirmed admissions from every save path.
begin;
create or replace function zenith_private.enquiry_phone(value text)
returns text language sql immutable strict set search_path='' as $$
  select case when length(digits)=12 and left(digits,2)='91' then substr(digits,3)
              when length(digits)=11 and left(digits,1)='0' then substr(digits,2)
              else digits end
  from (select regexp_replace(value,'[^0-9]','','g') as digits) p;
$$;
revoke all on function zenith_private.enquiry_phone(text) from public,anon,authenticated;
create index if not exists enquiries_conversion_phone on public.enquiries
  (gym_id,zenith_private.enquiry_phone(phone));

-- This private trigger needs to update enquiries because staff only write through RPCs.
create or replace function zenith_private.convert_admission_enquiries()
returns trigger language plpgsql security definer set search_path='' as $$
declare contact text; lead record;
begin
  if new.kind<>'admission' or new.status<>'confirmed' then return new; end if;
  select zenith_private.enquiry_phone(m.phone) into contact from public.members m
    where m.gym_id=new.gym_id and m.id=new.member_id and not m.is_archived;
  if contact is null or length(contact)<10 then return new; end if;
  for lead in select e.id,e.lead_status from public.enquiries e
    where e.gym_id=new.gym_id and zenith_private.enquiry_phone(e.phone)=contact
      and e.status<>'converted' for update
  loop
    update public.enquiries set status='converted',lead_status='Admission Done',
      follow_up_date=null,next_follow_up_date=null where gym_id=new.gym_id and id=lead.id;
    if auth.uid() is not null then
      insert into public.enquiry_followups(gym_id,enquiry_id,actor_user_id,from_status,to_status,remark)
        values(new.gym_id,lead.id,auth.uid(),lead.lead_status,'Admission Done','Automatically converted when admission was confirmed.');
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function zenith_private.convert_admission_enquiries() from public,anon,authenticated;
create trigger convert_admission_enquiries after insert or update of status,kind,member_id
  on public.memberships for each row execute function zenith_private.convert_admission_enquiries();

-- Reconcile existing admissions without deleting the original enquiry or history.
update public.enquiries e set status='converted',lead_status='Admission Done',
  follow_up_date=null,next_follow_up_date=null
where e.status<>'converted' and length(zenith_private.enquiry_phone(e.phone))>=10
  and exists(select 1 from public.members m join public.memberships p
    on p.gym_id=m.gym_id and p.member_id=m.id and p.kind='admission' and p.status='confirmed'
    where m.gym_id=e.gym_id and not m.is_archived
      and zenith_private.enquiry_phone(m.phone)=zenith_private.enquiry_phone(e.phone));
commit;
