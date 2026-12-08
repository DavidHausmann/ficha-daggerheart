-- Etapa 2 — mapas (tiles em bucket privado), grade, tokens e canais Realtime privados por sala.
-- Jogadores só enxergam o mapa ativo da sala e os tokens visíveis dele. Os tiles nunca são lidos
-- direto do Storage por jogadores: a Edge Function `mapa-tiles` assina URLs (na Etapa 4a ela passa a
-- filtrar pela névoa).

-- uuid de texto sem erro (caminhos do Storage e nomes de canal vêm do cliente)
create function public.try_uuid(t text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return t::uuid;
exception when others then
  return null;
end $$;

-- ───────────────────────── mapas ─────────────────────────
create table public.maps (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  width int not null check (width between 1 and 16384),
  height int not null check (height between 1 and 16384),
  tile_size int not null default 512 check (tile_size in (256, 512, 1024)),
  levels int not null default 1 check (levels between 1 and 8),
  -- grade: {type: 'square'|'none', size (px do mapa), offsetX, offsetY, color, opacity, unit, cell (distância por célula)}
  grid jsonb not null default '{"type":"square","size":70,"offsetX":0,"offsetY":0,"color":"#000000","opacity":0.35,"unit":"m","cell":1.5}'::jsonb
    check (jsonb_typeof(grid) = 'object'),
  ready boolean not null default false,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index maps_room_idx on public.maps (room_id);

alter table public.rooms add column active_map uuid references public.maps (id) on delete set null;

create function public.room_active_map(r uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select active_map from public.rooms where id = r
$$;

-- o mapa ativo precisa ser da própria sala
create function public.rooms_guard_active_map() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.active_map is not null
     and not exists (select 1 from public.maps where id = new.active_map and room_id = new.id) then
    raise exception 'mapa de outra sala' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger rooms_guard_active_map before update of active_map on public.rooms
  for each row execute function public.rooms_guard_active_map();

-- ───────────────────────── tokens ─────────────────────────
create table public.tokens (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  map_id uuid not null references public.maps (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  x double precision not null check (x between -100000 and 100000),
  y double precision not null check (y between -100000 and 100000),
  size real not null default 1 check (size between 0.25 and 10),
  color text not null default '#d9b45a' check (color ~ '^#[0-9a-fA-F]{6}$'),
  image_path text check (image_path is null or char_length(image_path) <= 200),
  controlled_by uuid references auth.users (id) on delete set null,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tokens_map_idx on public.tokens (map_id);
create index tokens_room_idx on public.tokens (room_id);

-- integridade e limite do jogador: ele só muda a posição dos tokens que controla
create function public.tokens_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.map_id is distinct from old.map_id or new.room_id is distinct from old.room_id then
    if not exists (select 1 from public.maps where id = new.map_id and room_id = new.room_id) then
      raise exception 'mapa de outra sala' using errcode = '23514';
    end if;
  end if;
  if new.controlled_by is not null
     and not exists (select 1 from public.room_members where room_id = new.room_id and user_id = new.controlled_by) then
    raise exception 'controlador precisa ser participante da sala' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and not public.is_room_gm(old.room_id) then
    if (new.name, new.size, new.color, new.image_path, new.controlled_by, new.hidden, new.map_id, new.room_id)
       is distinct from (old.name, old.size, old.color, old.image_path, old.controlled_by, old.hidden, old.map_id, old.room_id) then
      raise exception 'apenas o mestre' using errcode = '42501';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;
create trigger tokens_guard before insert or update on public.tokens
  for each row execute function public.tokens_guard();

-- ───────────────────────── RLS ─────────────────────────
alter table public.maps enable row level security;
alter table public.tokens enable row level security;

create policy "mapas: mestre vê todos, jogador só o ativo" on public.maps for select to authenticated
  using (public.is_room_gm(room_id) or (public.is_room_member(room_id) and id = public.room_active_map(room_id)));
create policy "mapas: mestre cria" on public.maps for insert to authenticated
  with check (public.is_room_gm(room_id));
create policy "mapas: mestre edita" on public.maps for update to authenticated
  using (public.is_room_gm(room_id)) with check (public.is_room_gm(room_id));
create policy "mapas: mestre apaga" on public.maps for delete to authenticated
  using (public.is_room_gm(room_id));

create policy "tokens: mestre vê todos, jogador os visíveis do mapa ativo" on public.tokens for select to authenticated
  using (public.is_room_gm(room_id)
         or (public.is_room_member(room_id) and not hidden and map_id = public.room_active_map(room_id)));
create policy "tokens: mestre cria" on public.tokens for insert to authenticated
  with check (public.is_room_gm(room_id));
create policy "tokens: mestre ou controlador move" on public.tokens for update to authenticated
  using (public.is_room_gm(room_id)
         or (controlled_by = auth.uid() and not hidden and map_id = public.room_active_map(room_id)))
  with check (public.is_room_gm(room_id) or controlled_by = auth.uid());
create policy "tokens: mestre apaga" on public.tokens for delete to authenticated
  using (public.is_room_gm(room_id));

-- ───────────────────────── permissões ─────────────────────────
revoke all on public.maps, public.tokens from anon, authenticated;
grant select on public.maps to authenticated;
grant insert (id, room_id, name, width, height, tile_size, levels, grid) on public.maps to authenticated;
grant update (name, grid, ready) on public.maps to authenticated;
grant delete on public.maps to authenticated;
grant select on public.tokens to authenticated;
grant insert (id, room_id, map_id, name, x, y, size, color, image_path, controlled_by, hidden) on public.tokens to authenticated;
grant update (name, x, y, size, color, image_path, controlled_by, hidden) on public.tokens to authenticated;
grant delete on public.tokens to authenticated;
grant select (active_map) on public.rooms to authenticated;
grant update (active_map) on public.rooms to authenticated;

revoke execute on function public.try_uuid(text), public.room_active_map(uuid), public.rooms_guard_active_map(),
  public.tokens_guard() from public, anon;
grant execute on function public.try_uuid(text), public.room_active_map(uuid) to authenticated;

-- ───────────────────────── Storage ─────────────────────────
-- mapas/<sala>/<mapa>/t/<nível>/<tx>_<ty>.webp — só o mestre lê e escreve direto
-- tokens/<sala>/<token>.webp — membros leem, mestre escreve
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('mapas', 'mapas', false, 5242880, array['image/webp', 'image/png', 'image/jpeg']),
  ('tokens', 'tokens', false, 1048576, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

create policy "mapas: mestre lê" on storage.objects for select to authenticated
  using (bucket_id = 'mapas' and public.is_room_gm(public.try_uuid((storage.foldername(name))[1])));
create policy "mapas: mestre envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'mapas' and public.is_room_gm(public.try_uuid((storage.foldername(name))[1])));
create policy "mapas: mestre substitui" on storage.objects for update to authenticated
  using (bucket_id = 'mapas' and public.is_room_gm(public.try_uuid((storage.foldername(name))[1])));
create policy "mapas: mestre apaga" on storage.objects for delete to authenticated
  using (bucket_id = 'mapas' and public.is_room_gm(public.try_uuid((storage.foldername(name))[1])));

create policy "tokens: membros leem" on storage.objects for select to authenticated
  using (bucket_id = 'tokens' and public.is_room_member(public.try_uuid((storage.foldername(name))[1])));
create policy "tokens: mestre envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'tokens' and public.is_room_gm(public.try_uuid((storage.foldername(name))[1])));
create policy "tokens: mestre substitui" on storage.objects for update to authenticated
  using (bucket_id = 'tokens' and public.is_room_gm(public.try_uuid((storage.foldername(name))[1])));
create policy "tokens: mestre apaga" on storage.objects for delete to authenticated
  using (bucket_id = 'tokens' and public.is_room_gm(public.try_uuid((storage.foldername(name))[1])));

-- ───────────────────────── Realtime ─────────────────────────
alter publication supabase_realtime add table public.maps, public.tokens;

-- canais privados `sala:<id>`: só membros recebem e enviam (broadcast e presença)
create policy "canal da sala: membros recebem" on realtime.messages for select to authenticated
  using (realtime.topic() like 'sala:%' and public.is_room_member(public.try_uuid(split_part(realtime.topic(), ':', 2))));
create policy "canal da sala: membros enviam" on realtime.messages for insert to authenticated
  with check (realtime.topic() like 'sala:%' and public.is_room_member(public.try_uuid(split_part(realtime.topic(), ':', 2))));
