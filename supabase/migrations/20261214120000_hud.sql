-- Etapa 6: HUD. Token ligado ao personagem vinculado e aviso para recarregar o HUD quando a visibilidade muda.

-- ───────────────────────── token ↔ personagem ─────────────────────────
-- Só o mestre liga um token a um personagem (o jogador continua só movendo pelo move_token).
-- Desvincular o personagem solta o token (set null); o token continua no mapa.
alter table public.tokens add column room_character_id uuid references public.room_characters (id) on delete set null;
create index tokens_rc_idx on public.tokens (room_character_id) where room_character_id is not null;
grant insert (room_character_id) on public.tokens to authenticated;
grant update (room_character_id) on public.tokens to authenticated;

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
    -- ligar a um personagem sem controlador definido: quem joga o personagem passa a mover o token
    if new.controlled_by is null then new.controlled_by := dono; end if;
  end if;
  -- confere o controlador só quando ele muda (a saída de um membro não pode travar a cascata)
  if new.controlled_by is not null and (tg_op = 'INSERT' or new.controlled_by is distinct from old.controlled_by)
     and not exists (select 1 from public.room_members where room_id = new.room_id and user_id = new.controlled_by) then
    raise exception 'controlador precisa ser participante da sala' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and not public.is_room_gm(old.room_id) and coalesce(current_setting('mesa.sistema', true), '') <> '1' then
    if (new.name, new.size, new.color, new.image_path, new.controlled_by, new.hidden, new.map_id, new.room_id,
        new.vision, new.light, new.light_angle, new.light_dir, new.room_character_id)
       is distinct from (old.name, old.size, old.color, old.image_path, old.controlled_by, old.hidden, old.map_id, old.room_id,
        old.vision, old.light, old.light_angle, old.light_dir, old.room_character_id) then
      raise exception 'apenas o mestre' using errcode = '42501';
    end if;
    if (new.x, new.y) is distinct from (old.x, old.y) and coalesce(current_setting('mesa.mover', true), '') <> '1' then
      raise exception 'movimento só pela mesa (move_token)' using errcode = '42501';
    end if;
  end if;
  new.updated_at = now();
  return new;
end $$;

-- ───────────────────────── avisos do HUD ─────────────────────────
-- Quando um personagem deixa de ser visível para alguém (ficou privado, foi desvinculado), o Realtime não manda
-- nada a quem perdeu o acesso. O banco avisa a sala para recarregar o HUD; cada um relê só o que a RLS deixa.
create function public.personagens_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send('{}'::jsonb, 'personagens-alterados', 'sala:' || coalesce(new.room_id, old.room_id)::text, true);
  return null;
end $$;
create trigger personagens_notify after insert or update or delete on public.room_characters
  for each row execute function public.personagens_notify();

-- quem sai (ou é removido) da sala leva o personagem vinculado junto e deixa de controlar os tokens
-- (mesa.sistema: libera o tokens_guard só dentro deste gatilho, quando quem sai é o próprio jogador)
create function public.membro_saiu() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('mesa.sistema', '1', true);
  update public.tokens set controlled_by = null where room_id = old.room_id and controlled_by = old.user_id;
  delete from public.room_characters where room_id = old.room_id and user_id = old.user_id;
  perform set_config('mesa.sistema', '', true);
  return null;
end $$;
create trigger membro_saiu after delete on public.room_members
  for each row execute function public.membro_saiu();

revoke execute on function public.personagens_notify(), public.membro_saiu() from public, anon, authenticated;
