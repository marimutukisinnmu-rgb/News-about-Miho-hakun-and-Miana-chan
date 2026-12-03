create or replace function private.ch31_touch_thread_after_post_delete()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.ch31_threads set updated_at=now() where id=old.thread_id;
  return null;
end;
$$;
revoke all on function private.ch31_touch_thread_after_post_delete() from public,anon,authenticated;
drop trigger if exists ch31_30_touch_thread_after_post_delete on public.ch31_posts;
create trigger ch31_30_touch_thread_after_post_delete
after delete on public.ch31_posts
for each row execute function private.ch31_touch_thread_after_post_delete();
