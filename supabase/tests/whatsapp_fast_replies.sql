-- Isolated rollback-only checks; never calls WhatsApp or modifies existing gyms.
begin;
do $$
declare gym uuid=gen_random_uuid();contact uuid=gen_random_uuid();reply uuid;j jsonb;another jsonb;
begin
 insert into public.gyms(id,name) values(gym,'Disposable quick reply QA');
 insert into public.wa_settings(gym_id,agent_enabled,emergency_stop,test_numbers,next_send_at)
 values(gym,true,false,array['919876540009'],now()+interval '1 hour');
 insert into public.wa_contacts(id,gym_id,phone,last_inbound_at,last_send_at)
 values(contact,gym,'919876540009',now(),now());
 perform public.wa_enqueue(gym,contact,'test','Paced outbound',now(),now()+interval '2 hours','paced');
 if public.wa_claim(gym,'outbound') is not null then raise exception 'FAIL paced outbound ignored gaps';end if;
 reply=public.wa_enqueue(gym,contact,'reply','Immediate reply',now(),now()+interval '30 minutes','reply-a');
 if public.wa_claim(gym,'outbound',true,false) is not null then raise exception 'FAIL replies disabled flag bypassed';end if;
 j=public.wa_claim(gym,'outbound');
 if j is null or (j->>'id')::uuid<>reply then raise exception 'FAIL reply delayed by global/contact gaps';end if;
 perform public.wa_enqueue(gym,contact,'reply','Next reply',now(),now()+interval '30 minutes','reply-b');
 if public.wa_claim(gym,'outbound') is not null then raise exception 'FAIL parallel sender';end if;
 if not public.wa_begin_send(gym,(j->>'id')::uuid,(j->>'lease_token')::uuid) then raise exception 'FAIL final send gate';end if;
 perform public.wa_finish(gym,(j->>'id')::uuid,(j->>'lease_token')::uuid,'sent','qa-a');
 another=public.wa_claim(gym,'outbound');
 if another is null or another->>'kind'<>'reply' then raise exception 'FAIL consecutive reply delayed';end if;
 update public.wa_contacts set human_takeover=true where id=contact;
 if public.wa_begin_send(gym,(another->>'id')::uuid,(another->>'lease_token')::uuid) then raise exception 'FAIL takeover bypassed';end if;
 update public.wa_contacts set human_takeover=false where id=contact;
 perform public.wa_enqueue(gym,contact,'reply','Blocked by stop',now(),now()+interval '30 minutes','reply-c');
 update public.wa_settings set emergency_stop=true where gym_id=gym;
 if public.wa_claim(gym,'outbound') is not null then raise exception 'FAIL stop bypassed';end if;
 raise notice 'PASS fast replies, consecutive replies, campaign gaps, sender lock, reply flag, handover and stop';
end $$;
rollback;
