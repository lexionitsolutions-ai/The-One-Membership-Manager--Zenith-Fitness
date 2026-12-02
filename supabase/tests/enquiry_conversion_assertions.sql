-- Run after enquiry_conversion_isolated.sql and the conversion migration, in a disposable DB.
do $$
declare gym uuid='30000000-0000-0000-0000-000000000001'; member uuid='20000000-0000-0000-0000-000000000001'; period uuid='40000000-0000-0000-0000-000000000002';
begin
 if not exists(select 1 from enquiries where status='converted' and lead_status='Admission Done' and follow_up_date is null and next_follow_up_date is null) then raise exception 'Backfill failed';end if;
 if zenith_private.enquiry_phone('+91 98765 43210')<>'9876543210' or zenith_private.enquiry_phone('09876543210')<>'9876543210' then raise exception 'Normalization failed';end if;
 insert into enquiries(id,gym_id,phone,follow_up_date,next_follow_up_date) values(gen_random_uuid(),gym,'09876543210',current_date,current_date);
 insert into enquiries(id,gym_id,phone) values(gen_random_uuid(),'30000000-0000-0000-0000-000000000002','9876543210'),(gen_random_uuid(),gym,'9876543211'),(gen_random_uuid(),gym,null);
 insert into memberships values(period,gym,member,'admission','cancelled');
 if (select count(*) from enquiries where status='converted')<>1 then raise exception 'Cancelled admission converted lead';end if;
 update memberships set kind='renewal',status='confirmed' where id=period;
 if (select count(*) from enquiries where status='converted')<>1 then raise exception 'Renewal converted lead';end if;
 update memberships set kind='admission' where id=period;
 if (select count(*) from enquiries where status='converted')<>2 then raise exception 'Conversion or tenant isolation failed';end if;
 if exists(select 1 from enquiries where status='converted' and (lead_status<>'Admission Done' or follow_up_date is not null or next_follow_up_date is not null)) then raise exception 'Follow-up dates not cleared';end if;
 if (select count(*) from enquiry_followups)<>1 then raise exception 'Conversion history missing';end if;
 update memberships set status='confirmed' where id=period;
 if (select count(*) from enquiry_followups)<>1 then raise exception 'Retry duplicated history';end if;
 insert into enquiries(id,gym_id,phone) values(gen_random_uuid(),gym,'9876543210');
 begin
  insert into memberships values(gen_random_uuid(),gym,member,'admission','confirmed');
  raise exception 'Rollback fixture' using errcode='ZX001';
 exception when sqlstate 'ZX001' then null;
 end;
 if (select count(*) from enquiries where status='converted')<>2 then raise exception 'Admission rollback did not roll back conversion';end if;
end $$;
select 'PASS: backfill, phone formats, tenant isolation, cancelled/renewal exclusions, conversion, history, retries, rollback' as result;
