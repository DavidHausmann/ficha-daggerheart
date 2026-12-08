-- Etapa 3 — paredes, portas e movimento validado no servidor.
-- Coordenadas em px do mapa. O cliente envia só a lista de pontos (jsonb); a geometria PostGIS é gerada no banco.
-- Porta = trecho sobre uma parede: aberta, ela "abre" a parede embaixo; fechada, bloqueia (mesmo sem parede).
-- Jogadores só movem tokens por move_token(), que para o token antes da primeira parede/porta fechada no caminho.

-- pontos [[x,y],...] → LINESTRING (aberto) ou POLYGON válido (fechado)
create function public.pts_to_geom(pts jsonb, closed boolean) returns extensions.geometry
language sql immutable parallel safe set search_path = '' as $$
  select case
    when closed then extensions.st_makevalid(extensions.st_makepolygon(extensions.st_addpoint(l, extensions.st_startpoint(l))))
    else l end
  from (
    select extensions.st_makeline(array_agg(extensions.st_makepoint((p ->> 0)::float8, (p ->> 1)::float8) order by i)) as l
    from jsonb_array_elements(pts) with ordinality as e(p, i)
  ) s
$$;

create function public.pts_ok(pts jsonb, minimo int, maximo int) returns boolean
language sql immutable parallel safe set search_path = '' as $$
  select jsonb_typeof(pts) = 'array'
     and jsonb_array_length(pts) between minimo and maximo
     and not exists (
       select 1 from jsonb_array_elements(pts) p
       where jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 2
          or jsonb_typeof(p -> 0) <> 'number' or jsonb_typeof(p -> 1) <> 'number'
          or abs((p ->> 0)::float8) > 100000 or abs((p ->> 1)::float8) > 100000)
$$;

-- ───────────────────────── paredes ─────────────────────────
create table public.walls (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  map_id uuid not null references public.maps (id) on delete cascade,
  kind text not null check (kind in ('segmento', 'retangulo', 'livre')),
  points jsonb not null check (public.pts_ok(points, 2, 4000)),
  closed boolean not null default false,
  filled boolean not null default false,
  blocks_move boolean not null default true,
  blocks_light boolean not null default true,
  geom extensions.geometry generated always as (public.pts_to_geom(points, closed)) stored,
  created_at timestamptz not null default now(),
  check (not closed or jsonb_array_length(points) >= 3),
  check (not filled or closed)
);
create index walls_map_idx on public.walls (map_id);
create index walls_geom_idx on public.walls using gist (geom);

-- ───────────────────────── portas ─────────────────────────
create table public.doors (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  map_id uuid not null references public.maps (id) on delete cascade,
  points jsonb not null check (public.pts_ok(points, 2, 2)),
  open boolean not null default false,
  geom extensions.geometry generated always as (public.pts_to_geom(points, false)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (extensions.st_length(public.pts_to_geom(points, false)) >= 2)
);
create index doors_map_idx on public.doors (map_id);
create index doors_geom_idx on public.doors using gist (geom);

-- o mapa precisa ser da mesma sala
create function public.guard_map_room() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.maps where id = new.map_id and room_id = new.room_id) then
    raise exception 'mapa de outra sala' using errcode = '23514';
  end if;
  if tg_table_name = 'doors' then new.updated_at = now(); end if;
  return new;
end $$;
create trigger walls_guard before insert or update of map_id, room_id on public.walls
  for each row execute function public.guard_map_room();
create trigger doors_guard before insert or update on public.doors
  for each row execute function public.guard_map_room();

-- ───────────────────────── bloqueio ─────────────────────────
-- linhas que bloqueiam movimento: contorno das paredes (menos o trecho das portas abertas) + portas fechadas
create function public.move_blockers(m uuid) returns extensions.geometry
language sql stable security definer set search_path = '' as $$
  with od as (
    select extensions.st_union(extensions.st_buffer(geom, 0.75)) as g from public.doors where map_id = m and open
  ), w as (
    select case when extensions.st_dimension(geom) = 2 then extensions.st_boundary(geom) else geom end as b
    from public.walls where map_id = m and blocks_move
  ), linhas as (
    select case when od.g is null then w.b else extensions.st_difference(w.b, od.g) end as g from w cross join od
    union all
    select geom from public.doors where map_id = m and not open
  )
  select extensions.st_collect(g) from linhas where not extensions.st_isempty(g)
$$;

-- move o token; jogadores param antes da primeira parede/porta fechada (com folga do raio do token)
create function public.move_token(t uuid, tx float8, ty float8) returns jsonb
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

  if not gm then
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

-- jogador não muda x/y direto: só por move_token()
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
    if (new.name, new.size, new.color, new.image_path, new.controlled_by, new.hidden, new.map_id, new.room_id)
       is distinct from (old.name, old.size, old.color, old.image_path, old.controlled_by, old.hidden, old.map_id, old.room_id) then
      raise exception 'apenas o mestre' using errcode = '42501';
    end if;
    if (new.x, new.y) is distinct from (old.x, old.y) and coalesce(current_setting('mesa.mover', true), '') <> '1' then
      raise exception 'movimento só pela mesa (move_token)' using errcode = '42501';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;

-- ───────────────────────── RLS ─────────────────────────
alter table public.walls enable row level security;
alter table public.doors enable row level security;

create policy "paredes: mestre vê todas, jogador as do mapa ativo" on public.walls for select to authenticated
  using (public.is_room_gm(room_id) or (public.is_room_member(room_id) and map_id = public.room_active_map(room_id)));
create policy "paredes: mestre cria" on public.walls for insert to authenticated with check (public.is_room_gm(room_id));
create policy "paredes: mestre edita" on public.walls for update to authenticated
  using (public.is_room_gm(room_id)) with check (public.is_room_gm(room_id));
create policy "paredes: mestre apaga" on public.walls for delete to authenticated using (public.is_room_gm(room_id));

create policy "portas: mestre vê todas, jogador as do mapa ativo" on public.doors for select to authenticated
  using (public.is_room_gm(room_id) or (public.is_room_member(room_id) and map_id = public.room_active_map(room_id)));
create policy "portas: mestre cria" on public.doors for insert to authenticated with check (public.is_room_gm(room_id));
create policy "portas: mestre abre e fecha" on public.doors for update to authenticated
  using (public.is_room_gm(room_id)) with check (public.is_room_gm(room_id));
create policy "portas: mestre apaga" on public.doors for delete to authenticated using (public.is_room_gm(room_id));

-- ───────────────────────── permissões ─────────────────────────
-- geom não é exposta: o cliente trabalha com `points`
revoke all on public.walls, public.doors from anon, authenticated;
grant select (id, room_id, map_id, kind, points, closed, filled, blocks_move, blocks_light, created_at) on public.walls to authenticated;
grant insert (id, room_id, map_id, kind, points, closed, filled, blocks_move, blocks_light) on public.walls to authenticated;
grant update (points, closed, filled, blocks_move, blocks_light) on public.walls to authenticated;
grant delete on public.walls to authenticated;
grant select (id, room_id, map_id, points, open, created_at, updated_at) on public.doors to authenticated;
grant insert (id, room_id, map_id, points, open) on public.doors to authenticated;
grant update (points, open) on public.doors to authenticated;
grant delete on public.doors to authenticated;

revoke execute on function public.pts_to_geom(jsonb, boolean), public.pts_ok(jsonb, int, int), public.guard_map_room(),
  public.move_blockers(uuid), public.move_token(uuid, float8, float8) from public, anon;
grant execute on function public.pts_to_geom(jsonb, boolean), public.pts_ok(jsonb, int, int) to authenticated;
grant execute on function public.move_token(uuid, float8, float8) to authenticated;

alter publication supabase_realtime add table public.walls, public.doors;
