-- Let users choose separate public-name styles for their own threads and other threads.
alter table public.profiles
  add column if not exists ch31_op_name_style text not null default 'anonymous',
  add column if not exists ch31_reply_name_style text not null default 'anonymous';

update public.profiles
   set ch31_op_name_style = case ch31_name_style
         when 'op_star' then 'op_star'
         when 'nickname' then 'nickname'
         else 'anonymous' end,
       ch31_reply_name_style = case ch31_name_style
         when 'nickname' then 'nickname'
         else 'anonymous' end;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.profiles'::regclass and conname='profiles_ch31_op_name_style_check') then
    alter table public.profiles add constraint profiles_ch31_op_name_style_check
      check (ch31_op_name_style in ('anonymous','nickname','op_star'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.profiles'::regclass and conname='profiles_ch31_reply_name_style_check') then
    alter table public.profiles add constraint profiles_ch31_reply_name_style_check
      check (ch31_reply_name_style in ('anonymous','nickname'));
  end if;
end $$;

grant select (ch31_op_name_style, ch31_reply_name_style) on public.profiles to authenticated;
grant update (display_name, ch31_op_name_style, ch31_reply_name_style) on public.profiles to authenticated;

create or replace function private.ch31_set_post_identity()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid;
  v_profile_name text;
  v_op_style text;
  v_reply_style text;
  v_style text;
  v_is_thread_owner boolean := false;
begin
  v_user_id := (select auth.uid());
  if v_user_id is null then
    if current_setting('request.jwt.claim.role',true)='service_role' then
      new.author_id := null;
      new.show_nickname := false;
      new.display_name := '風吹けば名無し';
      return new;
    end if;
    raise exception 'AUTHENTICATION_REQUIRED' using errcode='42501';
  end if;

  new.author_id := v_user_id;
  select p.display_name,
         coalesce(p.ch31_op_name_style,'anonymous'),
         coalesce(p.ch31_reply_name_style,'anonymous'),
         (t.created_by=v_user_id)
    into v_profile_name,v_op_style,v_reply_style,v_is_thread_owner
    from public.profiles p
    left join public.ch31_threads t on t.id=new.thread_id
   where p.id=v_user_id;

  v_style := case when coalesce(v_is_thread_owner,false) then v_op_style else v_reply_style end;

  if v_style='nickname' and nullif(btrim(v_profile_name),'') is not null
    and v_profile_name !~* '^[[:space:]]*[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+[[:space:]]*$' then
    new.show_nickname := true;
    new.display_name := left(btrim(v_profile_name),40);
  elsif coalesce(v_is_thread_owner,false) and v_style='op_star' then
    new.show_nickname := false;
    new.display_name := '風吹けば名無し★';
  else
    new.show_nickname := false;
    new.display_name := '風吹けば名無し';
  end if;
  return new;
end;
$$;
