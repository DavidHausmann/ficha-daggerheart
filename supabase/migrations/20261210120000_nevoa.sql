-- Etapa 4a — névoa e entrega protegida do mapa.
-- A máscara da névoa (imagem em tons de cinza, branco = revelado) fica no bucket privado e só o mestre a lê.
-- Ao salvar, o navegador do mestre manda ao banco:
--   tiles: para cada tile de cada nível, "f" (todo revelado → o jogador recebe o original) ou o hash da máscara
--          sob ele (borda → o jogador recebe a versão já recortada j/<nível>/<tx>_<ty>-<hash>.webp). Tile ausente = oculto.
--   runs:  blocos revelados ([linha, coluna inicial, coluna final], em blocos de `block` px) → geometria `revealed`.
-- Jogadores só recebem tiles, tokens, portas e paredes da área revelada (tokens e portas pelas regras do banco,
-- paredes recortadas por player_walls()). Mudanças relevantes são avisadas pelo próprio banco no canal da sala.

create function public.fog_tiles_ok(t jsonb) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select jsonb_typeof(t) = 'object' and not exists (
    select 1 from jsonb_each(t) e
    where e.key !~ '^[0-7]/[0-9]{1,4}_[0-9]{1,4}$'
       or case when jsonb_typeof(e.value) = 'string' then (e.value #>> '{}') !~ '^(f|[0-9a-f]{16})$' else true end)
$$;

create function public.fog_runs_ok(r jsonb) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select case when jsonb_typeof(r) = 'array' then
    jsonb_array_length(r) <= 20000 and not exists (
      select 1 from jsonb_array_elements(r) e
      where case when jsonb_typeof(e) <> 'array' then true
                 when jsonb_array_length(e) <> 3 then true
                 when not ((e ->> 0) ~ '^[0-9]{1,4}$' and (e ->> 1) ~ '^[0-9]{1,4}$' and (e ->> 2) ~ '^[0-9]{1,4}$') then true
                 else (e ->> 1)::int > (e ->> 2)::int end)
  else false end
$$;

-- blocos revelados → (multi)polígono em px do mapa; nada revelado → null
create function public.runs_to_geom(r jsonb, b int) returns extensions.geometry
language sql immutable parallel safe set search_path = '' as $$
  select extensions.st_unaryunion(extensions.st_collect(extensions.st_makeenvelope(
    (e ->> 1)::int * b, (e ->> 0)::int * b, ((e ->> 2)::int + 1) * b, ((e ->> 0)::int + 1) * b)))
  from jsonb_array_elements(r) e
$$;

create table public.fog (
  map_id uuid primary key references public.maps (id) on delete cascade,
  room_id uuid not null references public.rooms (id) on delete cascade,
  enabled boolean not null default false,
  mask_path text,
  tiles jsonb not null default '{}'::jsonb check (public.fog_tiles_ok(tiles)),
  runs jsonb not null default '[]'::jsonb check (public.fog_runs_ok(runs)),
  block int not null default 32 check (block between 4 and 512),
  revealed extensions.geometry generated always as (public.runs_to_geom(runs, block)) stored,
  version int not null default 0,
  updated_at timestamptz not null default now(),
  check (mask_path is null or (mask_path like room_id::text || '/' || map_id::text || '/nevoa/%' and mask_path !~ '\.\.'))
);
create index fog_revealed_idx on public.fog using gist (revealed);

create function public.fog_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.maps where id = new.map_id and room_id = new.room_id) then
    raise exception 'mapa de outra sala' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' then
    if (new.map_id, new.room_id) is distinct from (old.map_id, old.room_id) then
      raise exception 'névoa não muda de mapa' using errcode = '23514';
    end if;
    new.version = old.version + 1;
  else
    new.version = 1;
  end if;
  new.updated_at = now();
  return new;
end $$;
create trigger fog_guard before insert or update on public.fog for each row execute function public.fog_guard();

-- ───────────────────────── visibilidade ─────────────────────────
-- o ponto está à vista dos jogadores? (sem névoa ligada: sim)
create function public.fog_visible(m uuid, x float8, y float8) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when not public.is_room_member((select mp.room_id from public.maps mp where mp.id = m)) then false
    else coalesce((
      select not f.enabled or coalesce(extensions.st_intersects(f.revealed, extensions.st_makepoint(x, y)), false)
      from public.fog f where f.map_id = m), true) end
$$;

-- área em que o jogador recebe paredes e portas: revelado + uma célula de margem. null = sem névoa (tudo)
create function public.fog_area(m uuid) returns extensions.geometry
language sql stable security definer set search_path = '' as $$
  select coalesce(extensions.st_buffer(f.revealed, coalesce((mp.grid ->> 'size')::float8, 70)),
                  extensions.st_geomfromtext('POLYGON EMPTY'))
  from public.fog f join public.maps mp on mp.id = f.map_id
  where f.map_id = m and f.enabled
$$;

create function public.fog_sees(m uuid, g extensions.geometry) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when not public.is_room_member((select mp.room_id from public.maps mp where mp.id = m)) then false
              when a is null then true else extensions.st_intersects(a, g) end
  from (select public.fog_area(m) as a) s
$$;

-- tokens: o jogador vê os visíveis do mapa ativo que estão fora da névoa (os seus, sempre)
drop policy "tokens: mestre vê todos, jogador os visíveis do mapa ativo" on public.tokens;
create policy "tokens: mestre vê todos; jogador os visíveis do mapa ativo fora da névoa" on public.tokens for select to authenticated
  using (public.is_room_gm(room_id)
         or (public.is_room_member(room_id) and not hidden and map_id = public.room_active_map(room_id)
             and (controlled_by = auth.uid() or public.fog_visible(map_id, x, y))));

-- paredes: só o mestre lê a tabela; jogadores recebem recortes por player_walls()
drop policy "paredes: mestre vê todas, jogador as do mapa ativo" on public.walls;
create policy "paredes: só o mestre lê direto" on public.walls for select to authenticated
  using (public.is_room_gm(room_id));

-- portas: jogador recebe as do mapa ativo perto da área revelada
drop policy "portas: mestre vê todas, jogador as do mapa ativo" on public.doors;
create policy "portas: mestre vê todas; jogador as do mapa ativo perto da área revelada" on public.doors for select to authenticated
  using (public.is_room_gm(room_id)
         or (public.is_room_member(room_id) and map_id = public.room_active_map(room_id)
             and public.fog_sees(map_id, public.pts_to_geom(points, false))));

-- paredes para o jogador: só os trechos dentro da área revelada (com margem), para não entregar a planta do resto
create function public.player_walls(m uuid)
returns table (id text, kind text, points jsonb, closed boolean, filled boolean, blocks_move boolean, blocks_light boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  r uuid;
  area extensions.geometry;
begin
  select mp.room_id into r from public.maps mp where mp.id = m;
  if r is null or not public.is_room_member(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  if public.is_room_gm(r) then
    return query select w.id::text, w.kind, w.points, w.closed, w.filled, w.blocks_move, w.blocks_light
      from public.walls w where w.map_id = m;
    return;
  end if;
  if m is distinct from public.room_active_map(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  area := public.fog_area(m);
  if area is null then
    return query select w.id::text, w.kind, w.points, w.closed, w.filled, w.blocks_move, w.blocks_light
      from public.walls w where w.map_id = m;
    return;
  end if;
  return query
  with c as (
    select w.id as wid, w.kind as wkind, w.blocks_move as bm, w.blocks_light as bli,
           extensions.st_intersection(
             case when w.filled or extensions.st_dimension(w.geom) < 2 then w.geom else extensions.st_boundary(w.geom) end, area) as g
    from public.walls w
    where w.map_id = m and extensions.st_intersects(w.geom, area)
  ), d as (
    select c.wid, c.wkind, c.bm, c.bli, x.path as dpath, x.geom as dg
    from c, lateral extensions.st_dump(c.g) x
  ), e as (
    select d.*, extensions.st_geometrytype(d.dg) as tipo,
           case when extensions.st_geometrytype(d.dg) = 'ST_Polygon' then extensions.st_exteriorring(d.dg) else d.dg end as linha
    from d
    where extensions.st_geometrytype(d.dg) in ('ST_Polygon', 'ST_LineString')
  )
  select e.wid::text || ':' || array_to_string(e.dpath, '.'),
         e.wkind,
         (select jsonb_agg(jsonb_build_array(round(extensions.st_x(p.geom)::numeric, 2), round(extensions.st_y(p.geom)::numeric, 2)) order by p.path)
            from extensions.st_dumppoints(e.linha) p
            where e.tipo <> 'ST_Polygon' or p.path[1] < extensions.st_npoints(e.linha)),
         e.tipo = 'ST_Polygon', e.tipo = 'ST_Polygon', e.bm, e.bli
  from e
  where extensions.st_npoints(e.linha) >= 2;
end $$;

-- névoa vista pelo jogador: só a forma da área revelada (que ele já vê pelos tiles)
create function public.player_fog(m uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r uuid;
  f public.fog%rowtype;
begin
  select mp.room_id into r from public.maps mp where mp.id = m;
  if r is null or not public.is_room_member(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  if not public.is_room_gm(r) and m is distinct from public.room_active_map(r) then
    raise exception 'mapa não encontrado' using errcode = 'P0002';
  end if;
  select * into f from public.fog where map_id = m;
  if not found or not f.enabled then return jsonb_build_object('enabled', false); end if;
  return jsonb_build_object('enabled', true, 'block', f.block, 'runs', f.runs, 'version', f.version);
end $$;

-- tiles que o usuário pode receber num nível. Mestre ou sem névoa: todos (originais).
create function public.player_tiles(m uuid, lvl int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r uuid;
  f public.fog%rowtype;
begin
  select mp.room_id into r from public.maps mp where mp.id = m;
  if r is null or not public.is_room_member(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  if public.is_room_gm(r) then return jsonb_build_object('todos', true); end if;
  if m is distinct from public.room_active_map(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  select * into f from public.fog where map_id = m;
  if not found or not f.enabled then return jsonb_build_object('todos', true); end if;
  return jsonb_build_object('todos', false, 'tiles', coalesce(
    (select jsonb_object_agg(e.key, e.value) from jsonb_each(f.tiles) e where split_part(e.key, '/', 1) = lvl::text),
    '{}'::jsonb));
end $$;

-- ───────────────────────── avisos no canal da sala ─────────────────────────
create function public.fog_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform realtime.send(jsonb_build_object('map_id', old.map_id), 'nevoa-alterada', 'sala:' || old.room_id::text, true);
  else
    perform realtime.send(jsonb_build_object('map_id', new.map_id, 'version', new.version), 'nevoa-alterada', 'sala:' || new.room_id::text, true);
  end if;
  return null;
end $$;
create trigger fog_notify after insert or update or delete on public.fog for each row execute function public.fog_notify();

create function public.walls_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform realtime.send(jsonb_build_object('map_id', old.map_id), 'paredes-alteradas', 'sala:' || old.room_id::text, true);
  else
    perform realtime.send(jsonb_build_object('map_id', new.map_id), 'paredes-alteradas', 'sala:' || new.room_id::text, true);
  end if;
  return null;
end $$;
create trigger walls_notify after insert or update or delete on public.walls for each row execute function public.walls_notify();

-- token entrou ou saiu da névoa (ou foi ocultado/reexibido): jogadores recarregam a lista
create function public.tokens_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.map_id is distinct from old.map_id or new.hidden is distinct from old.hidden
     or public.fog_visible(old.map_id, old.x, old.y) is distinct from public.fog_visible(new.map_id, new.x, new.y) then
    perform realtime.send(jsonb_build_object('map_id', new.map_id), 'tokens-recarregar', 'sala:' || new.room_id::text, true);
  end if;
  return null;
end $$;
create trigger tokens_notify after update on public.tokens for each row execute function public.tokens_notify();

-- ───────────────────────── RLS e permissões ─────────────────────────
alter table public.fog enable row level security;
create policy "névoa: mestre lê" on public.fog for select to authenticated using (public.is_room_gm(room_id));
create policy "névoa: mestre cria" on public.fog for insert to authenticated with check (public.is_room_gm(room_id));
create policy "névoa: mestre edita" on public.fog for update to authenticated
  using (public.is_room_gm(room_id)) with check (public.is_room_gm(room_id));
create policy "névoa: mestre apaga" on public.fog for delete to authenticated using (public.is_room_gm(room_id));

revoke all on public.fog from anon, authenticated;
grant select (map_id, room_id, enabled, mask_path, tiles, runs, block, version, updated_at) on public.fog to authenticated;
grant insert (map_id, room_id, enabled, mask_path, tiles, runs, block) on public.fog to authenticated;
grant update (enabled, mask_path, tiles, runs, block) on public.fog to authenticated;
grant delete on public.fog to authenticated;

revoke execute on function public.fog_tiles_ok(jsonb), public.fog_runs_ok(jsonb), public.runs_to_geom(jsonb, int),
  public.fog_guard(), public.fog_visible(uuid, float8, float8), public.fog_area(uuid), public.fog_sees(uuid, extensions.geometry),
  public.player_walls(uuid), public.player_fog(uuid), public.player_tiles(uuid, int),
  public.fog_notify(), public.walls_notify(), public.tokens_notify() from public, anon;
grant execute on function public.fog_tiles_ok(jsonb), public.fog_runs_ok(jsonb), public.runs_to_geom(jsonb, int),
  public.fog_visible(uuid, float8, float8), public.fog_sees(uuid, extensions.geometry),
  public.player_walls(uuid), public.player_fog(uuid), public.player_tiles(uuid, int) to authenticated;
