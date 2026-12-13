-- TODO list storage for existing MHN accounts.
-- Guests continue to use browser localStorage; this table is only for authenticated users.

create table public.todo_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  due_date date not null,
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  note text not null default '' check (char_length(note) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index todo_tasks_user_created_idx
  on public.todo_tasks (user_id, created_at desc);

alter table public.todo_tasks enable row level security;

revoke all on table public.todo_tasks from anon, public;
grant select, insert, update, delete on table public.todo_tasks to authenticated;

create policy "Users can read own TODO tasks"
  on public.todo_tasks for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can create own TODO tasks"
  on public.todo_tasks for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update own TODO tasks"
  on public.todo_tasks for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete own TODO tasks"
  on public.todo_tasks for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create or replace function public.enforce_todo_task_owner_and_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  existing_count bigint;
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id then
      raise exception using
        errcode = '23514',
        message = 'TODO_TASK_OWNER_IMMUTABLE';
    end if;
    return new;
  end if;

  if new.user_id is null then
    raise exception using
      errcode = '23514',
      message = 'TODO_TASK_OWNER_REQUIRED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.user_id::text, 0)
  );

  select pg_catalog.count(*)
    into existing_count
    from public.todo_tasks
   where user_id = new.user_id;

  if existing_count >= 1111 then
    raise exception using
      errcode = '23514',
      message = 'TODO_TASK_LIMIT_REACHED';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_todo_task_owner_and_limit() from public, anon, authenticated;

create trigger todo_tasks_owner_and_limit
  before insert or update on public.todo_tasks
  for each row
  execute function public.enforce_todo_task_owner_and_limit();

create or replace function public.touch_todo_task_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

revoke all on function public.touch_todo_task_updated_at() from public, anon, authenticated;

create trigger todo_tasks_touch_updated_at
  before update on public.todo_tasks
  for each row
  execute function public.touch_todo_task_updated_at();
