-- Keep thread-owner delete authorization inside a SECURITY DEFINER RPC.
-- This avoids exposing created_by or requiring users to SELECT that private column.
drop policy if exists "31ch thread owners delete posts" on public.ch31_posts;
create policy "31ch thread owners delete posts"
  on public.ch31_posts for delete to authenticated
  using (public.ch31_can_manage_thread(thread_id));
