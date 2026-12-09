-- Patch 10 / correções da seção 1 — luz através da névoa, exploração em células e menos recálculos.
--
-- Decisão do usuário (09/12/2026): dentro da área iluminada, a luz abre a névoa pintada pelo mestre só onde um
-- token do jogador tem linha de visão (paredes e portas fechadas continuam bloqueando). O que a luz revelou entra
-- na memória daquele jogador. A visão própria do token, sem luz, continua respeitando a névoa.
--
-- Memória de exploração: em vez de guardar a soma de círculos, guarda as CÉLULAS da grade tocadas pela visão,
-- recortadas pela linha de visão (a parte de uma célula atrás de uma parede continua oculta). Continua por jogador.
--
-- Desempenho: paredes, portas e luzes recalculam a visão uma vez por comando (não uma vez por linha).

alter table public.visibility_regions
  add column lit_current extensions.geometry not null default extensions.st_geomfromtext('POLYGON EMPTY'),
  add column lit_explored extensions.geometry not null default extensions.st_geomfromtext('POLYGON EMPTY');

-- visão mínima: o padrão passa a ser 1 célula além da borda do token (antes: só o próprio token)
alter table public.tokens alter column vision set default 1;

-- ───────────────────────── auxiliares ─────────────────────────
create function public.geo_uniao(a extensions.geometry, b extensions.geometry) returns extensions.geometry
language sql immutable parallel safe set search_path = '' as $$
  select case when a is null or extensions.st_isempty(a) then b
              when b is null or extensions.st_isempty(b) then a
              else extensions.st_union(a, b) end
$$;

-- o mapa precisa de cálculo de visão? (escuridão, ou névoa ligada com alguma luz que possa abri-la)
create function public.needs_vision(m uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select mp.darkness from public.maps mp where mp.id = m), false)
    or (exists (select 1 from public.fog f where f.map_id = m and f.enabled)
        and (exists (select 1 from public.lights l where l.map_id = m and l.enabled)
             or exists (select 1 from public.tokens t where t.map_id = m and t.light > 0 and not t.hidden)))
$$;

-- células da grade (quadrados de lado `cell`, deslocados por ox, oy) que a geometria toca de verdade
-- (mais de 2% da célula, para um raspão na borda não contar). Área grande demais: devolve a própria geometria.
create function public.cells_of(g extensions.geometry, cell float8, ox float8, oy float8) returns extensions.geometry
language plpgsql immutable parallel safe set search_path = '' as $$
declare
  i0 int; i1 int; j0 int; j1 int; res extensions.geometry;
begin
  if g is null or extensions.st_isempty(g) or cell <= 0 then return g; end if;
  i0 := floor((extensions.st_xmin(g) - ox) / cell); i1 := floor((extensions.st_xmax(g) - ox) / cell);
  j0 := floor((extensions.st_ymin(g) - oy) / cell); j1 := floor((extensions.st_ymax(g) - oy) / cell);
  if (i1 - i0 + 1)::bigint * (j1 - j0 + 1) > 40000 then return g; end if;
  select extensions.st_union(e) into res from (
    select extensions.st_makeenvelope(ox + i * cell, oy + j * cell, ox + (i + 1) * cell, oy + (j + 1) * cell) as e
    from generate_series(i0, i1) i, generate_series(j0, j1) j
  ) c
  where extensions.st_intersects(g, c.e) and extensions.st_area(extensions.st_intersection(g, c.e)) > 0.02 * cell * cell;
  return coalesce(res, extensions.st_geomfromtext('POLYGON EMPTY'));
end $$;

create function public.geo_limpa(g extensions.geometry) returns extensions.geometry
language sql immutable parallel safe set search_path = '' as $$
  select coalesce(extensions.st_makevalid(extensions.st_snaptogrid(
           extensions.st_simplifypreservetopology(g, 0.5), 0.5)), extensions.st_geomfromtext('POLYGON EMPTY'))
$$;

-- ───────────────────────── recálculo da visão ─────────────────────────
create or replace function public.recalc_vision(m uuid, u uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  mp public.maps%rowtype;
  bl extensions.geometry;
  lit extensions.geometry;
  cell float8; ox float8; oy float8; diag float8;
  vazio extensions.geometry := extensions.st_geomfromtext('POLYGON EMPTY');
  q record; tk record;
  los extensions.geometry; seen extensions.geometry; ls extensions.geometry; circ extensions.geometry;
  cur extensions.geometry; litc extensions.geometry; eadd extensions.geometry; ladd extensions.geometry;
begin
  select * into mp from public.maps where id = m;
  if not found then return; end if;

  -- nada a calcular: apaga a visão atual (a memória fica) e avisa quem tinha alguma
  if not public.needs_vision(m) then
    for q in
      update public.visibility_regions v set current = vazio, lit_current = vazio, version = v.version + 1, updated_at = now()
      where v.map_id = m and (u is null or v.user_id = u)
        and not (extensions.st_isempty(v.current) and extensions.st_isempty(v.lit_current))
      returning v.user_id
    loop
      perform realtime.send(jsonb_build_object('map_id', m, 'user_id', q.user_id), 'visao-alterada', 'sala:' || mp.room_id::text, true);
    end loop;
    return;
  end if;

  cell := coalesce((mp.grid ->> 'size')::float8, 70);
  ox := coalesce((mp.grid ->> 'offsetX')::float8, 0);
  oy := coalesce((mp.grid ->> 'offsetY')::float8, 0);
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
    cur := null; litc := null; eadd := null; ladd := null;
    for tk in select * from public.tokens where map_id = m and controlled_by = q.uid and not hidden loop
      los := public.vis_poly(bl, tk.x, tk.y, diag);
      continue when los is null;
      if mp.darkness then
        circ := extensions.st_buffer(extensions.st_makepoint(tk.x, tk.y), greatest(coalesce(tk.vision, 0), tk.size / 2.0 + 1) * cell, 24);
        seen := extensions.st_intersection(los, public.geo_uniao(circ, lit));
        cur := public.geo_uniao(cur, seen);
        eadd := public.geo_uniao(eadd, extensions.st_intersection(los, public.cells_of(seen, cell, ox, oy)));
      end if;
      if lit is not null then
        ls := extensions.st_intersection(los, lit);
        litc := public.geo_uniao(litc, ls);
        ladd := public.geo_uniao(ladd, extensions.st_intersection(los, public.cells_of(ls, cell, ox, oy)));
      end if;
    end loop;
    cur := public.geo_limpa(coalesce(cur, vazio));
    litc := public.geo_limpa(coalesce(litc, vazio));
    eadd := public.geo_limpa(coalesce(eadd, vazio));
    ladd := public.geo_limpa(coalesce(ladd, vazio));
    insert into public.visibility_regions as v (map_id, user_id, room_id, current, explored, lit_current, lit_explored)
    values (m, q.uid, mp.room_id, cur, eadd, litc, ladd)
    on conflict (map_id, user_id) do update
      set current = excluded.current,
          lit_current = excluded.lit_current,
          explored = public.geo_limpa(public.geo_uniao(v.explored, excluded.explored)),
          lit_explored = public.geo_limpa(public.geo_uniao(v.lit_explored, excluded.lit_explored)),
          version = v.version + 1, updated_at = now();
    perform realtime.send(jsonb_build_object('map_id', m, 'user_id', q.uid), 'visao-alterada', 'sala:' || mp.room_id::text, true);
  end loop;
end $$;

-- ───────────────────────── o que o jogador pode ver ─────────────────────────
-- ponto visível: (fora da névoa ou na luz que ele enxerga agora) e, com escuridão, dentro da visão atual
create or replace function public.sees_point(m uuid, x float8, y float8) returns boolean
language sql stable security definer set search_path = '' as $$
  with v as (select current, lit_current from public.visibility_regions where map_id = m and user_id = auth.uid())
  select (public.fog_visible(m, x, y)
          or coalesce((select extensions.st_intersects(v.lit_current, extensions.st_makepoint(x, y)) from v), false))
     and (not coalesce((select mp.darkness from public.maps mp where mp.id = m), false)
          or coalesce((select extensions.st_intersects(v.current, extensions.st_makepoint(x, y)) from v), false))
$$;

-- área liberada para o jogador (null = tudo): névoa revelada ∪ o que a luz já lhe mostrou; com escuridão, ∩ explorado
create function public.player_allowed(m uuid) returns extensions.geometry
language plpgsql stable security definer set search_path = '' as $$
declare
  mp public.maps%rowtype;
  f public.fog%rowtype;
  v public.visibility_regions%rowtype;
  vazio extensions.geometry := extensions.st_geomfromtext('POLYGON EMPTY');
  a extensions.geometry;
begin
  select * into mp from public.maps where id = m;
  if not found then return vazio; end if;
  select * into f from public.fog where map_id = m and enabled;
  if f.map_id is null and not mp.darkness then return null; end if;
  select * into v from public.visibility_regions where map_id = m and user_id = auth.uid();
  if f.map_id is not null then a := public.geo_uniao(coalesce(f.revealed, vazio), v.lit_explored); end if;
  if mp.darkness then
    a := case when a is null then coalesce(v.explored, vazio) else extensions.st_intersection(a, coalesce(v.explored, vazio)) end;
  end if;
  return coalesce(a, vazio);
end $$;

-- área em que o jogador recebe paredes e portas: a área liberada + uma célula. null = tudo
create or replace function public.fog_area(m uuid) returns extensions.geometry
language plpgsql stable security definer set search_path = '' as $$
declare
  a extensions.geometry := public.player_allowed(m);
begin
  if a is null then return null; end if;
  if extensions.st_isempty(a) then return a; end if;
  return extensions.st_buffer(a, coalesce((select (mp.grid ->> 'size')::float8 from public.maps mp where mp.id = m), 70));
end $$;

-- marca de um tile para o jogador: null = oculto; 'f' ou hash = arquivo inteiro; 'm:…' = recortar no servidor.
-- Tile tocado pela luz que o jogador já viu: parte do original ('f') e é recortado pela área liberada.
create function public.tile_mark(mp public.maps, f public.fog, a extensions.geometry, lexp extensions.geometry,
                                 lvl int, tx int, ty int) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  tam float8 := mp.tile_size * 2 ^ lvl;
  env extensions.geometry := extensions.st_makeenvelope(tx * tam, ty * tam, least((tx + 1) * tam, mp.width), least((ty + 1) * tam, mp.height));
  marca text := case when f.map_id is null then 'f' else f.tiles ->> (lvl || '/' || tx || '_' || ty) end;
  luz boolean := f.map_id is not null and lexp is not null and not extensions.st_isempty(lexp) and extensions.st_intersects(lexp, env);
begin
  if luz then marca := 'f'; end if;
  if marca is null then return null; end if;
  if not mp.darkness and not luz then return marca; end if;   -- só névoa: o arquivo já recortado pelo mestre
  if a is null then return marca; end if;
  if not extensions.st_intersects(a, env) then return null; end if;
  if extensions.st_covers(a, env) then return marca; end if;
  return 'm:' || marca;
end $$;

create or replace function public.player_tiles(m uuid, lvl int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  mp public.maps%rowtype;
  f public.fog%rowtype;
  lexp extensions.geometry;
  a extensions.geometry;
  out jsonb := '{}'::jsonb;
  tam float8; cols int; rows int; marca text;
  x0 int; x1 int; y0 int; y1 int;
begin
  select * into mp from public.maps where id = m;
  if not found or not public.is_room_member(mp.room_id) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  if public.is_room_gm(mp.room_id) then return jsonb_build_object('todos', true); end if;
  if m is distinct from public.room_active_map(mp.room_id) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  select * into f from public.fog where map_id = m and enabled;
  if f.map_id is null and not mp.darkness then return jsonb_build_object('todos', true); end if;
  select lit_explored into lexp from public.visibility_regions where map_id = m and user_id = auth.uid();
  -- só névoa, sem luz vista: as marcas do mestre como estão (caminho rápido)
  if not mp.darkness and (lexp is null or extensions.st_isempty(lexp)) then
    return jsonb_build_object('todos', false, 'tiles', coalesce(
      (select jsonb_object_agg(e.key, e.value) from jsonb_each(f.tiles) e where split_part(e.key, '/', 1) = lvl::text), '{}'::jsonb));
  end if;
  a := public.player_allowed(m);
  tam := mp.tile_size * 2 ^ lvl;
  cols := ceil(ceil(mp.width / 2 ^ lvl) / mp.tile_size);
  rows := ceil(ceil(mp.height / 2 ^ lvl) / mp.tile_size);
  -- só percorre os tiles dentro da caixa da área liberada (e, sem escuridão, das marcas da névoa)
  if a is not null and not extensions.st_isempty(a) and mp.darkness then
    x0 := greatest(0, floor(extensions.st_xmin(a) / tam)::int); x1 := least(cols - 1, floor(extensions.st_xmax(a) / tam)::int);
    y0 := greatest(0, floor(extensions.st_ymin(a) / tam)::int); y1 := least(rows - 1, floor(extensions.st_ymax(a) / tam)::int);
  elsif mp.darkness then
    return jsonb_build_object('todos', false, 'tiles', '{}'::jsonb);
  else
    x0 := 0; x1 := cols - 1; y0 := 0; y1 := rows - 1;
  end if;
  for ty in y0 .. y1 loop
    for tx in x0 .. x1 loop
      marca := public.tile_mark(mp, f, a, lexp, lvl, tx, ty);
      if marca is not null then out := out || jsonb_build_object(lvl || '/' || tx || '_' || ty, marca); end if;
    end loop;
  end loop;
  return jsonb_build_object('todos', false, 'tiles', out);
end $$;

-- recorte de um tile de borda: de qual arquivo e qual parte fica visível (em px do tile). Só o tile pedido é avaliado.
create or replace function public.player_tile_cut(m uuid, lvl int, tx int, ty int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  mp public.maps%rowtype;
  f public.fog%rowtype;
  lexp extensions.geometry;
  a extensions.geometry;
  marca text;
  tam float8; env extensions.geometry; parte extensions.geometry;
begin
  select * into mp from public.maps where id = m;
  if not found or not public.is_room_member(mp.room_id) or public.is_room_gm(mp.room_id)
     or m is distinct from public.room_active_map(mp.room_id) or lvl < 0 or lvl >= mp.levels then
    raise exception 'tile não liberado' using errcode = '42501';
  end if;
  select * into f from public.fog where map_id = m and enabled;
  select lit_explored into lexp from public.visibility_regions where map_id = m and user_id = auth.uid();
  a := public.player_allowed(m);
  if a is null then raise exception 'tile não liberado' using errcode = '42501'; end if;
  marca := public.tile_mark(mp, f, a, lexp, lvl, tx, ty);
  if marca is null or marca not like 'm:%' then raise exception 'tile não liberado' using errcode = '42501'; end if;
  tam := mp.tile_size * 2 ^ lvl;
  env := extensions.st_makeenvelope(tx * tam, ty * tam, least((tx + 1) * tam, mp.width), least((ty + 1) * tam, mp.height));
  parte := extensions.st_scale(extensions.st_translate(extensions.st_intersection(a, env), -tx * tam, -ty * tam), 1 / 2 ^ lvl, 1 / 2 ^ lvl);
  return jsonb_build_object('room', mp.room_id, 'fonte', substr(marca, 3), 'parte', extensions.st_asgeojson(parte, 2)::jsonb);
end $$;

-- a própria visão: só a atual (a memória fica no servidor; não precisa ir ao navegador). Versão também sem escuridão,
-- para o jogador recarregar os tiles quando a luz abre a névoa.
create or replace function public.my_vision(m uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r uuid;
  dark boolean;
  v public.visibility_regions%rowtype;
begin
  select mp.room_id, mp.darkness into r, dark from public.maps mp where mp.id = m;
  if r is null or not public.is_room_member(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  select * into v from public.visibility_regions where map_id = m and user_id = auth.uid();
  if not dark then return jsonb_build_object('dark', false, 'version', coalesce(v.version, 0)); end if;
  if v.map_id is null then return jsonb_build_object('dark', true, 'version', 0); end if;
  return jsonb_build_object('dark', true, 'version', v.version, 'current', extensions.st_asgeojson(v.current, 1)::jsonb);
end $$;

-- a própria memória de exploração (células já vistas no escuro e o que a luz já revelou na névoa), em GeoJSON.
-- Separada de my_vision para não pesar a cada passo; serve para desenhar o explorado e para os testes.
create function public.my_exploration(m uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r uuid;
  v public.visibility_regions%rowtype;
begin
  select mp.room_id into r from public.maps mp where mp.id = m;
  if r is null or not public.is_room_member(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  select * into v from public.visibility_regions where map_id = m and user_id = auth.uid();
  if v.map_id is null then return jsonb_build_object('version', 0); end if;
  return jsonb_build_object('version', v.version, 'explored', extensions.st_asgeojson(v.explored, 1)::jsonb,
                            'lit_explored', extensions.st_asgeojson(v.lit_explored, 1)::jsonb);
end $$;
grant execute on function public.my_exploration(uuid) to authenticated;

-- mestre: esquecer a exploração passa a esquecer também o que a luz revelou
create or replace function public.forget_exploration(m uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  select room_id into r from public.maps where id = m;
  if r is null or not public.is_room_gm(r) then raise exception 'apenas o mestre' using errcode = '42501'; end if;
  delete from public.visibility_regions where map_id = m;
  perform public.recalc_vision(m);
  perform realtime.send(jsonb_build_object('map_id', m), 'visao-alterada', 'sala:' || r::text, true);
end $$;

-- ───────────────────────── gatilhos ─────────────────────────
create or replace function public.vision_on_token() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  mid uuid;
  rid uuid;
  todos boolean;
begin
  if tg_op = 'DELETE' then mid := old.map_id; rid := old.room_id; else mid := new.map_id; rid := new.room_id; end if;
  if not (public.needs_vision(mid) or exists (select 1 from public.visibility_regions where map_id = mid)) then return null; end if;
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
  perform realtime.send(jsonb_build_object('map_id', mid), 'tokens-recarregar', 'sala:' || rid::text, true);
  return null;
end $$;

-- paredes, portas e luzes: um recálculo por mapa por comando (antes: um por linha alterada)
create function public.vision_on_map_stmt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  mids uuid[];
  m uuid;
begin
  if tg_op = 'INSERT' then select array_agg(distinct map_id) into mids from novas;
  elsif tg_op = 'DELETE' then select array_agg(distinct map_id) into mids from velhas;
  else select array_agg(distinct map_id) into mids from (select map_id from novas union select map_id from velhas) s;
  end if;
  foreach m in array coalesce(mids, '{}') loop
    if public.needs_vision(m) or exists (select 1 from public.visibility_regions where map_id = m) then
      perform public.recalc_vision(m);
    end if;
  end loop;
  return null;
end $$;

drop trigger vision_on_door on public.doors;
drop trigger vision_on_wall on public.walls;
drop trigger vision_on_light on public.lights;
create trigger vision_on_door_ins after insert on public.doors referencing new table as novas for each statement execute function public.vision_on_map_stmt();
create trigger vision_on_door_upd after update on public.doors referencing old table as velhas new table as novas for each statement execute function public.vision_on_map_stmt();
create trigger vision_on_door_del after delete on public.doors referencing old table as velhas for each statement execute function public.vision_on_map_stmt();
create trigger vision_on_wall_ins after insert on public.walls referencing new table as novas for each statement execute function public.vision_on_map_stmt();
create trigger vision_on_wall_upd after update on public.walls referencing old table as velhas new table as novas for each statement execute function public.vision_on_map_stmt();
create trigger vision_on_wall_del after delete on public.walls referencing old table as velhas for each statement execute function public.vision_on_map_stmt();
create trigger vision_on_light_ins after insert on public.lights referencing new table as novas for each statement execute function public.vision_on_map_stmt();
create trigger vision_on_light_upd after update on public.lights referencing old table as velhas new table as novas for each statement execute function public.vision_on_map_stmt();
create trigger vision_on_light_del after delete on public.lights referencing old table as velhas for each statement execute function public.vision_on_map_stmt();
drop function public.vision_on_map_change();

-- escuridão ligada ou desligada: sempre recalcula (sem escuridão, a luz ainda pode abrir a névoa)
create or replace function public.vision_on_darkness() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.recalc_vision(new.id);
  perform realtime.send(jsonb_build_object('map_id', new.id), 'visao-alterada', 'sala:' || new.room_id::text, true);
  return null;
end $$;

-- névoa ligada ou desligada muda se a luz precisa ser calculada
create function public.vision_on_fog() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or new.enabled is distinct from old.enabled then perform public.recalc_vision(new.map_id); end if;
  return null;
end $$;
create trigger vision_on_fog after insert or update of enabled on public.fog for each row execute function public.vision_on_fog();

-- ───────────────────────── permissões ─────────────────────────
-- funções internas: ninguém chama direto (as novas já nascem sem EXECUTE pelo default de 20261215)
revoke execute on function public.geo_uniao(extensions.geometry, extensions.geometry), public.needs_vision(uuid),
  public.cells_of(extensions.geometry, float8, float8, float8), public.geo_limpa(extensions.geometry),
  public.player_allowed(uuid), public.tile_mark(public.maps, public.fog, extensions.geometry, extensions.geometry, int, int, int),
  public.vision_on_map_stmt(), public.vision_on_fog()
  from public, anon, authenticated;
