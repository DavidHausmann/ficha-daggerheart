-- Patch 10, entrega C: biblioteca pessoal (mapas e arte), cenas montadas com vários mapas, props, montarias,
-- anexos, notas e ADM (co-mestre) concedido só pelo dono.
--
-- Cena = registro de public.maps (continua guardando paredes, névoa, luzes, tokens e visão, sem mudança).
-- Cada mapa existente já é uma cena de um mapa só. Uma cena nova pode ser montada com vários mapas da biblioteca:
-- o navegador do mestre compõe as imagens nas posições escolhidas e corta os tiles como no envio de hoje;
-- `composicao` registra de quais itens e onde (para refazer/conferir), sem alterar a entrega protegida dos tiles.

-- ───────────────────────── biblioteca pessoal ─────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('biblioteca', 'biblioteca', false, 20971520, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

create table public.library_items (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('mapa', 'personagem', 'prop', 'montaria', 'objeto')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  path text not null check (char_length(path) <= 200),
  width int not null check (width between 1 and 16384),
  height int not null check (height between 1 and 16384),
  -- salas em que os participantes podem ver e usar o item (arte compartilhada). Mapas nunca são compartilhados:
  -- o jogador só vê mapa pelos tiles protegidos da cena.
  shared_rooms uuid[] not null default '{}' check (cardinality(shared_rooms) <= 50),
  created_at timestamptz not null default now(),
  check (kind <> 'mapa' or cardinality(shared_rooms) = 0),
  unique (path)
);
create index library_items_owner_idx on public.library_items (owner);
create index library_items_shared_idx on public.library_items using gin (shared_rooms);

-- o arquivo fica em biblioteca/<dono>/<id>.<ext>
create function public.library_items_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.path !~ ('^' || new.owner::text || '/[0-9a-f-]{36}\.(webp|png|jpg)$') then
    raise exception 'caminho de arquivo inválido' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(new.shared_rooms) r where not public.is_room_member(r)) then
    raise exception 'só dá para compartilhar com salas de que você participa' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger library_items_guard before insert or update on public.library_items
  for each row execute function public.library_items_guard();

create function public.library_item_visible(i public.library_items) returns boolean
language sql stable security definer set search_path = '' as $$
  select i.owner = auth.uid() or exists (select 1 from unnest(i.shared_rooms) r where public.is_room_member(r))
$$;

alter table public.library_items enable row level security;
create policy "biblioteca: dono vê; participantes veem o compartilhado com a sala" on public.library_items for select to authenticated
  using (owner = auth.uid() or exists (select 1 from unnest(shared_rooms) r where public.is_room_member(r)));
create policy "biblioteca: dono cria" on public.library_items for insert to authenticated with check (owner = auth.uid());
create policy "biblioteca: dono edita" on public.library_items for update to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid());
create policy "biblioteca: dono apaga" on public.library_items for delete to authenticated using (owner = auth.uid());
revoke all on public.library_items from anon, authenticated;
grant select on public.library_items to authenticated;
grant insert (id, kind, name, path, width, height, shared_rooms) on public.library_items to authenticated;
grant update (name, kind, shared_rooms) on public.library_items to authenticated;
grant delete on public.library_items to authenticated;

-- arquivos: o dono escreve na própria pasta; leem o dono, quem recebeu o item compartilhado
-- e quem vê um token que usa a arte (image_path = 'lib:<caminho>') — a mesma regra de visibilidade dos tokens
create policy "biblioteca: dono envia" on storage.objects for insert to authenticated
  with check (bucket_id = 'biblioteca' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "biblioteca: dono troca" on storage.objects for update to authenticated
  using (bucket_id = 'biblioteca' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "biblioteca: dono apaga" on storage.objects for delete to authenticated
  using (bucket_id = 'biblioteca' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "biblioteca: dono, compartilhado ou em token visível" on storage.objects for select to authenticated
  using (bucket_id = 'biblioteca' and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from public.library_items i where i.path = objects.name
               and exists (select 1 from unnest(i.shared_rooms) r where public.is_room_member(r)))
    -- `objects.name` qualificado: library_items e tokens também têm coluna `name`
    or exists (select 1 from public.tokens t where t.image_path = 'lib:' || objects.name)));

-- ───────────────────────── cenas ─────────────────────────
-- composicao: [{"item": uuid, "x": px, "y": px, "w": px, "h": px}, ...] na escala da cena; null = cena de um mapa enviado direto
alter table public.maps add column composicao jsonb
  check (composicao is null or (jsonb_typeof(composicao) = 'array' and jsonb_array_length(composicao) between 1 and 12));
grant insert (composicao) on public.maps to authenticated;
grant update (composicao) on public.maps to authenticated;

-- ───────────────────────── tokens: tipo, fixado, montaria, rotação, anexos ─────────────────────────
alter table public.tokens
  add column kind text not null default 'personagem' check (kind in ('personagem', 'prop', 'montaria')),
  add column pinned boolean not null default false,
  add column mount_id uuid references public.tokens (id) on delete set null,
  add column rotation real not null default 0 check (rotation >= -360 and rotation <= 360),
  -- equipamentos anexados (ícones pequenos): [{"nome": texto, "img": caminho opcional}]
  add column anexos jsonb not null default '[]'::jsonb
    check (jsonb_typeof(anexos) = 'array' and jsonb_array_length(anexos) <= 8),
  add check (mount_id is null or mount_id <> id);
alter table public.tokens drop constraint if exists tokens_image_path_check;
alter table public.tokens add constraint tokens_image_path_check check (image_path is null or char_length(image_path) <= 220);
create index tokens_mount_idx on public.tokens (mount_id) where mount_id is not null;
grant insert (kind, pinned, rotation, anexos) on public.tokens to authenticated;
grant update (kind, pinned, rotation, anexos) on public.tokens to authenticated;

-- arte da biblioteca num token: só itens que quem grava pode ver
create function public.token_image_ok(p text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p is null or p not like 'lib:%'
      or exists (select 1 from public.library_items i where 'lib:' || i.path = p and public.library_item_visible(i))
$$;

create or replace function public.tokens_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare dono uuid;
begin
  if tg_op = 'INSERT' or new.map_id is distinct from old.map_id or new.room_id is distinct from old.room_id then
    if not exists (select 1 from public.maps where id = new.map_id and room_id = new.room_id) then
      raise exception 'mapa de outra sala' using errcode = '23514';
    end if;
  end if;
  if new.room_character_id is not null and (tg_op = 'INSERT' or new.room_character_id is distinct from old.room_character_id) then
    select user_id into dono from public.room_characters where id = new.room_character_id and room_id = new.room_id;
    if not found then raise exception 'personagem de outra sala' using errcode = '23514'; end if;
    if new.controlled_by is null then new.controlled_by := dono; end if;
  end if;
  if new.controlled_by is not null and (tg_op = 'INSERT' or new.controlled_by is distinct from old.controlled_by)
     and not exists (select 1 from public.room_members where room_id = new.room_id and user_id = new.controlled_by) then
    raise exception 'controlador precisa ser participante da sala' using errcode = '23514';
  end if;
  if (tg_op = 'INSERT' or new.image_path is distinct from old.image_path)
     and coalesce(current_setting('mesa.sistema', true), '') <> '1' and not public.token_image_ok(new.image_path) then
    raise exception 'imagem da biblioteca sem acesso' using errcode = '42501';
  end if;
  if new.mount_id is not null and (tg_op = 'INSERT' or new.mount_id is distinct from old.mount_id)
     and not exists (select 1 from public.tokens m where m.id = new.mount_id and m.map_id = new.map_id and m.kind = 'montaria') then
    raise exception 'montaria inválida' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and not public.is_room_gm(old.room_id) and coalesce(current_setting('mesa.sistema', true), '') <> '1' then
    if (new.name, new.size, new.color, new.image_path, new.controlled_by, new.hidden, new.map_id, new.room_id,
        new.vision, new.light, new.light_angle, new.light_dir, new.room_character_id,
        new.kind, new.pinned, new.mount_id, new.rotation, new.anexos)
       is distinct from (old.name, old.size, old.color, old.image_path, old.controlled_by, old.hidden, old.map_id, old.room_id,
        old.vision, old.light, old.light_angle, old.light_dir, old.room_character_id,
        old.kind, old.pinned, old.mount_id, old.rotation, old.anexos) then
      raise exception 'apenas o mestre' using errcode = '42501';
    end if;
    if (new.x, new.y) is distinct from (old.x, old.y) and coalesce(current_setting('mesa.mover', true), '') <> '1' then
      raise exception 'movimento só pela mesa (move_token)' using errcode = '42501';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;

-- o jogador troca a arte do próprio token por uma da biblioteca que ele vê (representações do personagem)
create function public.token_set_image(t uuid, item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  tok public.tokens%rowtype;
  i public.library_items%rowtype;
begin
  select * into tok from public.tokens where id = t;
  if not found or not public.is_room_member(tok.room_id) then raise exception 'token não encontrado' using errcode = 'P0002'; end if;
  if not public.is_room_gm(tok.room_id) and tok.controlled_by is distinct from auth.uid() then
    raise exception 'sem permissão para este token' using errcode = '42501';
  end if;
  if item is null then
    perform set_config('mesa.sistema', '1', true);
    update public.tokens set image_path = null where id = t;
    perform set_config('mesa.sistema', '', true);
    return;
  end if;
  select * into i from public.library_items where id = item;
  if not found or not public.library_item_visible(i) or i.kind = 'mapa' then
    raise exception 'imagem não encontrada' using errcode = 'P0002';
  end if;
  perform set_config('mesa.sistema', '1', true);
  update public.tokens set image_path = 'lib:' || i.path where id = t;
  perform set_config('mesa.sistema', '', true);
end $$;

-- montar: o cavaleiro fica em cima da montaria e os dois andam juntos (o mestre ou quem controla os dois)
create function public.mount_token(rider uuid, mount uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.tokens%rowtype;
  m public.tokens%rowtype;
begin
  select * into r from public.tokens where id = rider for update;
  select * into m from public.tokens where id = mount for update;
  if r.id is null or m.id is null or not public.is_room_member(r.room_id) then raise exception 'token não encontrado' using errcode = 'P0002'; end if;
  if m.kind <> 'montaria' then raise exception 'isso não é uma montaria' using errcode = '22023'; end if;
  if r.kind = 'montaria' or r.map_id <> m.map_id then raise exception 'não dá para montar' using errcode = '22023'; end if;
  if not public.is_room_gm(r.room_id)
     and not coalesce(r.controlled_by = auth.uid() and m.controlled_by = auth.uid() and not r.hidden and not m.hidden, false) then
    raise exception 'sem permissão para montar' using errcode = '42501';
  end if;
  perform set_config('mesa.sistema', '1', true);
  perform set_config('mesa.mover', '1', true);
  update public.tokens set mount_id = m.id, x = m.x, y = m.y where id = r.id;
  perform set_config('mesa.mover', '', true);
  perform set_config('mesa.sistema', '', true);
end $$;

create function public.dismount_token(rider uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.tokens%rowtype;
begin
  select * into r from public.tokens where id = rider for update;
  if r.id is null or not public.is_room_member(r.room_id) then raise exception 'token não encontrado' using errcode = 'P0002'; end if;
  if not public.is_room_gm(r.room_id) and r.controlled_by is distinct from auth.uid() then
    raise exception 'sem permissão' using errcode = '42501';
  end if;
  perform set_config('mesa.sistema', '1', true);
  update public.tokens set mount_id = null where id = r.id;
  perform set_config('mesa.sistema', '', true);
end $$;

-- mover: objeto fixado não anda; cavaleiro e montaria andam juntos (quem estiver em cima vai junto)
create or replace function public.move_token(t uuid, tx float8, ty float8, livre boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  tok public.tokens%rowtype;
  mp public.maps%rowtype;
  gm boolean;
  trajeto extensions.geometry;
  bl extensions.geometry;
  cheios extensions.geometry;
  len float8;
  hit float8;
  raio float8;
  pare float8;
  blocked boolean := false;
  base uuid;
begin
  if tx is null or ty is null or tx <> tx or ty <> ty then raise exception 'posição inválida' using errcode = '22023'; end if;
  select * into tok from public.tokens where id = t for update;
  if not found then raise exception 'token não encontrado' using errcode = 'P0002'; end if;
  gm := public.is_room_gm(tok.room_id);
  if not gm and not coalesce(tok.controlled_by = auth.uid() and not tok.hidden and tok.map_id = public.room_active_map(tok.room_id), false) then
    raise exception 'sem permissão para mover este token' using errcode = '42501';
  end if;
  if tok.pinned then raise exception 'objeto fixado: desafixe para mover' using errcode = '42501'; end if;
  select * into mp from public.maps where id = tok.map_id;
  tx := least(greatest(tx, 0), mp.width);
  ty := least(greatest(ty, 0), mp.height);

  if not (gm and coalesce(livre, false)) then
    trajeto := extensions.st_makeline(extensions.st_makepoint(tok.x, tok.y), extensions.st_makepoint(tx, ty));
    len := extensions.st_length(trajeto);
    if len > 0 then
      bl := public.move_blockers(tok.map_id);
      if bl is not null and extensions.st_intersects(trajeto, bl) then
        select min(extensions.st_linelocatepoint(trajeto, d.geom)) into hit
        from extensions.st_dumppoints(extensions.st_intersection(trajeto, bl)) d
        where extensions.st_distance(d.geom, extensions.st_startpoint(trajeto)) > 0.5;
      end if;
      if hit is null then
        select extensions.st_union(geom) into cheios from public.walls where map_id = tok.map_id and filled and blocks_move;
        if cheios is not null and extensions.st_contains(cheios, extensions.st_endpoint(trajeto))
           and not extensions.st_contains(cheios, extensions.st_startpoint(trajeto)) then
          hit := 1;
        end if;
      end if;
      if hit is not null then
        blocked := true;
        raio := tok.size * coalesce((mp.grid ->> 'size')::float8, 70) / 2;
        pare := greatest(0, hit * len - raio);
        tx := tok.x + (tx - tok.x) * pare / len;
        ty := tok.y + (ty - tok.y) * pare / len;
      end if;
    end if;
  end if;

  -- a montaria de quem anda, se houver, é quem carrega o grupo
  base := coalesce(tok.mount_id, tok.id);
  perform set_config('mesa.mover', '1', true);
  update public.tokens set x = tx, y = ty
   where map_id = tok.map_id and not pinned and (id = base or id = tok.id or mount_id = base);
  perform set_config('mesa.mover', '', true);
  return jsonb_build_object('x', tx, 'y', ty, 'blocked', blocked);
end $$;
revoke execute on function public.move_token(uuid, float8, float8, boolean) from public, anon;
grant execute on function public.move_token(uuid, float8, float8, boolean) to authenticated;

-- ───────────────────────── notas ─────────────────────────
-- visibilidade: 'mestre' (todos os mestres da sala), 'privada' (só o autor), 'todos', 'pessoa' (autor + um participante)
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  map_id uuid references public.maps (id) on delete cascade,
  x float8 check (x is null or x = x),
  y float8 check (y is null or y = y),
  author uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null default '' check (char_length(body) <= 8000),
  visibility text not null default 'privada' check (visibility in ('mestre', 'privada', 'todos', 'pessoa')),
  target uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((visibility = 'pessoa') = (target is not null)),
  check ((x is null) = (y is null) and (x is null or map_id is not null))
);
create index notes_room_idx on public.notes (room_id);

create function public.notes_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.map_id is not null and not exists (select 1 from public.maps where id = new.map_id and room_id = new.room_id) then
    raise exception 'mapa de outra sala' using errcode = '23514';
  end if;
  if new.visibility = 'mestre' and not public.is_room_gm(new.room_id) then
    raise exception 'só o mestre cria nota do mestre' using errcode = '42501';
  end if;
  if new.target is not null and not exists (select 1 from public.room_members where room_id = new.room_id and user_id = new.target) then
    raise exception 'a pessoa precisa participar da sala' using errcode = '23514';
  end if;
  -- jogador só fixa nota no mapa ativo
  if new.map_id is not null and not public.is_room_gm(new.room_id) and new.map_id is distinct from public.room_active_map(new.room_id) then
    raise exception 'só no mapa ativo' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if new.author <> old.author or new.room_id <> old.room_id then raise exception 'autor e sala não mudam' using errcode = '42501'; end if;
  end if;
  new.updated_at = now();
  return new;
end $$;
create trigger notes_guard before insert or update on public.notes for each row execute function public.notes_guard();

alter table public.notes enable row level security;
create policy "notas: quem pode ler" on public.notes for select to authenticated
  using (public.is_room_member(room_id) and (
    author = auth.uid()
    or (visibility = 'mestre' and public.is_room_gm(room_id))
    or (visibility = 'pessoa' and target = auth.uid())
    or (visibility = 'todos' and (map_id is null or public.is_room_gm(room_id) or map_id = public.room_active_map(room_id)))));
create policy "notas: participante escreve as próprias" on public.notes for insert to authenticated
  with check (author = auth.uid() and public.is_room_member(room_id));
create policy "notas: autor edita" on public.notes for update to authenticated
  using (author = auth.uid()) with check (author = auth.uid());
create policy "notas: autor apaga; mestre apaga as públicas e as do mestre" on public.notes for delete to authenticated
  using (author = auth.uid() or (public.is_room_gm(room_id) and visibility in ('todos', 'mestre')));
revoke all on public.notes from anon, authenticated;
grant select on public.notes to authenticated;
grant insert (id, room_id, map_id, x, y, title, body, visibility, target) on public.notes to authenticated;
grant update (map_id, x, y, title, body, visibility, target) on public.notes to authenticated;
grant delete on public.notes to authenticated;

-- ───────────────────────── ADM (co-mestre) ─────────────────────────
-- 'gm' na sala = ADM. Só o dono dá ou tira ADM; o dono é sempre mestre e não pode ser removido.
-- Um ADM tem todos os poderes de mestre na mesa, menos apagar a sala e mexer nos papéis.
create or replace function public.set_member_role(r uuid, member uuid, new_role public.room_role) returns void
language plpgsql security definer set search_path = '' as $$
declare dono uuid;
begin
  select owner into dono from public.rooms where id = r;
  if dono is null or dono <> auth.uid() then raise exception 'só o dono da sala dá ou tira ADM' using errcode = '42501'; end if;
  if member = dono and new_role <> 'gm' then
    raise exception 'o dono da sala é sempre mestre' using errcode = '42501';
  end if;
  update public.room_members set role = new_role where room_id = r and user_id = member;
  if not found then raise exception 'participante não encontrado' using errcode = 'P0002'; end if;
end $$;

-- o dono recupera o controle: volta a ser mestre se, por algum motivo, perdeu o papel
create function public.reclaim_room(r uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.rooms where id = r and owner = auth.uid()) then
    raise exception 'só o dono' using errcode = '42501';
  end if;
  insert into public.room_members (room_id, user_id, role) values (r, auth.uid(), 'gm')
  on conflict (room_id, user_id) do update set role = 'gm';
end $$;

-- ADM não remove outro ADM (só o dono); continua podendo remover jogadores
drop policy "membros: sair ou mestre remove (nunca o dono)" on public.room_members;
create policy "membros: sair; dono remove qualquer um; ADM remove jogadores" on public.room_members for delete to authenticated
  using (user_id <> (select owner from public.rooms where id = room_id)
         and (user_id = auth.uid()
              or (select owner from public.rooms where id = room_id) = auth.uid()
              or (public.is_room_gm(room_id) and role = 'player')));

-- ───────────────────────── permissões das funções ─────────────────────────
revoke execute on function public.library_items_guard(), public.library_item_visible(public.library_items),
  public.token_image_ok(text), public.notes_guard() from public, anon, authenticated;
revoke execute on function public.token_set_image(uuid, uuid), public.mount_token(uuid, uuid), public.dismount_token(uuid),
  public.reclaim_room(uuid) from public, anon;
grant execute on function public.token_set_image(uuid, uuid), public.mount_token(uuid, uuid), public.dismount_token(uuid),
  public.reclaim_room(uuid) to authenticated;

alter publication supabase_realtime add table public.notes;
