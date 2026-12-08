-- Etapa 5: Conector da ficha. Vínculo personagem↔sala, snapshot mínimo, eventos da ficha com causa,
-- e ajustes no log de rolagens (dado descartado em vantagem/desvantagem, horário original de rolagens feitas sem conexão).

-- ───────────────────────── vínculo ─────────────────────────
create table public.room_characters (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- id do personagem na ficha (IndexedDB local) ou "escudo:<campanha>" para o Escudo do Mestre
  character_key text not null check (char_length(character_key) between 1 and 120),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- público: todos da sala veem o HUD e o log; privado: só o dono e o mestre
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- um personagem ativo por pessoa em cada sala (vincular outro substitui)
  unique (room_id, user_id)
);

create function public.room_characters_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.created_at := now();
  else
    new.id := old.id; new.room_id := old.room_id; new.user_id := old.user_id; new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  if new.user_id is null or not public.is_room_member(new.room_id) then raise exception 'sala não encontrada' using errcode = 'P0002'; end if;
  return new;
end $$;
create trigger room_characters_guard before insert or update on public.room_characters
  for each row execute function public.room_characters_guard();

-- quem vê um personagem vinculado (dono, mestre, ou todos se público)
create function public.can_see_character(rc uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.room_characters c
    where c.id = rc and public.is_room_member(c.room_id)
      and (c.visibility = 'public' or c.user_id = auth.uid() or public.is_room_gm(c.room_id))
  )
$$;

alter table public.room_characters enable row level security;
create policy "vínculos: visíveis conforme a visibilidade" on public.room_characters for select to authenticated
  using (public.is_room_member(room_id) and (visibility = 'public' or user_id = auth.uid() or public.is_room_gm(room_id)));
create policy "vínculos: cada um vincula o seu" on public.room_characters for insert to authenticated
  with check (user_id = auth.uid() and public.is_room_member(room_id));
create policy "vínculos: cada um altera o seu" on public.room_characters for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "vínculos: dono ou mestre desvincula" on public.room_characters for delete to authenticated
  using (user_id = auth.uid() or public.is_room_gm(room_id));
revoke all on public.room_characters from anon, authenticated;
grant select, delete on public.room_characters to authenticated;
grant insert (id, room_id, character_key, name, visibility) on public.room_characters to authenticated;
grant update (character_key, name, visibility) on public.room_characters to authenticated;

-- ───────────────────────── snapshot mínimo (§5.1) ─────────────────────────
-- só estes campos; nada de inventário, diário, notas ou história
create function public.snapshot_ok(s jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb;
begin
  if jsonb_typeof(s) <> 'object' or pg_column_size(s) > 90000 then return false; end if;
  for k, v in select * from jsonb_each(s) loop
    case k
      when 'nome', 'classe', 'subclasse', 'forma' then
        if jsonb_typeof(v) not in ('string', 'null') or char_length(v #>> '{}') > 80 then return false; end if;
      when 'nivel', 'evasao', 'limiarMaior', 'limiarGrave' then
        if jsonb_typeof(v) <> 'number' or abs((v #>> '{}')::numeric) > 1000 then return false; end if;
      when 'pv', 'estresse', 'esperanca', 'armadura' then
        if jsonb_typeof(v) <> 'object' or exists (select 1 from jsonb_object_keys(v) x where x not in ('max', 'atual'))
           or jsonb_typeof(v -> 'max') <> 'number' or jsonb_typeof(v -> 'atual') <> 'number'
           or abs((v ->> 'max')::numeric) > 1000 or abs((v ->> 'atual')::numeric) > 1000 then return false; end if;
      when 'condicoes' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 20
           or exists (select 1 from jsonb_array_elements(v) e where jsonb_typeof(e) <> 'string' or char_length(e #>> '{}') > 40) then return false; end if;
      when 'retrato' then
        -- retrato opcional, pequeno, só imagem embutida
        if jsonb_typeof(v) not in ('string', 'null') or (jsonb_typeof(v) = 'string' and
           ((v #>> '{}') !~ '^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$' or char_length(v #>> '{}') > 80000)) then return false; end if;
      else return false;
    end case;
  end loop;
  return true;
end $$;

create table public.character_snapshots (
  room_character_id uuid primary key references public.room_characters (id) on delete cascade,
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  data jsonb not null check (public.snapshot_ok(data)),
  updated_at timestamptz not null default now()
);

create function public.snapshots_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rc public.room_characters%rowtype;
begin
  -- o upsert do PostgREST reescreve a chave no update; ela nunca muda
  if tg_op = 'UPDATE' then new.room_character_id := old.room_character_id; end if;
  select * into rc from public.room_characters where id = new.room_character_id;
  if not found or rc.user_id <> auth.uid() then raise exception 'personagem não vinculado' using errcode = 'P0002'; end if;
  new.room_id := rc.room_id;
  new.user_id := rc.user_id;
  new.updated_at := now();
  return new;
end $$;
create trigger snapshots_guard before insert or update on public.character_snapshots
  for each row execute function public.snapshots_guard();

alter table public.character_snapshots enable row level security;
create policy "snapshots: visíveis como o personagem" on public.character_snapshots for select to authenticated
  using (public.can_see_character(room_character_id));
create policy "snapshots: o dono grava" on public.character_snapshots for insert to authenticated with check (user_id = auth.uid());
create policy "snapshots: o dono atualiza" on public.character_snapshots for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.character_snapshots from anon, authenticated;
grant select on public.character_snapshots to authenticated;
grant insert (room_character_id, data) on public.character_snapshots to authenticated;
grant update (room_character_id, data) on public.character_snapshots to authenticated;

-- ───────────────────────── eventos da ficha (log de atualizações) ─────────────────────────
create table public.sheet_events (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  room_character_id uuid not null references public.room_characters (id) on delete cascade,
  character_name text not null,
  field text not null check (field in ('pv', 'estresse', 'esperanca', 'armadura', 'condicoes', 'forma', 'nivel')),
  before jsonb,
  after jsonb,
  -- causa conhecida (ataque, dano recebido, habilidade…) ou "alteração manual"
  cause text check (char_length(cause) <= 200),
  -- quando aconteceu na ficha (pode ser antes do envio, se estava sem conexão)
  happened_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (pg_column_size(before) <= 2000 and pg_column_size(after) <= 2000)
);
create index sheet_events_room_idx on public.sheet_events (room_id, happened_at desc);

create function public.horario_original(t timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select least(now(), greatest(coalesce(t, now()), now() - interval '1 day'))
$$;

create function public.sheet_events_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rc public.room_characters%rowtype;
begin
  select * into rc from public.room_characters where id = new.room_character_id;
  if not found or rc.user_id <> auth.uid() then raise exception 'personagem não vinculado' using errcode = 'P0002'; end if;
  new.room_id := rc.room_id;
  new.user_id := rc.user_id;
  new.character_name := rc.name;
  new.created_at := now();
  new.happened_at := public.horario_original(new.happened_at);
  perform public.limite_envio('sheet_events', rc.room_id);
  return new;
end $$;
create trigger sheet_events_guard before insert on public.sheet_events for each row execute function public.sheet_events_guard();

alter table public.sheet_events enable row level security;
create policy "eventos: visíveis como o personagem" on public.sheet_events for select to authenticated
  using (public.can_see_character(room_character_id));
create policy "eventos: o dono registra" on public.sheet_events for insert to authenticated with check (user_id = auth.uid());
create policy "eventos: mestre apaga" on public.sheet_events for delete to authenticated using (public.is_room_gm(room_id));
revoke all on public.sheet_events from anon, authenticated;
grant select, delete on public.sheet_events to authenticated;
grant insert (id, room_character_id, field, before, after, cause, happened_at) on public.sheet_events to authenticated;

-- limite de envio também para os eventos (uma ação da ficha pode gerar vários; o teto é maior)
create or replace function public.limite_envio(tabela text, r uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare n int; teto int := 20;
begin
  if tabela = 'messages' then
    select count(*) into n from public.messages where room_id = r and user_id = auth.uid() and created_at > now() - interval '10 seconds';
  elsif tabela = 'rolls' then
    select count(*) into n from public.rolls where room_id = r and user_id = auth.uid() and created_at > now() - interval '10 seconds';
  else
    teto := 60;
    select count(*) into n from public.sheet_events where room_id = r and user_id = auth.uid() and created_at > now() - interval '10 seconds';
  end if;
  if n >= teto then raise exception 'muitos envios seguidos; espere alguns segundos' using errcode = 'P0001'; end if;
end $$;

-- ───────────────────────── rolagens: vínculo, horário original, dado descartado ─────────────────────────
alter table public.rolls
  add column room_character_id uuid references public.room_characters (id) on delete set null,
  add column rolled_at timestamptz not null default now();
grant insert (room_character_id, rolled_at) on public.rolls to authenticated;

-- "x": true marca o dado descartado (vantagem/desvantagem do mestre): aparece, mas não soma
create or replace function public.dados_ok(d jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(d) = 'array' and jsonb_array_length(d) between 1 and 60
    and not exists (
      select 1 from jsonb_array_elements(d) e
      where jsonb_typeof(e) <> 'object'
         or jsonb_typeof(e -> 'd') <> 'number' or jsonb_typeof(e -> 'f') <> 'number'
         or (e -> 'd')::numeric not in (2, 3, 4, 6, 8, 10, 12, 20, 100)
         or (e -> 'f')::numeric <> trunc((e -> 'f')::numeric)
         or (e -> 'f')::numeric < 1 or (e -> 'f')::numeric > (e -> 'd')::numeric
         or coalesce((e ->> 's')::numeric, 1) not in (1, -1)
         or (e ? 'k' and (jsonb_typeof(e -> 'k') <> 'string' or char_length(e ->> 'k') > 16))
         or (e ? 'x' and jsonb_typeof(e -> 'x') <> 'boolean')
         or exists (select 1 from jsonb_object_keys(e) k where k not in ('d', 'f', 's', 'k', 'x'))
    )
    and exists (select 1 from jsonb_array_elements(d) e where not coalesce((e ->> 'x')::boolean, false))
$$;

create or replace function public.rolls_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rc public.room_characters%rowtype;
begin
  new.user_id := auth.uid();
  new.created_at := now();
  new.seed := public.semente();
  new.source := case when current_setting('mesa.rolagem_servidor', true) = 'sim' then 'mesa' else 'ficha' end;
  new.rolled_at := case when new.source = 'mesa' then now() else public.horario_original(new.rolled_at) end;
  if new.user_id is null or not public.is_room_member(new.room_id) then raise exception 'sala não encontrada' using errcode = 'P0002'; end if;
  if new.room_character_id is not null then
    select * into rc from public.room_characters where id = new.room_character_id;
    if not found or rc.user_id <> new.user_id or rc.room_id <> new.room_id then raise exception 'personagem não vinculado' using errcode = 'P0001'; end if;
    new.character_name := rc.name;
    if rc.visibility = 'private' then new.private := true; end if; -- personagem privado: rolagem também
  end if;
  if not public.dados_ok(new.dice) then raise exception 'dados inválidos' using errcode = 'P0001'; end if;
  if new.total <> new.modifier + (select sum(coalesce((e ->> 's')::int, 1) * (e ->> 'f')::int)
                                  from jsonb_array_elements(new.dice) e where not coalesce((e ->> 'x')::boolean, false)) then
    raise exception 'total não confere com os dados' using errcode = 'P0001';
  end if;
  perform public.limite_envio('rolls', new.room_id);
  return new;
end $$;

revoke execute on function public.room_characters_guard(), public.snapshots_guard(), public.sheet_events_guard(),
  public.can_see_character(uuid), public.snapshot_ok(jsonb), public.horario_original(timestamptz) from public, anon;
-- snapshot_ok roda na restrição da tabela, com a permissão de quem grava
grant execute on function public.can_see_character(uuid), public.snapshot_ok(jsonb) to authenticated;

alter publication supabase_realtime add table public.room_characters, public.character_snapshots, public.sheet_events;
