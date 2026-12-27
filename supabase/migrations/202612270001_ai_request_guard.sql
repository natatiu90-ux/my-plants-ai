-- Optional shared guard for an isolated test database. Never apply automatically.
-- Service-role RPC only. No access for client roles.
create table if not exists public.plant_ai_request_guard (
  request_key text primary key,
  owner_id uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  state text not null check (state in ('pending','complete','failed')),
  result jsonb
);
create index if not exists plant_ai_request_guard_owner on public.plant_ai_request_guard(owner_id, created_at);
create table if not exists public.plant_ai_request_attempts (
  owner_id uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists plant_ai_request_attempts_owner on public.plant_ai_request_attempts(owner_id, created_at);
alter table public.plant_ai_request_guard enable row level security;
alter table public.plant_ai_request_attempts enable row level security;
revoke all on public.plant_ai_request_guard, public.plant_ai_request_attempts from anon, authenticated;
create or replace function public.plant_ai_begin(p_owner uuid, p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare previous public.plant_ai_request_guard%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner::text,0));
  delete from public.plant_ai_request_guard where expires_at <= now();
  delete from public.plant_ai_request_attempts where created_at <= now() - interval '1 hour';
  select * into previous from public.plant_ai_request_guard where request_key = p_key and owner_id = p_owner;
  if found and previous.state = 'complete' then
    return jsonb_build_object('kind','cached','result',previous.result);
  elsif found and previous.state = 'pending' then
    return jsonb_build_object('kind','pending');
  end if;
  if (select count(*) from public.plant_ai_request_attempts where owner_id = p_owner) >= 20
    or exists (select 1 from public.plant_ai_request_guard where owner_id = p_owner and state = 'pending') then
    return jsonb_build_object('kind','limited');
  end if;
  insert into public.plant_ai_request_attempts(owner_id) values(p_owner);
  insert into public.plant_ai_request_guard(request_key,owner_id,expires_at,state)
    values(p_key,p_owner,now() + interval '5 minutes','pending')
    on conflict(request_key) do update set created_at=now(), expires_at=now()+interval '5 minutes', state='pending', result=null
    where plant_ai_request_guard.owner_id = p_owner and plant_ai_request_guard.state='failed';
  if not found then return jsonb_build_object('kind','limited'); end if;
  return jsonb_build_object('kind','new');
end;
$$;
create or replace function public.plant_ai_finish(p_owner uuid, p_key text, p_result jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.plant_ai_request_guard set
    state=case when p_result is null then 'failed' else 'complete' end,
    result=p_result, expires_at=now()+interval '5 minutes'
  where request_key=p_key and owner_id=p_owner and state='pending';
$$;
revoke execute on function public.plant_ai_begin(uuid,text), public.plant_ai_finish(uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.plant_ai_begin(uuid,text), public.plant_ai_finish(uuid,text,jsonb) to service_role;
