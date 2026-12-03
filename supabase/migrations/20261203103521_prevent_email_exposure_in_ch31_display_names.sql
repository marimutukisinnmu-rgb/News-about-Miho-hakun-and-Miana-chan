-- Never use an email address as a public display name.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    nullif(left(btrim(coalesce(new.raw_user_meta_data->>'display_name', '')), 40), '')
  );
  return new;
end;
$$;

-- Older accounts may have had their email copied into display_name.
-- Remove only exact email matches and preserve actual nicknames.
update public.profiles as p
set display_name = null
from auth.users as u
where u.id = p.id
  and p.display_name is not null
  and lower(btrim(p.display_name)) = lower(btrim(coalesce(u.email, '')));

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
      left join auth.users as u on u.id = p.id
      where p.id = (select auth.uid())
        and nullif(btrim(p.display_name), '') is not null
        and p.display_name !~* '^[[:space:]]*[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+[[:space:]]*$'
        and lower(btrim(p.display_name)) <> lower(btrim(coalesce(u.email, '')));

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

revoke all on function private.ch31_set_post_identity() from public, anon, authenticated;
