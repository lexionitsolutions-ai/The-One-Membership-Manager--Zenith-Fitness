-- Pending-case removal is an operational archive, not a payment or membership cancellation.
begin;
create table public.pending_case_removals (
  id uuid primary key default gen_random_uuid(),
  gym_id uuid not null references public.gyms(id),
  membership_id uuid, pt_contract_id uuid, member_id uuid not null,
  charge numeric(12,2), paid_amount numeric(12,2), outstanding numeric(12,2),
  end_date date not null, reason text not null default '' check(length(reason)<=1000),
  removed_at timestamptz not null default now(), removed_by uuid not null, removed_by_name text not null,
  check(num_nonnulls(membership_id,pt_contract_id)=1),
  check(outstanding is null or outstanding>0),
  foreign key(gym_id,membership_id) references public.memberships(gym_id,id),
  foreign key(gym_id,pt_contract_id) references public.pt_contracts(gym_id,id),
  foreign key(gym_id,member_id) references public.members(gym_id,id),
  foreign key(gym_id,removed_by) references public.staff(gym_id,id),
  unique(gym_id,membership_id), unique(gym_id,pt_contract_id)
);
alter table public.pending_case_removals enable row level security;
revoke all on public.pending_case_removals from public,anon,authenticated;
grant select on public.pending_case_removals to authenticated;
grant all on public.pending_case_removals to service_role;
create policy pending_case_staff_read on public.pending_case_removals for select to authenticated
  using(zenith_private.staff_role(gym_id) in ('admin','receptionist'));

-- Only this checked private function can write the archive; clients cannot choose snapshots or actors.
create function zenith_private.remove_pending_case(target_gym uuid,case_type text,case_id uuid,expected_amount numeric,removal_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.staff; period public.memberships; contract public.pt_contracts;
  member_uuid uuid; charge_amount numeric; received numeric; remaining numeric; ends date; removed_uuid uuid;
begin
  if auth.uid() is null or coalesce(zenith_private.staff_role(target_gym),'') not in ('admin','receptionist') then
    raise exception 'Active staff access required' using errcode='42501';
  end if;
  select * into actor from public.staff where gym_id=target_gym and user_id=auth.uid() and is_active order by id limit 1;
  if length(coalesce(removal_reason,''))>1000 then raise exception 'Keep the removal reason within 1000 characters';end if;
  if case_type='membership' then
    select * into period from public.memberships where gym_id=target_gym and id=case_id for update;
    if not found then raise exception 'Pending case not found';end if;
    select id into removed_uuid from public.pending_case_removals where gym_id=target_gym and membership_id=case_id;
    if removed_uuid is not null then return jsonb_build_object('success',true,'id',removed_uuid);end if;
    if period.status<>'confirmed' then raise exception 'Choose a confirmed pending case';end if;
    member_uuid=period.member_id;ends=period.end_date;
    charge_amount=coalesce(period.final_amount,period.historical_charge);
    if period.accounting_verified is false or charge_amount is null then charge_amount=null;received=null;remaining=null;
    else
      select coalesce(period.opening_paid_amount,0)+coalesce(sum(p.amount*case when p.kind='refund' then -1 else 1 end),0)
        into received from public.payments p where p.gym_id=target_gym and p.membership_id=case_id and p.paid_at<=now();
      remaining=greatest(0,charge_amount-received);
    end if;
  elsif case_type='pt' then
    select * into contract from public.pt_contracts where gym_id=target_gym and id=case_id for update;
    if not found then raise exception 'Pending PT case not found';end if;
    select id into removed_uuid from public.pending_case_removals where gym_id=target_gym and pt_contract_id=case_id;
    if removed_uuid is not null then return jsonb_build_object('success',true,'id',removed_uuid);end if;
    member_uuid=contract.member_id;ends=contract.end_date;charge_amount=contract.total_amount;
    select coalesce(sum(p.amount),0) into received from public.pt_payments p where p.gym_id=target_gym and p.contract_id=case_id and p.paid_at<=now();
    remaining=greatest(0,charge_amount-received);
  else raise exception 'Choose a membership or PT case';
  end if;
  if remaining=0 then raise exception 'This case has no pending amount. Refresh the page.';end if;
  if expected_amount is distinct from remaining then raise exception 'The pending amount changed. Refresh and review the case before removing it.';end if;
  insert into public.pending_case_removals(gym_id,membership_id,pt_contract_id,member_id,charge,paid_amount,outstanding,end_date,reason,removed_by,removed_by_name)
    values(target_gym,case when case_type='membership' then case_id end,case when case_type='pt' then case_id end,
      member_uuid,charge_amount,received,remaining,ends,coalesce(removal_reason,''),actor.id,actor.full_name) returning id into removed_uuid;
  insert into public.audit_logs(gym_id,actor_user_id,action,entity_type,entity_id,details)
    values(target_gym,auth.uid(),'pending_case.removed','pending_case',removed_uuid,
      jsonb_build_object('case_type',case_type,'case_id',case_id,'outstanding',remaining,'reason',coalesce(removal_reason,'')));
  return jsonb_build_object('success',true,'id',removed_uuid);
end;
$$;
revoke all on function zenith_private.remove_pending_case(uuid,text,uuid,numeric,text) from public,anon;
grant execute on function zenith_private.remove_pending_case(uuid,text,uuid,numeric,text) to authenticated;
create function public.remove_pending_case(target_gym uuid,case_type text,case_id uuid,expected_amount numeric,removal_reason text default '')
returns jsonb language sql security invoker set search_path='' as $$
  select zenith_private.remove_pending_case(target_gym,case_type,case_id,expected_amount,removal_reason);
$$;
revoke all on function public.remove_pending_case(uuid,text,uuid,numeric,text) from public,anon;
grant execute on function public.remove_pending_case(uuid,text,uuid,numeric,text) to authenticated;
commit;
