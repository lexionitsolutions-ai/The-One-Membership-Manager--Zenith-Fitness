-- Run as postgres after migration pending_case_removals. All fixtures roll back.
begin;
do $$
declare gym uuid=gen_random_uuid(); other_gym uuid=gen_random_uuid(); admin_user uuid=gen_random_uuid(); reception_user uuid=gen_random_uuid(); trainer_user uuid=gen_random_uuid();
 admin_staff uuid=gen_random_uuid(); reception_staff uuid=gen_random_uuid(); member uuid=gen_random_uuid(); plan uuid=gen_random_uuid(); trainer uuid=gen_random_uuid(); period uuid=gen_random_uuid(); unknown_period uuid=gen_random_uuid(); pt uuid=gen_random_uuid();
begin
 insert into auth.users(id) values(admin_user),(reception_user),(trainer_user);
 insert into public.gyms(id,name) values(gym,'Temporary pending-case QA'),(other_gym,'Other QA gym');
 insert into public.staff(id,gym_id,user_id,full_name,role) values(admin_staff,gym,admin_user,'QA Admin','admin'),(reception_staff,gym,reception_user,'QA Reception','receptionist'),(gen_random_uuid(),gym,trainer_user,'QA Trainer','trainer');
 insert into public.members(id,gym_id,admission_id,full_name,phone) values(member,gym,'QA-1','Temporary QA member','9000000000');
 insert into public.membership_plans(id,gym_id,code,name,duration_days) values(plan,gym,'qa','QA package',30);
 insert into public.memberships(id,gym_id,member_id,plan_id,kind,start_date,end_date,total_amount,discount_amount,opening_paid_amount,accounting_verified)
 values(period,gym,member,plan,'admission',current_date,current_date+30,4700,0,1000,true),
 (unknown_period,gym,member,plan,'renewal',current_date,current_date+60,null,null,null,false);
 insert into public.payments(gym_id,membership_id,amount,kind,payment_mode,paid_at,recorded_by) values(gym,period,500,'payment','Cash',now(),admin_staff),(gym,period,200,'refund','Cash',now(),admin_staff);
 insert into public.pt_trainers(id,gym_id,name) values(trainer,gym,'QA Trainer');
 insert into public.pt_contracts(id,gym_id,member_id,trainer_id,package,start_date,end_date,total_amount,created_by) values(pt,gym,member,trainer,'1',current_date,current_date+30,6000,admin_staff);
 insert into public.pt_payments(gym_id,contract_id,amount,payment_mode,recorded_by) values(gym,pt,1000,'Cash',admin_staff);
 perform set_config('qa.gym',gym::text,true);perform set_config('qa.other_gym',other_gym::text,true);perform set_config('qa.period',period::text,true);perform set_config('qa.unknown',unknown_period::text,true);perform set_config('qa.pt',pt::text,true);
 perform set_config('qa.reception',reception_user::text,true);perform set_config('qa.trainer',trainer_user::text,true);perform set_config('request.jwt.claim.sub',admin_user::text,true);
end $$;
set local role authenticated;
do $$
declare gym uuid=current_setting('qa.gym')::uuid; period uuid=current_setting('qa.period')::uuid; result jsonb; blocked boolean=false;
begin
 begin
  perform public.remove_pending_case(gym,'membership',period,3700,'stale');
 exception when raise_exception then blocked=true;end;
 if not blocked then raise exception 'FAIL: stale amount accepted';end if;
 result=public.remove_pending_case(gym,'membership',period,3400,'Duplicate case');
 if (public.remove_pending_case(gym,'membership',period,3400,'Retry')->>'id') is distinct from result->>'id' then raise exception 'FAIL: retry not idempotent';end if;
 if (select count(*) from public.pending_case_removals)<>1 then raise exception 'FAIL: duplicate removal';end if;
 if not exists(select 1 from public.pending_case_removals where outstanding=3400 and charge=4700 and paid_amount=1300 and removed_by_name='QA Admin' and reason='Duplicate case') then raise exception 'FAIL: snapshot';end if;
 if has_table_privilege('authenticated','public.pending_case_removals','insert') then raise exception 'FAIL: direct writes permitted';end if;
 blocked=false;
 begin
  perform public.remove_pending_case(current_setting('qa.other_gym')::uuid,'membership',period,3400,'wrong gym');
 exception when insufficient_privilege then blocked=true;end;
 if not blocked then raise exception 'FAIL: foreign gym removal';end if;
 perform public.remove_pending_case(gym,'membership',current_setting('qa.unknown')::uuid,null,'Unreconciled old case');
 if (select count(*) from public.pending_case_removals where outstanding is null)<>1 then raise exception 'FAIL: unknown amount treated as zero';end if;
end $$;
select set_config('request.jwt.claim.sub',current_setting('qa.reception'),true);
do $$ begin
 perform public.remove_pending_case(current_setting('qa.gym')::uuid,'pt',current_setting('qa.pt')::uuid,5000,'PT case');
 if not exists(select 1 from public.pending_case_removals where pt_contract_id=current_setting('qa.pt')::uuid and outstanding=5000 and removed_by_name='QA Reception') then raise exception 'FAIL: reception PT removal';end if;
end $$;
select set_config('request.jwt.claim.sub',current_setting('qa.trainer'),true);
do $$ declare blocked boolean=false; begin
 if (select count(*) from public.pending_case_removals)<>0 then raise exception 'FAIL: trainer read access';end if;
 begin
  perform public.remove_pending_case(current_setting('qa.gym')::uuid,'membership',current_setting('qa.period')::uuid,3400,'trainer');
 exception when insufficient_privilege then blocked=true;end;
 if not blocked then raise exception 'FAIL: trainer write access';end if;
 if has_function_privilege('anon','public.remove_pending_case(uuid,text,uuid,numeric,text)','execute') then raise exception 'FAIL: anonymous execution';end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.audit_logs where gym_id=current_setting('qa.gym')::uuid and action='pending_case.removed')<>3 then raise exception 'FAIL: audit trail or duplicated retry';end if;
 if (select sum(amount*case when kind='refund' then -1 else 1 end) from public.payments where gym_id=current_setting('qa.gym')::uuid)<>300 then raise exception 'FAIL: receipts changed';end if;
 if not exists(select 1 from public.memberships where id=current_setting('qa.period')::uuid and status='confirmed' and total_amount=4700) then raise exception 'FAIL: membership changed';end if;
end $$;
rollback;
select 'PASS: pending snapshots, unknown amounts, PT, retries, stale balances, RLS, roles, audit and unchanged ledger; rolled back' as result;
