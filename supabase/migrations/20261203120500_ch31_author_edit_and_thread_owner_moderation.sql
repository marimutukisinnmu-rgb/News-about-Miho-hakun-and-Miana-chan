-- Allow authors to edit/delete their own posts and thread owners to moderate their thread.
grant update (body) on public.ch31_posts to authenticated;

drop policy if exists "31ch authors update own posts" on public.ch31_posts;
create policy "31ch authors update own posts"
  on public.ch31_posts for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));

drop policy if exists "31ch authors delete own posts" on public.ch31_posts;
create policy "31ch authors delete own posts"
  on public.ch31_posts for delete to authenticated
  using (author_id = (select auth.uid()));

drop policy if exists "31ch thread owners delete posts" on public.ch31_posts;
create policy "31ch thread owners delete posts"
  on public.ch31_posts for delete to authenticated
  using (
    exists (
      select 1 from public.ch31_threads t
      where t.id = ch31_posts.thread_id
        and t.created_by = (select auth.uid())
    )
  );

drop policy if exists "31ch thread owners delete threads" on public.ch31_threads;
create policy "31ch thread owners delete threads"
  on public.ch31_threads for delete to authenticated
  using (created_by = (select auth.uid()));

create or replace function private.ch31_guard_post_edit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or old.author_id is distinct from (select auth.uid()) then
    raise exception 'ONLY_AUTHOR_CAN_EDIT' using errcode = '42501';
  end if;
  if new.id is distinct from old.id
     or new.thread_id is distinct from old.thread_id
     or new.author_id is distinct from old.author_id
     or new.show_nickname is distinct from old.show_nickname
     or new.display_name is distinct from old.display_name
     or new.created_at is distinct from old.created_at then
    raise exception 'POST_IDENTITY_IS_IMMUTABLE' using errcode = '42501';
  end if;
  new.body := btrim(coalesce(new.body,''));
  if char_length(new.body) < 1 or char_length(new.body) > 2000 then
    raise exception 'INVALID_POST_BODY' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.ch31_guard_post_edit() from public, anon, authenticated;
drop trigger if exists ch31_05_guard_post_edit on public.ch31_posts;
create trigger ch31_05_guard_post_edit
before update on public.ch31_posts
for each row execute function private.ch31_guard_post_edit();

create or replace function private.ch31_touch_thread_after_post_update()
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
revoke all on function private.ch31_touch_thread_after_post_update() from public, anon, authenticated;
drop trigger if exists ch31_30_touch_thread_after_post_update on public.ch31_posts;
create trigger ch31_30_touch_thread_after_post_update
after update of body on public.ch31_posts
for each row execute function private.ch31_touch_thread_after_post_update();

create or replace function public.ch31_my_post_ids(p_thread_id uuid)
returns table(post_id bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id from public.ch31_posts p
   where p.thread_id = p_thread_id
     and p.author_id = (select auth.uid())
$$;
revoke all on function public.ch31_my_post_ids(uuid) from public, anon;
grant execute on function public.ch31_my_post_ids(uuid) to authenticated;

create or replace function public.ch31_can_manage_thread(p_thread_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.ch31_threads t
     where t.id = p_thread_id
       and t.created_by = (select auth.uid())
  )
$$;
revoke all on function public.ch31_can_manage_thread(uuid) from public, anon;
grant execute on function public.ch31_can_manage_thread(uuid) to authenticated;
