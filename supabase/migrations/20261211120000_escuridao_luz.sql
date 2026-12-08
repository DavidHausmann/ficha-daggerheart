-- Etapa 4b — escuridão, visão e luz, calculadas no servidor.
-- Com a escuridão ligada num mapa, cada jogador vê só o que os SEUS tokens enxergam:
--   visão atual = ∪ tokens [ linha de visão do token ∩ ( círculo da visão no escuro do token ∪ áreas iluminadas ) ]
--   áreas iluminadas = ∪ luzes do mapa e dos tokens (radial ou focal), cada uma recortada pelas paredes
-- Linha de visão e luz são calculadas por lançamento de raios contra paredes que bloqueiam luz e portas fechadas.
-- A região explorada (tudo o que ele já viu) acumula: o mapa dali continua visível, escurecido.
-- O jogador recebe: tiles da região explorada (os da borda, recortados pelo servidor); tokens só da visão atual;
-- paredes e portas só perto da região explorada. Tudo recalculado no banco quando algo que afeta a visão muda.

alter table public.maps add column darkness boolean not null default false;
grant update (darkness) on public.maps to authenticated;

-- visão e luz do token, em células da grade
alter table public.tokens
  add column vision numeric not null default 0 check (vision between 0 and 100),
  add column light numeric not null default 0 check (light between 0 and 100),
  add column light_angle numeric not null default 360 check (light_angle between 1 and 360),
  add column light_dir numeric not null default 0 check (light_dir between -360 and 360);
grant insert (vision, light, light_angle, light_dir) on public.tokens to authenticated;
grant update (vision, light, light_angle, light_dir) on public.tokens to authenticated;

-- jogador continua só podendo mudar x/y (por move_token); visão e luz são do mestre
create or replace function public.tokens_guard() returns trigger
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
    if (new.name, new.size, new.color, new.image_path, new.controlled_by, new.hidden, new.map_id, new.room_id,
        new.vision, new.light, new.light_angle, new.light_dir)
       is distinct from (old.name, old.size, old.color, old.image_path, old.controlled_by, old.hidden, old.map_id, old.room_id,
        old.vision, old.light, old.light_angle, old.light_dir) then
      raise exception 'apenas o mestre' using errcode = '42501';
    end if;
    if (new.x, new.y) is distinct from (old.x, old.y) and coalesce(current_setting('mesa.mover', true), '') <> '1' then
      raise exception 'movimento só pela mesa (move_token)' using errcode = '42501';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;

-- ───────────────────────── luzes do mapa ─────────────────────────
create table public.lights (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  map_id uuid not null references public.maps (id) on delete cascade,
  x float8 not null check (abs(x) <= 100000),
  y float8 not null check (abs(y) <= 100000),
  radius numeric not null default 4 check (radius between 0.5 and 100),
  angle numeric not null default 360 check (angle between 1 and 360),
  direction numeric not null default 0 check (direction between -360 and 360),
  color text not null default '#ffd27a' check (color ~ '^#[0-9a-fA-F]{6}$'),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
create index lights_map_idx on public.lights (map_id);
create trigger lights_guard before insert or update on public.lights
  for each row execute function public.guard_map_room();

alter table public.lights enable row level security;
create policy "luzes: só o mestre lê" on public.lights for select to authenticated using (public.is_room_gm(room_id));
create policy "luzes: mestre cria" on public.lights for insert to authenticated with check (public.is_room_gm(room_id));
create policy "luzes: mestre edita" on public.lights for update to authenticated
  using (public.is_room_gm(room_id)) with check (public.is_room_gm(room_id));
create policy "luzes: mestre apaga" on public.lights for delete to authenticated using (public.is_room_gm(room_id));
revoke all on public.lights from anon, authenticated;
grant select, delete on public.lights to authenticated;
grant insert (id, room_id, map_id, x, y, radius, angle, direction, color, enabled) on public.lights to authenticated;
grant update (x, y, radius, angle, direction, color, enabled) on public.lights to authenticated;
alter publication supabase_realtime add table public.lights;

-- ───────────────────────── regiões visíveis ─────────────────────────
create table public.visibility_regions (
  map_id uuid not null references public.maps (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  room_id uuid not null references public.rooms (id) on delete cascade,
  current extensions.geometry not null,
  explored extensions.geometry not null,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  primary key (map_id, user_id)
);
create index visibility_current_idx on public.visibility_regions using gist (current);
alter table public.visibility_regions enable row level security;
-- ninguém lê direto: o jogador recebe a própria visão por my_vision()
revoke all on public.visibility_regions from anon, authenticated;

-- ───────────────────────── geometria da visão ─────────────────────────
-- linhas que bloqueiam luz: paredes com blocks_light (menos o vão das portas abertas) + portas fechadas
create function public.light_blockers(m uuid) returns extensions.geometry
language sql stable security definer set search_path = '' as $$
  with od as (
    select extensions.st_union(extensions.st_buffer(geom, 0.75)) as g from public.doors where map_id = m and open
  ), w as (
    select case when extensions.st_dimension(geom) = 2 then extensions.st_boundary(geom) else geom end as b
    from public.walls where map_id = m and blocks_light
  ), linhas as (
    select case when od.g is null then w.b else extensions.st_difference(w.b, od.g) end as g from w cross join od
    union all
    select geom from public.doors where map_id = m and not open
  )
  select extensions.st_collect(g) from linhas where not extensions.st_isempty(g)
$$;

-- polígono visível a partir de (px, py) até o raio r, recortado pelos bloqueios (lançamento de raios)
create function public.vis_poly(bl extensions.geometry, px float8, py float8, r float8) returns extensions.geometry
language plpgsql immutable parallel safe set search_path = '' as $$
declare
  p extensions.geometry := extensions.st_makepoint(px, py);
  segs extensions.geometry;
  res extensions.geometry;
begin
  if r <= 0 then return null; end if;
  if bl is not null then
    segs := extensions.st_clipbybox2d(bl, extensions.st_makeenvelope(px - r - 1, py - r - 1, px + r + 1, py + r + 1));
    if extensions.st_isempty(segs) then segs := null; end if;
  end if;
  with ang as (
    select (2 * pi() * i / 96)::float8 as a from generate_series(0, 95) i
    union
    select atan2(extensions.st_y(d.geom) - py, extensions.st_x(d.geom) - px) + e
    from extensions.st_dumppoints(segs) d, (values (-0.0004::float8), (0), (0.0004)) v(e)
    where segs is not null
      and (extensions.st_x(d.geom) - px) ^ 2 + (extensions.st_y(d.geom) - py) ^ 2 between 0.25 and r * r
  ), raios as (
    select atan2(sin(a), cos(a)) as a, extensions.st_makeline(p, extensions.st_makepoint(px + r * cos(a), py + r * sin(a))) as l
    from ang
  ), alcance as (
    select a, coalesce((
      select min(extensions.st_distance(p, d.geom))
      from extensions.st_dumppoints(extensions.st_intersection(l, segs)) d
      where segs is not null and extensions.st_intersects(l, segs) and extensions.st_distance(p, d.geom) > 0.5), r) as d
    from raios
  ), pts as (
    select array_agg(extensions.st_makepoint(px + d * cos(a), py + d * sin(a)) order by a) as arr from alcance
  )
  select extensions.st_makevalid(extensions.st_makepolygon(extensions.st_makeline(arr || arr[1]))) into res from pts;
  return res;
end $$;

-- luz radial (angle = 360) ou focal (setor de `angle` graus apontando para `dir`)
create function public.light_poly(bl extensions.geometry, px float8, py float8, r float8, angle float8, dir float8)
returns extensions.geometry
language plpgsql immutable parallel safe set search_path = '' as $$
declare
  v extensions.geometry := public.vis_poly(bl, px, py, r);
  setor extensions.geometry;
  a0 float8; a1 float8;
begin
  if v is null or angle >= 360 then return v; end if;
  a0 := radians(dir - angle / 2); a1 := radians(dir + angle / 2);
  select extensions.st_makepolygon(extensions.st_makeline(
           array[extensions.st_makepoint(px, py)]
           || array_agg(extensions.st_makepoint(px + (r + 2) * cos(a0 + (a1 - a0) * i / 24), py + (r + 2) * sin(a0 + (a1 - a0) * i / 24)) order by i)
           || array[extensions.st_makepoint(px, py)]))
    into setor from generate_series(0, 24) i;
  return extensions.st_intersection(v, setor);
end $$;

-- recalcula a visão de um jogador (u) ou de todos que têm tokens/regiões no mapa; avisa cada um no canal
create function public.recalc_vision(m uuid, u uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  mp public.maps%rowtype;
  bl extensions.geometry;
  lit extensions.geometry;
  cur extensions.geometry;
  cell float8;
  diag float8;
  vazio extensions.geometry := extensions.st_geomfromtext('POLYGON EMPTY');
  q record;
begin
  select * into mp from public.maps where id = m;
  if not found or not mp.darkness then return; end if;
  cell := coalesce((mp.grid ->> 'size')::float8, 70);
  diag := sqrt(mp.width ^ 2 + mp.height ^ 2) + 2;
  bl := public.light_blockers(m);
  select extensions.st_union(g) into lit from (
    select public.light_poly(bl, l.x, l.y, l.radius * cell, l.angle, l.direction) as g
    from public.lights l where l.map_id = m and l.enabled
    union all
    select public.light_poly(bl, t.x, t.y, t.light * cell, t.light_angle, t.light_dir)
    from public.tokens t where t.map_id = m and t.light > 0 and not t.hidden
  ) s where g is not null;

  for q in
    select uid from (
      select controlled_by as uid from public.tokens where map_id = m and controlled_by is not null
      union select user_id from public.visibility_regions where map_id = m
    ) x where u is null or uid = u
  loop
    select extensions.st_union(extensions.st_intersection(
             public.vis_poly(bl, t.x, t.y, diag),
             case when lit is null then extensions.st_buffer(extensions.st_makepoint(t.x, t.y), greatest(t.vision * cell, t.size * cell / 2), 24)
                  else extensions.st_union(extensions.st_buffer(extensions.st_makepoint(t.x, t.y), greatest(t.vision * cell, t.size * cell / 2), 24), lit) end))
      into cur
    from public.tokens t where t.map_id = m and t.controlled_by = q.uid and not t.hidden;
    cur := coalesce(extensions.st_makevalid(extensions.st_snaptogrid(cur, 0.5)), vazio);
    insert into public.visibility_regions as v (map_id, user_id, room_id, current, explored)
    values (m, q.uid, mp.room_id, cur, cur)
    on conflict (map_id, user_id) do update
      set current = excluded.current,
          explored = extensions.st_makevalid(extensions.st_snaptogrid(extensions.st_simplifypreservetopology(
                       extensions.st_union(v.explored, excluded.current), 0.5), 0.5)),
          version = v.version + 1, updated_at = now();
    perform realtime.send(jsonb_build_object('map_id', m, 'user_id', q.uid), 'visao-alterada', 'sala:' || mp.room_id::text, true);
  end loop;
end $$;

-- ───────────────────────── o que o jogador pode ver ─────────────────────────
-- ponto visível para quem pergunta: fora da névoa e, com escuridão, dentro da visão atual dele
create function public.sees_point(m uuid, x float8, y float8) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.fog_visible(m, x, y) and (
    not coalesce((select mp.darkness from public.maps mp where mp.id = m), false)
    or coalesce((select extensions.st_intersects(v.current, extensions.st_makepoint(x, y))
                 from public.visibility_regions v where v.map_id = m and v.user_id = auth.uid()), false))
$$;

-- área em que o jogador recebe paredes e portas: (revelado pela névoa ∩ explorado no escuro) + uma célula. null = tudo
create or replace function public.fog_area(m uuid) returns extensions.geometry
language plpgsql stable security definer set search_path = '' as $$
declare
  mp public.maps%rowtype;
  f public.fog%rowtype;
  base extensions.geometry;
  exp extensions.geometry;
  vazio extensions.geometry := extensions.st_geomfromtext('POLYGON EMPTY');
begin
  select * into mp from public.maps where id = m;
  if not found then return vazio; end if;
  select * into f from public.fog where map_id = m and enabled;
  if f.map_id is null and not mp.darkness then return null; end if;
  if f.map_id is not null then base := coalesce(f.revealed, vazio); end if;
  if mp.darkness then
    select explored into exp from public.visibility_regions where map_id = m and user_id = auth.uid();
    exp := coalesce(exp, vazio);
    base := case when base is null then exp else extensions.st_intersection(base, exp) end;
  end if;
  if extensions.st_isempty(base) then return vazio; end if;
  return extensions.st_buffer(base, coalesce((mp.grid ->> 'size')::float8, 70));
end $$;

drop policy "tokens: mestre vê todos; jogador os visíveis do mapa ativo fora da névoa" on public.tokens;
create policy "tokens: mestre vê todos; jogador os visíveis do mapa ativo que ele enxerga" on public.tokens for select to authenticated
  using (public.is_room_gm(room_id)
         or (public.is_room_member(room_id) and not hidden and map_id = public.room_active_map(room_id)
             and (controlled_by = auth.uid() or public.sees_point(map_id, x, y))));

-- a própria visão (para o jogador escurecer a tela): visão atual e região explorada, em GeoJSON
create function public.my_vision(m uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r uuid;
  dark boolean;
  v public.visibility_regions%rowtype;
begin
  select mp.room_id, mp.darkness into r, dark from public.maps mp where mp.id = m;
  if r is null or not public.is_room_member(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  if not dark then return jsonb_build_object('dark', false); end if;
  select * into v from public.visibility_regions where map_id = m and user_id = auth.uid();
  if not found then return jsonb_build_object('dark', true, 'version', 0); end if;
  return jsonb_build_object('dark', true, 'version', v.version,
    'current', extensions.st_asgeojson(v.current, 1)::jsonb, 'explored', extensions.st_asgeojson(v.explored, 1)::jsonb);
end $$;

-- tiles: com escuridão, só os que tocam a região explorada; os da borda vêm marcados "m:" (recorte no servidor)
create or replace function public.player_tiles(m uuid, lvl int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  mp public.maps%rowtype;
  f public.fog%rowtype;
  exp extensions.geometry;
  out jsonb := '{}'::jsonb;
  tam float8; cols int; rows int; marca text; env extensions.geometry;
begin
  select * into mp from public.maps where id = m;
  if not found or not public.is_room_member(mp.room_id) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  if public.is_room_gm(mp.room_id) then return jsonb_build_object('todos', true); end if;
  if m is distinct from public.room_active_map(mp.room_id) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  select * into f from public.fog where map_id = m and enabled;
  if not mp.darkness then
    if f.map_id is null then return jsonb_build_object('todos', true); end if;
    return jsonb_build_object('todos', false, 'tiles', coalesce(
      (select jsonb_object_agg(e.key, e.value) from jsonb_each(f.tiles) e where split_part(e.key, '/', 1) = lvl::text), '{}'::jsonb));
  end if;
  select explored into exp from public.visibility_regions where map_id = m and user_id = auth.uid();
  if exp is null or extensions.st_isempty(exp) then return jsonb_build_object('todos', false, 'tiles', '{}'::jsonb); end if;
  tam := mp.tile_size * 2 ^ lvl;
  cols := ceil(ceil(mp.width / 2 ^ lvl) / mp.tile_size);
  rows := ceil(ceil(mp.height / 2 ^ lvl) / mp.tile_size);
  for ty in 0 .. rows - 1 loop
    for tx in 0 .. cols - 1 loop
      marca := case when f.map_id is null then 'f' else f.tiles ->> (lvl || '/' || tx || '_' || ty) end;
      continue when marca is null;
      env := extensions.st_makeenvelope(tx * tam, ty * tam, least((tx + 1) * tam, mp.width), least((ty + 1) * tam, mp.height));
      continue when not extensions.st_intersects(exp, env);
      if not extensions.st_covers(exp, env) then marca := 'm:' || marca; end if;
      out := out || jsonb_build_object(lvl || '/' || tx || '_' || ty, marca);
    end loop;
  end loop;
  return jsonb_build_object('todos', false, 'tiles', out);
end $$;

-- dados para recortar um tile de borda da visão: de qual arquivo e qual parte fica visível (em px do tile)
create function public.player_tile_cut(m uuid, lvl int, tx int, ty int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  mp public.maps%rowtype;
  marca text;
  exp extensions.geometry;
  tam float8; env extensions.geometry; parte extensions.geometry;
begin
  select * into mp from public.maps where id = m;
  if not found or not public.is_room_member(mp.room_id) or public.is_room_gm(mp.room_id)
     or m is distinct from public.room_active_map(mp.room_id) or not mp.darkness then
    raise exception 'tile não liberado' using errcode = '42501';
  end if;
  marca := public.player_tiles(m, lvl) -> 'tiles' ->> (lvl || '/' || tx || '_' || ty);
  if marca is null or marca not like 'm:%' then raise exception 'tile não liberado' using errcode = '42501'; end if;
  select explored into exp from public.visibility_regions where map_id = m and user_id = auth.uid();
  tam := mp.tile_size * 2 ^ lvl;
  env := extensions.st_makeenvelope(tx * tam, ty * tam, least((tx + 1) * tam, mp.width), least((ty + 1) * tam, mp.height));
  parte := extensions.st_scale(extensions.st_translate(extensions.st_intersection(exp, env), -tx * tam, -ty * tam), 1 / 2 ^ lvl, 1 / 2 ^ lvl);
  return jsonb_build_object('room', mp.room_id, 'fonte', substr(marca, 3), 'parte', extensions.st_asgeojson(parte, 2)::jsonb);
end $$;

-- mestre: esquecer o que os jogadores já exploraram neste mapa
create function public.forget_exploration(m uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  select room_id into r from public.maps where id = m;
  if r is null or not public.is_room_gm(r) then raise exception 'apenas o mestre' using errcode = '42501'; end if;
  delete from public.visibility_regions where map_id = m;
  perform public.recalc_vision(m);
  perform realtime.send(jsonb_build_object('map_id', m), 'visao-alterada', 'sala:' || r::text, true);
end $$;

-- ───────────────────────── gatilhos de recálculo ─────────────────────────
create function public.vision_on_token() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  mid uuid;
  rid uuid;
  dark boolean;
  todos boolean;
begin
  if tg_op = 'DELETE' then mid := old.map_id; rid := old.room_id; else mid := new.map_id; rid := new.room_id; end if;
  select darkness into dark from public.maps where id = mid;
  if not coalesce(dark, false) then return null; end if;
  if tg_op = 'UPDATE' and (new.x, new.y, new.vision, new.light, new.light_angle, new.light_dir, new.hidden, new.controlled_by, new.size, new.map_id)
       is not distinct from (old.x, old.y, old.vision, old.light, old.light_angle, old.light_dir, old.hidden, old.controlled_by, old.size, old.map_id) then
    return null;
  end if;
  -- token com luz muda a visão de todos; sem luz, só a de quem o controla
  todos := coalesce(tg_op <> 'INSERT' and old.light > 0, false) or coalesce(tg_op <> 'DELETE' and new.light > 0, false);
  if todos then
    perform public.recalc_vision(mid);
  else
    if tg_op <> 'INSERT' and old.controlled_by is not null then perform public.recalc_vision(old.map_id, old.controlled_by); end if;
    if tg_op <> 'DELETE' and new.controlled_by is not null and (tg_op = 'INSERT' or new.controlled_by is distinct from old.controlled_by or new.map_id is distinct from old.map_id) then
      perform public.recalc_vision(new.map_id, new.controlled_by);
    end if;
  end if;
  -- com escuridão, qualquer movimento pode tirar ou pôr um token na visão de alguém
  perform realtime.send(jsonb_build_object('map_id', mid), 'tokens-recarregar', 'sala:' || rid::text, true);
  return null;
end $$;
create trigger vision_on_token after insert or update or delete on public.tokens for each row execute function public.vision_on_token();

create function public.vision_on_map_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m uuid := case when tg_op = 'DELETE' then old.map_id else new.map_id end;
begin
  if exists (select 1 from public.maps where id = m and darkness) then perform public.recalc_vision(m); end if;
  return null;
end $$;
create trigger vision_on_door after insert or update or delete on public.doors for each row execute function public.vision_on_map_change();
create trigger vision_on_wall after insert or update or delete on public.walls for each row execute function public.vision_on_map_change();
create trigger vision_on_light after insert or update or delete on public.lights for each row execute function public.vision_on_map_change();

create function public.vision_on_darkness() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.darkness and not old.darkness then perform public.recalc_vision(new.id); end if;
  perform realtime.send(jsonb_build_object('map_id', new.id), 'visao-alterada', 'sala:' || new.room_id::text, true);
  return null;
end $$;
create trigger vision_on_darkness after update of darkness on public.maps for each row
  when (new.darkness is distinct from old.darkness) execute function public.vision_on_darkness();

-- ───────────────────────── permissões ─────────────────────────
revoke execute on function public.light_blockers(uuid), public.vis_poly(extensions.geometry, float8, float8, float8),
  public.light_poly(extensions.geometry, float8, float8, float8, float8, float8), public.recalc_vision(uuid, uuid),
  public.sees_point(uuid, float8, float8), public.my_vision(uuid), public.player_tile_cut(uuid, int, int, int),
  public.forget_exploration(uuid), public.vision_on_token(), public.vision_on_map_change(), public.vision_on_darkness()
  from public, anon;
grant execute on function public.sees_point(uuid, float8, float8), public.my_vision(uuid),
  public.player_tile_cut(uuid, int, int, int), public.forget_exploration(uuid) to authenticated;
