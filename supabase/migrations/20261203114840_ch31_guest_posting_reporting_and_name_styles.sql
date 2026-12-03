-- 31ch guest posting, report workflow and saved public-name preference.
alter table public.profiles add column if not exists ch31_name_style text not null default 'anonymous';
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.profiles'::regclass and conname='profiles_ch31_name_style_check') then
    alter table public.profiles add constraint profiles_ch31_name_style_check check (ch31_name_style in ('anonymous','nickname','op_star'));
  end if;
end $$;
grant select (ch31_name_style) on public.profiles to authenticated;
grant update (display_name, ch31_name_style) on public.profiles to authenticated;

alter table public.ch31_threads alter column created_by drop not null;
alter table public.ch31_posts alter column author_id drop not null;
alter table public.ch31_posts drop constraint if exists ch31_posts_check;
update public.ch31_posts set display_name='風吹けば名無し', show_nickname=false where display_name is null;
alter table public.ch31_posts add constraint ch31_posts_check check (
  (show_nickname = false and display_name in ('風吹けば名無し','風吹けば名無し★'))
  or (show_nickname = true and display_name is not null and char_length(display_name) <= 40)
);

create table if not exists private.ch31_guest_rate_limits (
  rate_key text not null check (rate_key ~ '^[0-9a-f]{64}$'),
  action text not null check (action in ('thread','reply','report')),
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  updated_at timestamptz not null default now(),
  primary key (rate_key, action)
);
alter table private.ch31_guest_rate_limits enable row level security;
revoke all on table private.ch31_guest_rate_limits from public, anon, authenticated;

create table if not exists private.ch31_reports (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.ch31_threads(id) on delete cascade,
  post_id bigint not null references public.ch31_posts(id) on delete cascade,
  reason text not null check (reason in ('spam','harassment','personal_info','copyright','other')),
  detail text not null default '' check (char_length(detail) <= 500),
  status text not null default 'open' check (status in ('open','reviewed','dismissed')),
  created_at timestamptz not null default now()
);
alter table private.ch31_reports enable row level security;
revoke all on table private.ch31_reports from public, anon, authenticated;

create or replace function private.ch31_take_guest_rate_limit(p_rate_key text, p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_limit integer; v_attempts integer;
begin
  if p_rate_key is null or p_rate_key !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_RATE_KEY' using errcode='22023'; end if;
  v_limit := case p_action when 'thread' then 6 when 'reply' then 300 when 'report' then 10 else null end;
  if v_limit is null then raise exception 'INVALID_RATE_ACTION' using errcode='22023'; end if;
  insert into private.ch31_guest_rate_limits(rate_key,action,window_started_at,attempts,updated_at)
  values(p_rate_key,p_action,now(),1,now())
  on conflict(rate_key,action) do update set
    attempts=case
      when private.ch31_guest_rate_limits.window_started_at <= now()-interval '10 minutes' then 1
      when private.ch31_guest_rate_limits.attempts >= v_limit then v_limit+1
      else private.ch31_guest_rate_limits.attempts+1 end,
    window_started_at=case
      when private.ch31_guest_rate_limits.window_started_at <= now()-interval '10 minutes' then now()
      else private.ch31_guest_rate_limits.window_started_at end,
    updated_at=now()
  returning attempts into v_attempts;
  if v_attempts > v_limit then raise exception 'RATE_LIMITED' using errcode='P0001'; end if;
  delete from private.ch31_guest_rate_limits where updated_at < now()-interval '7 days';
end;
$$;
revoke all on function private.ch31_take_guest_rate_limit(text,text) from public,anon,authenticated;

create or replace function private.ch31_enforce_rate_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_user_id uuid; v_action text; v_limit integer; v_attempts integer;
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then
    if current_setting('request.jwt.claim.role',true)='service_role' then return new; end if;
    raise exception 'AUTHENTICATION_REQUIRED' using errcode='42501';
  end if;
  if tg_table_name='ch31_threads' then v_action:='thread'; v_limit:=6;
  elsif tg_table_name='ch31_posts' then v_action:='post'; v_limit:=300;
  else raise exception 'INVALID_RATE_LIMIT_TARGET' using errcode='22023'; end if;
  insert into private.ch31_rate_limits(user_id,action,window_started_at,attempts,updated_at)
  values(v_user_id,v_action,now(),1,now())
  on conflict(user_id,action) do update set
    attempts=case
      when private.ch31_rate_limits.window_started_at <= now()-interval '10 minutes' then 1
      when private.ch31_rate_limits.attempts >= v_limit then v_limit+1
      else private.ch31_rate_limits.attempts+1 end,
    window_started_at=case
      when private.ch31_rate_limits.window_started_at <= now()-interval '10 minutes' then now()
      else private.ch31_rate_limits.window_started_at end,
    updated_at=now()
  returning attempts into v_attempts;
  if v_attempts>v_limit then raise exception 'RATE_LIMITED' using errcode='P0001'; end if;
  return new;
end;
$$;

create or replace function private.ch31_set_thread_owner()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then new.created_by:=(select auth.uid());
  elsif current_setting('request.jwt.claim.role',true)='service_role' then new.created_by:=null;
  else raise exception 'AUTHENTICATION_REQUIRED' using errcode='42501'; end if;
  return new;
end;
$$;

create or replace function private.ch31_set_post_identity()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_user_id uuid; v_profile_name text; v_style text; v_is_thread_owner boolean:=false;
begin
  v_user_id:=(select auth.uid());
  if v_user_id is null then
    if current_setting('request.jwt.claim.role',true)='service_role' then
      new.author_id:=null; new.show_nickname:=false; new.display_name:='風吹けば名無し'; return new;
    end if;
    raise exception 'AUTHENTICATION_REQUIRED' using errcode='42501';
  end if;
  new.author_id:=v_user_id;
  select p.display_name,coalesce(p.ch31_name_style,'anonymous'),(t.created_by=v_user_id)
    into v_profile_name,v_style,v_is_thread_owner
    from public.profiles p left join public.ch31_threads t on t.id=new.thread_id
   where p.id=v_user_id;
  if v_style='nickname' and nullif(btrim(v_profile_name),'') is not null
    and v_profile_name !~* '^[[:space:]]*[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+[[:space:]]*$' then
    new.show_nickname:=true; new.display_name:=left(btrim(v_profile_name),40);
  elsif v_style='op_star' and coalesce(v_is_thread_owner,false) then
    new.show_nickname:=false; new.display_name:='風吹けば名無し★';
  else
    new.show_nickname:=false; new.display_name:='風吹けば名無し';
  end if;
  return new;
end;
$$;

create or replace function public.ch31_guest_create_thread(p_title text,p_body text,p_rate_key text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_title text:=btrim(coalesce(p_title,'')); v_body text:=btrim(coalesce(p_body,'')); v_thread_id uuid;
begin
  if current_setting('request.jwt.claim.role',true)<>'service_role' then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if char_length(v_title)<1 or char_length(v_title)>120 then raise exception 'INVALID_THREAD_TITLE' using errcode='22023'; end if;
  if char_length(v_body)<1 or char_length(v_body)>2000 then raise exception 'INVALID_POST_BODY' using errcode='22023'; end if;
  perform private.ch31_take_guest_rate_limit(p_rate_key,'thread');
  insert into public.ch31_threads(title) values(v_title) returning id into v_thread_id;
  insert into public.ch31_posts(thread_id,show_nickname,body) values(v_thread_id,false,v_body);
  return v_thread_id;
end;
$$;

create or replace function public.ch31_guest_create_reply(p_thread_id uuid,p_body text,p_rate_key text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare v_body text:=btrim(coalesce(p_body,'')); v_post_id bigint;
begin
  if current_setting('request.jwt.claim.role',true)<>'service_role' then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if char_length(v_body)<1 or char_length(v_body)>2000 then raise exception 'INVALID_POST_BODY' using errcode='22023'; end if;
  if not exists(select 1 from public.ch31_threads where id=p_thread_id) then raise exception 'THREAD_NOT_FOUND' using errcode='P0002'; end if;
  perform private.ch31_take_guest_rate_limit(p_rate_key,'reply');
  insert into public.ch31_posts(thread_id,show_nickname,body) values(p_thread_id,false,v_body) returning id into v_post_id;
  return v_post_id;
end;
$$;

create or replace function public.ch31_guest_submit_report(p_post_id bigint,p_reason text,p_detail text,p_rate_key text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_thread_id uuid; v_report_id uuid; v_detail text:=btrim(coalesce(p_detail,''));
begin
  if current_setting('request.jwt.claim.role',true)<>'service_role' then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if p_reason not in ('spam','harassment','personal_info','copyright','other') then raise exception 'INVALID_REPORT_REASON' using errcode='22023'; end if;
  if char_length(v_detail)>500 then raise exception 'INVALID_REPORT_DETAIL' using errcode='22023'; end if;
  select thread_id into v_thread_id from public.ch31_posts where id=p_post_id;
  if v_thread_id is null then raise exception 'POST_NOT_FOUND' using errcode='P0002'; end if;
  perform private.ch31_take_guest_rate_limit(p_rate_key,'report');
  insert into private.ch31_reports(thread_id,post_id,reason,detail)
  values(v_thread_id,p_post_id,p_reason,v_detail) returning id into v_report_id;
  return v_report_id;
end;
$$;

create or replace function public.ch31_admin_list_reports()
returns table(report_id uuid,thread_id uuid,post_id bigint,thread_title text,post_body text,
              reason text,detail text,created_at timestamptz,status text)
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin') then
    raise exception 'ADMIN_REQUIRED' using errcode='42501';
  end if;
  return query select r.id,r.thread_id,r.post_id,t.title,p.body,r.reason,r.detail,r.created_at,r.status
    from private.ch31_reports r join public.ch31_threads t on t.id=r.thread_id
    join public.ch31_posts p on p.id=r.post_id order by r.created_at desc limit 200;
end;
$$;

create or replace function public.ch31_admin_update_report(p_report_id uuid,p_status text)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not exists(select 1 from public.profiles p where p.id=(select auth.uid()) and p.role='admin') then
    raise exception 'ADMIN_REQUIRED' using errcode='42501';
  end if;
  if p_status not in ('reviewed','dismissed') then raise exception 'INVALID_REPORT_STATUS' using errcode='22023'; end if;
  update private.ch31_reports set status=p_status where id=p_report_id;
  return found;
end;
$$;

revoke all on function public.ch31_guest_create_thread(text,text,text) from public,anon,authenticated;
revoke all on function public.ch31_guest_create_reply(uuid,text,text) from public,anon,authenticated;
revoke all on function public.ch31_guest_submit_report(bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.ch31_guest_create_thread(text,text,text) to service_role;
grant execute on function public.ch31_guest_create_reply(uuid,text,text) to service_role;
grant execute on function public.ch31_guest_submit_report(bigint,text,text,text) to service_role;
revoke all on function public.ch31_admin_list_reports() from public,anon;
revoke all on function public.ch31_admin_update_report(uuid,text) from public,anon;
grant execute on function public.ch31_admin_list_reports() to authenticated;
grant execute on function public.ch31_admin_update_report(uuid,text) to authenticated;
create index if not exists ch31_reports_created_at_idx on private.ch31_reports(created_at desc);
