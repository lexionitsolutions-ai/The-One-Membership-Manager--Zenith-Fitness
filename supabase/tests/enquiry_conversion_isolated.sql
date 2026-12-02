-- Run only in an empty disposable PostgreSQL database, before the conversion migration.
create role anon;
create role authenticated;
create schema zenith_private;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select '10000000-0000-0000-0000-000000000001'::uuid $$;
create table public.members(id uuid primary key,gym_id uuid,phone text,is_archived boolean default false);
create table public.memberships(id uuid primary key,gym_id uuid,member_id uuid,kind text,status text);
create table public.enquiries(id uuid primary key,gym_id uuid,phone text,status text default 'new',lead_status text default 'Pending',follow_up_date date,next_follow_up_date date);
create table public.enquiry_followups(gym_id uuid,enquiry_id uuid,actor_user_id uuid,from_status text,to_status text,remark text);
-- Existing admission to verify reconciliation in the migration.
insert into members values('20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','9876543210',false);
insert into memberships values('40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','admission','confirmed');
insert into enquiries(id,gym_id,phone,follow_up_date,next_follow_up_date) values('50000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','+91 98765 43210',current_date,current_date);
