-- 31ch board hardening.
-- The follow-up migration 20261203103436 removes these tables from raw
-- Postgres Changes because replication payloads would contain private identity columns.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.ch31_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('thread', 'post')),
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, action)
);
alter table private.ch31_rate_limits enable row level security;
revoke all on table private.ch31_rate_limits from public, anon, authenticated;

alter table public.ch31_threads enable row level security;
alter table public.ch31_posts enable row level security;
revoke all on table public.ch31_threads from public, anon, authenticated;
revoke all on table public.ch31_posts from public, anon, authenticated;

grant select (id, title, created_at, updated_at)
  on table public.ch31_threads to anon, authenticated;
grant select (id, thread_id, display_name, body, created_at)
  on table public.ch31_posts to anon, authenticated;
grant insert (title) on table public.ch31_threads to authenticated;
grant insert (thread_id, show_nickname, body)
  on table public.ch31_posts to authenticated;
grant delete on table public.ch31_threads to authenticated;
grant delete on table public.ch31_posts to authenticated;

drop policy if exists "31ch threads readable" on public.ch31_threads;
drop policy if exists "31ch threads authenticated create" on public.ch31_threads;
drop policy if exists "31ch admins delete threads" on public.ch31_threads;
drop policy if exists "31ch posts readable" on public.ch31_posts;
drop policy if exists "31ch posts authenticated create" on public.ch31_posts;
drop policy if exists "31ch admins delete posts" on public.ch31_posts;

create policy "31ch threads readable"
  on public.ch31_threads for select to anon, authenticated
  using (true);
create policy "31ch threads authenticated create"
  on public.ch31_threads for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy "31ch admins delete threads"
  on public.ch31_threads for delete to authenticated
  using (
    exists (
      select 1 from public.profiles as p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

create policy "31ch posts readable"
  on public.ch31_posts for select to anon, authenticated
  using (true);
create policy "31ch posts authenticated create"
  on public.ch31_posts for insert to authenticated
  with check (author_id = (select auth.uid()));
create policy "31ch admins delete posts"
  on public.ch31_posts for delete to authenticated
  using (
    exists (
      select 1 from public.profiles as p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

create or replace function private.ch31_enforce_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_action text;
  v_limit integer;
  v_attempts integer;
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;

  if tg_table_name = 'ch31_threads' then
    v_action := 'thread';
    v_limit := 3;
  elsif tg_table_name = 'ch31_posts' then
    v_action := 'post';
    v_limit := 20;
  else
    raise exception 'INVALID_RATE_LIMIT_TARGET' using errcode = '22023';
  end if;

  insert into private.ch31_rate_limits
    (user_id, action, window_started_at, attempts, updated_at)
  values
    (v_user_id, v_action, now(), 1, now())
  on conflict (user_id, action) do update
    set attempts = case
      when private.ch31_rate_limits.window_started_at <= now() - interval '10 minutes' then 1
      when private.ch31_rate_limits.attempts >= v_limit then v_limit + 1
      else private.ch31_rate_limits.attempts + 1
    end,
    window_started_at = case
      when private.ch31_rate_limits.window_started_at <= now() - interval '10 minutes' then now()
      else private.ch31_rate_limits.window_started_at
    end,
    updated_at = now()
  returning attempts into v_attempts;

  if v_attempts > v_limit then
    raise exception 'RATE_LIMITED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function private.ch31_set_thread_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;
  new.created_by := (select auth.uid());
  return new;
end;
$$;

create or replace function private.ch31_set_post_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile_name text;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;

  new.author_id := (select auth.uid());
  if coalesce(new.show_nickname, false) then
    select left(btrim(p.display_name), 40)
      into v_profile_name
      from public.profiles as p
      where p.id = (select auth.uid());
    new.display_name := nullif(v_profile_name, '');
    if new.display_name is null then
      new.show_nickname := false;
    end if;
  else
    new.show_nickname := false;
    new.display_name := null;
  end if;
  return new;
end;
$$;

create or replace function private.ch31_touch_thread_from_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.ch31_threads
     set updated_at = now()
   where id = new.thread_id;
  return null;
end;
$$;

revoke all on function private.ch31_enforce_rate_limit() from public, anon, authenticated;
revoke all on function private.ch31_set_thread_owner() from public, anon, authenticated;
revoke all on function private.ch31_set_post_identity() from public, anon, authenticated;
revoke all on function private.ch31_touch_thread_from_post() from public, anon, authenticated;

drop trigger if exists ch31_10_thread_rate_limit on public.ch31_threads;
create trigger ch31_10_thread_rate_limit before insert on public.ch31_threads
for each row execute function private.ch31_enforce_rate_limit();
drop trigger if exists ch31_20_thread_owner on public.ch31_threads;
create trigger ch31_20_thread_owner before insert on public.ch31_threads
for each row execute function private.ch31_set_thread_owner();

drop trigger if exists ch31_10_post_rate_limit on public.ch31_posts;
create trigger ch31_10_post_rate_limit before insert on public.ch31_posts
for each row execute function private.ch31_enforce_rate_limit();
drop trigger if exists ch31_20_post_identity on public.ch31_posts;
create trigger ch31_20_post_identity before insert on public.ch31_posts
for each row execute function private.ch31_set_post_identity();
drop trigger if exists ch31_30_touch_thread on public.ch31_posts;
create trigger ch31_30_touch_thread after insert on public.ch31_posts
for each row execute function private.ch31_touch_thread_from_post();

create index if not exists ch31_threads_updated_at_idx
  on public.ch31_threads (updated_at desc);
create index if not exists ch31_posts_thread_id_id_idx
  on public.ch31_posts (thread_id, id);

create or replace function public.ch31_create_thread(
  p_title text,
  p_body text,
  p_show_nickname boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_title text;
  v_body text;
  v_thread_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;
  v_title := btrim(coalesce(p_title, ''));
  v_body := btrim(coalesce(p_body, ''));
  if char_length(v_title) < 1 or char_length(v_title) > 120 then
    raise exception 'INVALID_THREAD_TITLE' using errcode = '22023';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 2000 then
    raise exception 'INVALID_POST_BODY' using errcode = '22023';
  end if;

  insert into public.ch31_threads (title)
  values (v_title)
  returning id into v_thread_id;

  insert into public.ch31_posts (thread_id, show_nickname, body)
  values (v_thread_id, coalesce(p_show_nickname, false), v_body);
  return v_thread_id;
end;
$$;
revoke all on function public.ch31_create_thread(text, text, boolean) from public, anon;
grant execute on function public.ch31_create_thread(text, text, boolean) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'ch31_threads'
    ) then
      execute 'alter publication supabase_realtime add table public.ch31_threads';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'ch31_posts'
    ) then
      execute 'alter publication supabase_realtime add table public.ch31_posts';
    end if;
  end if;
end;
$$;
