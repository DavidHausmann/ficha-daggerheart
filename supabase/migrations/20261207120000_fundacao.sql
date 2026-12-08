-- Etapa 1 — fundação: perfis, salas, membros, convite e papéis (mestre/jogador).
-- Regras de acesso (RLS) por sala. Nenhuma tabela é exposta ao papel anon.

create extension if not exists postgis with schema extensions;

-- ───────────────────────── perfis ─────────────────────────
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
  created_at timestamptz not null default now()
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    left(coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(new.email, '@', 1), 'Jogador'), 40)
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────────────────── salas ─────────────────────────
create type public.room_role as enum ('gm', 'player');

create function public.new_invite_code() returns text
language sql volatile set search_path = '' as $$
  -- 10 caracteres sem ambiguidade (sem 0/O/1/I/L): ~50 bits
  select string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + floor(random() * 31)::int, 1), '')
  from generate_series(1, 10)
$$;

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  invite_code text not null unique default public.new_invite_code(),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.room_members (
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.room_role not null default 'player',
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_members_user_idx on public.room_members (user_id);

-- funções auxiliares (security definer evita recursão nas políticas)
create function public.is_room_member(r uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_members where room_id = r and user_id = auth.uid())
$$;

create function public.is_room_gm(r uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.room_members where room_id = r and user_id = auth.uid() and role = 'gm')
$$;

create function public.shares_room_with(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.room_members a join public.room_members b on a.room_id = b.room_id
    where a.user_id = auth.uid() and b.user_id = other
  )
$$;

-- quem cria a sala entra como mestre
create function public.handle_new_room() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.room_members (room_id, user_id, role) values (new.id, new.owner, 'gm');
  return new;
end $$;

create trigger on_room_created after insert on public.rooms
  for each row execute function public.handle_new_room();

-- ───────────────────────── RPCs ─────────────────────────
-- criar sala (via RPC para devolver o id já com o criador como mestre)
create function public.create_room(room_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  if auth.uid() is null then raise exception 'login necessário' using errcode = '28000'; end if;
  insert into public.rooms (name, owner) values (btrim(room_name), auth.uid()) returning id into r;
  return r;
end $$;

-- entrar por código de convite (único jeito de virar membro)
create function public.join_room(code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  if auth.uid() is null then raise exception 'login necessário' using errcode = '28000'; end if;
  select id into r from public.rooms where invite_code = upper(btrim(code));
  if r is null then raise exception 'convite inválido' using errcode = 'P0002'; end if;
  insert into public.room_members (room_id, user_id, role) values (r, auth.uid(), 'player')
    on conflict (room_id, user_id) do nothing;
  return r;
end $$;

-- o código de convite só é visível ao mestre
create function public.room_invite(r uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_room_gm(r) then raise exception 'apenas o mestre' using errcode = '42501'; end if;
  return (select invite_code from public.rooms where id = r);
end $$;

create function public.regenerate_invite(r uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not public.is_room_gm(r) then raise exception 'apenas o mestre' using errcode = '42501'; end if;
  update public.rooms set invite_code = public.new_invite_code() where id = r returning invite_code into c;
  return c;
end $$;

-- mestre promove/rebaixa; o dono da sala é sempre mestre
create function public.set_member_role(r uuid, member uuid, new_role public.room_role) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_room_gm(r) then raise exception 'apenas o mestre' using errcode = '42501'; end if;
  if member = (select owner from public.rooms where id = r) and new_role <> 'gm' then
    raise exception 'o dono da sala é sempre mestre' using errcode = '42501';
  end if;
  update public.room_members set role = new_role where room_id = r and user_id = member;
end $$;

-- ───────────────────────── RLS ─────────────────────────
alter table public.profiles enable row level security;
alter table public.rooms enable row level security;
alter table public.room_members enable row level security;

create policy "perfil: ver o próprio e de quem divide sala" on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_room_with(id));
create policy "perfil: editar o próprio" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy "sala: membros veem" on public.rooms for select to authenticated
  using (public.is_room_member(id));
create policy "sala: mestre edita" on public.rooms for update to authenticated
  using (public.is_room_gm(id)) with check (public.is_room_gm(id));
create policy "sala: dono apaga" on public.rooms for delete to authenticated
  using (owner = auth.uid());

create policy "membros: membros veem" on public.room_members for select to authenticated
  using (public.is_room_member(room_id));
create policy "membros: sair ou mestre remove (nunca o dono)" on public.room_members for delete to authenticated
  using ((user_id = auth.uid() or public.is_room_gm(room_id))
         and user_id <> (select owner from public.rooms where id = room_id));

-- ───────────────────────── permissões ─────────────────────────
revoke all on public.profiles, public.rooms, public.room_members from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
-- invite_code fica de fora do select: só via room_invite()
grant select (id, name, owner, settings, created_at) on public.rooms to authenticated;
grant update (name, settings) on public.rooms to authenticated;
grant delete on public.rooms to authenticated;
grant select, delete on public.room_members to authenticated;

revoke execute on function public.create_room(text), public.join_room(text), public.room_invite(uuid), public.regenerate_invite(uuid),
  public.set_member_role(uuid, uuid, public.room_role), public.is_room_member(uuid), public.is_room_gm(uuid),
  public.shares_room_with(uuid), public.new_invite_code(), public.handle_new_user(), public.handle_new_room() from public, anon;
grant execute on function public.create_room(text), public.join_room(text), public.room_invite(uuid), public.regenerate_invite(uuid),
  public.set_member_role(uuid, uuid, public.room_role), public.is_room_member(uuid), public.is_room_gm(uuid),
  public.shares_room_with(uuid) to authenticated;

-- lobby ao vivo
alter publication supabase_realtime add table public.room_members;
