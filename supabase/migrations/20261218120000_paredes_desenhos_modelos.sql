-- Patch 10, entrega B: paredes visíveis aos jogadores, mestre também bloqueado por paredes (com movimento livre opcional),
-- anotações de desenho livre (não bloqueiam nada) e modelos de área (esfera, cone, linha, quadrado).
-- Régua, ping e cursor são efêmeros: vão pelo canal da sala (broadcast), sem tabela.

-- ───────────────────────── paredes visíveis ─────────────────────────
-- por padrão o jogador não vê as linhas das paredes (só sente o bloqueio); o mestre pode mostrar uma parede
alter table public.walls add column visible boolean not null default false;
grant select (visible) on public.walls to authenticated;
grant insert (visible) on public.walls to authenticated;
grant update (visible) on public.walls to authenticated;

drop function public.player_walls(uuid);
create function public.player_walls(m uuid)
returns table (id text, kind text, points jsonb, closed boolean, filled boolean, blocks_move boolean, blocks_light boolean, visible boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  r uuid;
  area extensions.geometry;
begin
  select mp.room_id into r from public.maps mp where mp.id = m;
  if r is null or not public.is_room_member(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  if public.is_room_gm(r) then
    return query select w.id::text, w.kind, w.points, w.closed, w.filled, w.blocks_move, w.blocks_light, w.visible
      from public.walls w where w.map_id = m;
    return;
  end if;
  if m is distinct from public.room_active_map(r) then raise exception 'mapa não encontrado' using errcode = 'P0002'; end if;
  area := public.fog_area(m);
  if area is null then
    return query select w.id::text, w.kind, w.points, w.closed, w.filled, w.blocks_move, w.blocks_light, w.visible
      from public.walls w where w.map_id = m;
    return;
  end if;
  return query
  with c as (
    select w.id as wid, w.kind as wkind, w.blocks_move as bm, w.blocks_light as bli, w.visible as vis,
           extensions.st_intersection(
             case when w.filled or extensions.st_dimension(w.geom) < 2 then w.geom else extensions.st_boundary(w.geom) end, area) as g
    from public.walls w
    where w.map_id = m and extensions.st_intersects(w.geom, area)
  ), d as (
    select c.wid, c.wkind, c.bm, c.bli, c.vis, x.path as dpath, x.geom as dg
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
         e.tipo = 'ST_Polygon', e.tipo = 'ST_Polygon', e.bm, e.bli, e.vis
  from e
  where extensions.st_npoints(e.linha) >= 2;
end $$;
revoke execute on function public.player_walls(uuid) from public, anon;
grant execute on function public.player_walls(uuid) to authenticated;

-- ───────────────────────── movimento ─────────────────────────
-- paredes bloqueiam todo mundo, inclusive tokens movidos pelo mestre; `livre` (Alt ao soltar) só vale para o mestre
drop function public.move_token(uuid, float8, float8);
create function public.move_token(t uuid, tx float8, ty float8, livre boolean default false) returns jsonb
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
begin
  if tx is null or ty is null or tx <> tx or ty <> ty then raise exception 'posição inválida' using errcode = '22023'; end if;
  select * into tok from public.tokens where id = t for update;
  if not found then raise exception 'token não encontrado' using errcode = 'P0002'; end if;
  gm := public.is_room_gm(tok.room_id);
  if not gm and not coalesce(tok.controlled_by = auth.uid() and not tok.hidden and tok.map_id = public.room_active_map(tok.room_id), false) then
    raise exception 'sem permissão para mover este token' using errcode = '42501';
  end if;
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
      -- não termina dentro de um bloco preenchido (se não começou dentro dele)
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

  perform set_config('mesa.mover', '1', true);
  update public.tokens set x = tx, y = ty where id = t;
  perform set_config('mesa.mover', '', true);
  return jsonb_build_object('x', tx, 'y', ty, 'blocked', blocked);
end $$;
revoke execute on function public.move_token(uuid, float8, float8, boolean) from public, anon;
grant execute on function public.move_token(uuid, float8, float8, boolean) to authenticated;

-- ───────────────────────── anotações (desenho livre) ─────────────────────────
-- traços sobre o mapa; não bloqueiam movimento nem luz. Qualquer membro desenha no mapa ativo;
-- o autor e o mestre apagam. O mestre pode deixar um traço só para si (publico = false).
create table public.drawings (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  map_id uuid not null references public.maps (id) on delete cascade,
  author uuid not null default auth.uid() references auth.users (id) on delete cascade,
  points jsonb not null check (public.pts_ok(points, 2, 4000)),
  color text not null default '#e8c66a' check (color ~ '^#[0-9a-fA-F]{6}$'),
  width real not null default 4 check (width between 1 and 40),
  publico boolean not null default true,
  created_at timestamptz not null default now()
);
create index drawings_map_idx on public.drawings (map_id);
create trigger drawings_guard before insert or update of map_id, room_id on public.drawings
  for each row execute function public.guard_map_room();

alter table public.drawings enable row level security;
create policy "desenhos: mestre vê todos; jogador os públicos e os seus do mapa ativo" on public.drawings for select to authenticated
  using (public.is_room_gm(room_id)
         or (public.is_room_member(room_id) and map_id = public.room_active_map(room_id) and (publico or author = auth.uid())));
create policy "desenhos: membro desenha no mapa ativo (mestre em qualquer um)" on public.drawings for insert to authenticated
  with check (author = auth.uid() and (public.is_room_gm(room_id)
              or (public.is_room_member(room_id) and map_id = public.room_active_map(room_id) and publico)));
create policy "desenhos: autor ou mestre apaga" on public.drawings for delete to authenticated
  using (author = auth.uid() or public.is_room_gm(room_id));
revoke all on public.drawings from anon, authenticated;
grant select on public.drawings to authenticated;
grant insert (id, room_id, map_id, points, color, width, publico) on public.drawings to authenticated;
grant delete on public.drawings to authenticated;

-- ───────────────────────── modelos de área ─────────────────────────
-- esfera (raio), cone (alcance + direção, abertura 90°), linha (comprimento + direção, 1 célula de largura), quadrado (lado).
-- Tamanho em células. Autor e mestre movem/redimensionam/apagam. O mestre pode ocultar um modelo (publico = false).
create table public.templates (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  map_id uuid not null references public.maps (id) on delete cascade,
  author uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null check (kind in ('esfera', 'cone', 'linha', 'quadrado')),
  x float8 not null check (x = x),
  y float8 not null check (y = y),
  size real not null default 2 check (size > 0 and size <= 60),
  direction real not null default 0 check (direction >= -360 and direction <= 360),
  color text not null default '#d9534f' check (color ~ '^#[0-9a-fA-F]{6}$'),
  publico boolean not null default true,
  created_at timestamptz not null default now()
);
create index templates_map_idx on public.templates (map_id);
create trigger templates_guard before insert or update of map_id, room_id on public.templates
  for each row execute function public.guard_map_room();

-- jogador não oculta modelo (publico só muda pelo mestre)
create function public.templates_publico_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not new.publico and not public.is_room_gm(new.room_id) then
    raise exception 'só o mestre oculta modelos' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger templates_publico before insert or update of publico on public.templates
  for each row execute function public.templates_publico_guard();
create trigger drawings_publico before insert on public.drawings
  for each row execute function public.templates_publico_guard();

alter table public.templates enable row level security;
create policy "modelos: mestre vê todos; jogador os públicos e os seus do mapa ativo" on public.templates for select to authenticated
  using (public.is_room_gm(room_id)
         or (public.is_room_member(room_id) and map_id = public.room_active_map(room_id) and (publico or author = auth.uid())));
create policy "modelos: membro cria no mapa ativo (mestre em qualquer um)" on public.templates for insert to authenticated
  with check (author = auth.uid() and (public.is_room_gm(room_id)
              or (public.is_room_member(room_id) and map_id = public.room_active_map(room_id))));
create policy "modelos: autor ou mestre edita" on public.templates for update to authenticated
  using (author = auth.uid() or public.is_room_gm(room_id))
  with check (author = auth.uid() or public.is_room_gm(room_id));
create policy "modelos: autor ou mestre apaga" on public.templates for delete to authenticated
  using (author = auth.uid() or public.is_room_gm(room_id));
revoke all on public.templates from anon, authenticated;
grant select on public.templates to authenticated;
grant insert (id, room_id, map_id, kind, x, y, size, direction, color, publico) on public.templates to authenticated;
grant update (x, y, size, direction, color, publico) on public.templates to authenticated;
grant delete on public.templates to authenticated;

revoke execute on function public.templates_publico_guard() from public, anon, authenticated;

alter publication supabase_realtime add table public.drawings, public.templates;
