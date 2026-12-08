# Projeto de produção `mesa`

Só as configurações de login que diferem do padrão. Aplicar com:

    npx -y supabase@3.5.0 config push --remote=<ref> --workdir supabase/producao --yes

O banco vem de `supabase/migrations/` (aplicadas em ordem) e as funções de `supabase/functions/mapa-tiles` e `mapa-tile-cut`.
O SMTP próprio (cadastro e recuperação de senha) é configurado no painel do Supabase, fora do repositório, porque leva a senha do provedor.
