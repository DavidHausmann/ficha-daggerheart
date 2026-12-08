-- Visita semanal do GitHub Actions (.github/workflows/manter-mesa-ativa.yml) para o plano gratuito
-- do Supabase não suspender o projeto por inatividade. Não lê nenhuma tabela: só devolve a hora do servidor.
create or replace function public.manter_ativo()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select now() $$;

revoke execute on function public.manter_ativo() from public;
grant execute on function public.manter_ativo() to anon, authenticated;
