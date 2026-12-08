-- Etapa 4c: chat (com sussurros) e log de rolagens.
-- Rolagens da mesa são sorteadas NO SERVIDOR (roll_dice). Rolagens da ficha (Etapa 5) entram por insert direto,
-- calculadas pela ficha (fonte da verdade); o banco só confere a coerência (faces no intervalo, total = soma).

-- ───────────────────────── limite de envio ─────────────────────────
-- no máximo 20 mensagens/rolagens por pessoa a cada 10 s em cada sala (evita inundar a sala por engano ou de propósito)
create function public.limite_envio(tabela text, r uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if tabela = 'messages' then
    select count(*) into n from public.messages where room_id = r and user_id = auth.uid() and created_at > now() - interval '10 seconds';
  else
    select count(*) into n from public.rolls where room_id = r and user_id = auth.uid() and created_at > now() - interval '10 seconds';
  end if;
  if n >= 20 then raise exception 'muitos envios seguidos; espere alguns segundos' using errcode = 'P0001'; end if;
end $$;

-- ───────────────────────── chat ─────────────────────────
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  -- sussurro: só o autor e o destinatário leem
  to_user uuid references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index messages_room_idx on public.messages (room_id, created_at desc);

create function public.messages_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.user_id := auth.uid();
  new.created_at := now();
  if new.user_id is null or not public.is_room_member(new.room_id) then raise exception 'sala não encontrada' using errcode = 'P0002'; end if;
  if new.to_user is not null then
    if new.to_user = new.user_id then raise exception 'sussurro para si mesmo' using errcode = 'P0001'; end if;
    if not exists (select 1 from public.room_members where room_id = new.room_id and user_id = new.to_user) then
      raise exception 'destinatário não está na sala' using errcode = 'P0001';
    end if;
  end if;
  perform public.limite_envio('messages', new.room_id);
  return new;
end $$;
create trigger messages_guard before insert on public.messages for each row execute function public.messages_guard();

alter table public.messages enable row level security;
create policy "chat: membros leem o público e os próprios sussurros" on public.messages for select to authenticated
  using (public.is_room_member(room_id) and (to_user is null or user_id = auth.uid() or to_user = auth.uid()));
create policy "chat: membros escrevem" on public.messages for insert to authenticated
  with check (public.is_room_member(room_id) and user_id = auth.uid());
create policy "chat: autor ou mestre apaga" on public.messages for delete to authenticated
  using (user_id = auth.uid() or public.is_room_gm(room_id));
revoke all on public.messages from anon, authenticated;
grant select, delete on public.messages to authenticated;
grant insert (id, room_id, body, to_user) on public.messages to authenticated;

-- ───────────────────────── rolagens ─────────────────────────
create table public.rolls (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- 'mesa' = sorteada pelo servidor; 'ficha' = calculada pela ficha do jogador (Etapa 5)
  source text not null default 'ficha' check (source in ('mesa', 'ficha')),
  character_name text check (char_length(character_name) <= 80),
  label text check (char_length(label) <= 120),
  formula text not null check (char_length(formula) between 1 and 200),
  -- [{ "d": lados, "f": face, "s": 1 | -1, "k": "hope" | "fear" | ... }]
  dice jsonb not null,
  modifier int not null default 0 check (abs(modifier) <= 10000),
  total int not null,
  -- resultado interpretado pela ficha (ex.: com Esperança, crítico); livre, pequeno
  meta jsonb not null default '{}'::jsonb check (pg_column_size(meta) <= 4000),
  -- só o autor e o mestre veem
  private boolean not null default false,
  -- semente da animação 3D (Etapa 7); sempre definida pelo servidor
  seed bigint not null default 0,
  created_at timestamptz not null default now()
);
create index rolls_room_idx on public.rolls (room_id, created_at desc);

create function public.dados_ok(d jsonb) returns boolean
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
         or exists (select 1 from jsonb_object_keys(e) k where k not in ('d', 'f', 's', 'k'))
    )
$$;

create function public.semente() returns bigint
language sql volatile set search_path = '' as $$
  select ('x' || encode(extensions.gen_random_bytes(8), 'hex'))::bit(64)::bigint & 9007199254740991
$$;

create function public.rolls_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.user_id := auth.uid();
  new.created_at := now();
  new.seed := public.semente();
  -- só roll_dice() (que liga esta marca dentro da própria transação) grava rolagens 'mesa'
  new.source := case when current_setting('mesa.rolagem_servidor', true) = 'sim' then 'mesa' else 'ficha' end;
  if new.user_id is null or not public.is_room_member(new.room_id) then raise exception 'sala não encontrada' using errcode = 'P0002'; end if;
  if not public.dados_ok(new.dice) then raise exception 'dados inválidos' using errcode = 'P0001'; end if;
  if new.total <> new.modifier + (select sum(coalesce((e ->> 's')::int, 1) * (e ->> 'f')::int) from jsonb_array_elements(new.dice) e) then
    raise exception 'total não confere com os dados' using errcode = 'P0001';
  end if;
  perform public.limite_envio('rolls', new.room_id);
  return new;
end $$;
create trigger rolls_guard before insert on public.rolls for each row execute function public.rolls_guard();

alter table public.rolls enable row level security;
create policy "rolagens: membros veem as públicas; privadas só autor e mestre" on public.rolls for select to authenticated
  using (public.is_room_member(room_id) and (not private or user_id = auth.uid() or public.is_room_gm(room_id)));
create policy "rolagens: membros registram as próprias" on public.rolls for insert to authenticated
  with check (public.is_room_member(room_id) and user_id = auth.uid());
create policy "rolagens: mestre apaga" on public.rolls for delete to authenticated using (public.is_room_gm(room_id));
revoke all on public.rolls from anon, authenticated;
grant select, delete on public.rolls to authenticated;
grant insert (id, room_id, character_name, label, formula, dice, modifier, total, meta, private) on public.rolls to authenticated;

-- face aleatória sem viés (rejeição), com o gerador criptográfico do servidor
create function public.face(lados int) returns int
language plpgsql volatile set search_path = '' as $$
declare v bigint; lim bigint := (4294967296 / lados) * lados;
begin
  loop
    v := ('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint;
    if v < 0 then v := v + 4294967296; end if;
    if v < lim then return (v % lados) + 1; end if;
  end loop;
end $$;

-- rolagem livre na mesa: "2d6+1d8-1", "d20+3", "1d2+2d3". Sorteada aqui; o cliente não escolhe faces.
create function public.roll_dice(r uuid, formula text, label text default null, priv boolean default false) returns public.rolls
language plpgsql volatile security definer set search_path = '' as $$
declare
  f text := lower(regexp_replace(coalesce(formula, ''), '\s', '', 'g'));
  m text[];
  dados jsonb := '[]'::jsonb;
  modif int := 0;
  n int; lados int; sinal int; i int;
  linha public.rolls;
begin
  if not public.is_room_member(r) then raise exception 'sala não encontrada' using errcode = 'P0002'; end if;
  if f !~ '^[+-]?(\d{0,2}d\d{1,3}|\d{1,4})([+-](\d{0,2}d\d{1,3}|\d{1,4}))*$' or char_length(f) > 120 then
    raise exception 'fórmula inválida (exemplos: 2d6+3, d20, 1d2+2d3-1)' using errcode = 'P0001';
  end if;
  for m in select regexp_matches(f, '([+-]?)(?:(\d{0,2})d(\d{1,3})|(\d{1,4}))', 'g') loop
    sinal := case when m[1] = '-' then -1 else 1 end;
    if m[3] is not null then
      n := coalesce(nullif(m[2], '')::int, 1);
      lados := m[3]::int;
      if n < 1 then raise exception 'quantidade de dados inválida' using errcode = 'P0001'; end if;
      if lados not in (2, 3, 4, 6, 8, 10, 12, 20, 100) then
        raise exception 'dado d% não existe na mesa (use d2, d3, d4, d6, d8, d10, d12, d20 ou d100)', lados using errcode = 'P0001';
      end if;
      for i in 1..n loop
        dados := dados || jsonb_build_object('d', lados, 'f', public.face(lados), 's', sinal);
      end loop;
    else
      modif := modif + sinal * m[4]::int;
    end if;
  end loop;
  if jsonb_array_length(dados) = 0 then raise exception 'a fórmula precisa de pelo menos um dado' using errcode = 'P0001'; end if;
  if jsonb_array_length(dados) > 60 then raise exception 'no máximo 60 dados por rolagem' using errcode = 'P0001'; end if;
  perform set_config('mesa.rolagem_servidor', 'sim', true);
  insert into public.rolls (room_id, label, formula, dice, modifier, total, private)
  values (r, nullif(btrim(left(label, 120)), ''), f, dados, modif,
          modif + (select sum((e ->> 's')::int * (e ->> 'f')::int) from jsonb_array_elements(dados) e), priv)
  returning * into linha;
  perform set_config('mesa.rolagem_servidor', '', true);
  return linha;
end $$;

revoke execute on function public.limite_envio(text, uuid), public.messages_guard(), public.rolls_guard(), public.face(int),
  public.semente(), public.roll_dice(uuid, text, text, boolean), public.dados_ok(jsonb) from public, anon;
grant execute on function public.roll_dice(uuid, text, text, boolean) to authenticated;

alter publication supabase_realtime add table public.messages, public.rolls;
