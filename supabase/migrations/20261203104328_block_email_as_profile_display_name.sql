-- Do not accept an email address as a profile display name.
-- Auth user metadata is user-controlled, so validate it before copying it into profiles.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_display_name text;
begin
  v_display_name := nullif(left(btrim(coalesce(new.raw_user_meta_data->>'display_name', '')), 40), '');
  if v_display_name is not null and (
    v_display_name ~* '^[[:space:]]*[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+[[:space:]]*$'
    or lower(btrim(v_display_name)) = lower(btrim(coalesce(new.email, '')))
  ) then
    v_display_name := null;
  end if;

  insert into public.profiles (id, display_name)
  values (new.id, v_display_name);
  return new;
end;
$$;
