-- Permissões das funções internas (descoberto ao criar o projeto de produção).
-- Projetos Supabase novos dão EXECUTE em funções novas do schema public a `authenticated` por padrão. As funções
-- abaixo são internas (gatilhos, cálculo de visão, sorteio, limites): ninguém as chama pela API. No mesa-teste elas
-- já estavam fechadas; aqui isso fica explícito para qualquer projeto. As funções que a mesa chama pela API continuam
-- com o grant explícito das migrações anteriores.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'dados_ok',
      'face',
      'fog_area',
      'fog_guard',
      'fog_notify',
      'guard_map_room',
      'handle_new_room',
      'handle_new_user',
      'horario_original',
      'light_blockers',
      'light_poly',
      'limite_envio',
      'messages_guard',
      'move_blockers',
      'new_invite_code',
      'recalc_vision',
      'rolls_guard',
      'room_characters_guard',
      'rooms_guard_active_map',
      'semente',
      'sheet_events_guard',
      'snapshots_guard',
      'tokens_guard',
      'tokens_notify',
      'vis_poly',
      'vision_on_darkness',
      'vision_on_map_change',
      'vision_on_token',
      'walls_notify'
    )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

-- e o mesmo para as funções que vierem depois: cada migração concede o que precisar
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
