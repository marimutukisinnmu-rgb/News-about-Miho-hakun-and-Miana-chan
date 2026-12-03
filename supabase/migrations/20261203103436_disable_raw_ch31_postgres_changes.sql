-- Do not publish raw table change events: those event payloads can
-- include created_by and author_id. 31ch uses bounded client refreshes instead.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'ch31_threads'
    ) then
      execute 'alter publication supabase_realtime drop table public.ch31_threads';
    end if;
    if exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'ch31_posts'
    ) then
      execute 'alter publication supabase_realtime drop table public.ch31_posts';
    end if;
  end if;
end;
$$;
