-- 31ch low-payload private Broadcast notifications.
-- No raw table payloads are published. Clients still fetch row data through existing RLS.
drop policy if exists "31ch public viewers can receive thread refresh broadcasts"
on realtime.messages;

create policy "31ch public viewers can receive thread refresh broadcasts"
on realtime.messages
for select
to anon, authenticated
using (
  extension = 'broadcast'
  and realtime.topic() like 'ch31:thread:%'
);

create policy "31ch viewers cannot publish broadcast messages"
on realtime.messages
for insert
to anon, authenticated
with check (false);

create or replace function public.ch31_broadcast_thread_refresh()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_thread_id uuid;
begin
  if tg_table_name = 'ch31_threads' then
    if tg_op = 'DELETE' then
      v_thread_id := old.id;
    else
      v_thread_id := new.id;
    end if;
  else
    if tg_op = 'DELETE' then
      v_thread_id := old.thread_id;
    else
      v_thread_id := new.thread_id;
    end if;
  end if;

  perform realtime.send(
    jsonb_build_object(
      'thread_id', v_thread_id,
      'event', 'refresh'
    ),
    'refresh',
    'ch31:thread:' || v_thread_id::text,
    true
  );
  return null;
end;
$$;

revoke all on function public.ch31_broadcast_thread_refresh() from public, anon, authenticated;

drop trigger if exists ch31_broadcast_thread_refresh on public.ch31_threads;
create trigger ch31_broadcast_thread_refresh
after insert or update or delete on public.ch31_threads
for each row execute function public.ch31_broadcast_thread_refresh();

drop trigger if exists ch31_broadcast_post_refresh on public.ch31_posts;
create trigger ch31_broadcast_post_refresh
after insert or update or delete on public.ch31_posts
for each row execute function public.ch31_broadcast_thread_refresh();
