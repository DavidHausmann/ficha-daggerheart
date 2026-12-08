# Projeto de produção `mesa`

Só as configurações de login que diferem do padrão. Aplicar com:

    npx -y supabase@3.5.0 config push --remote=<ref> --workdir supabase/producao --yes

O banco vem de `supabase/migrations/` (aplicadas em ordem) e as funções de `supabase/functions/mapa-tiles` e `mapa-tile-cut`.
O SMTP próprio (cadastro e recuperação de senha) é configurado no painel do Supabase, fora do repositório, porque leva a senha do provedor.

## E-mails em português

Os modelos de e-mail (cadastro, nova senha, troca de e-mail, link de acesso, convite e código) ficam em `supabase/templates/` e os assuntos em `config.jsonc`.
No plano gratuito, o Supabase só aceita modelos próprios **depois que o SMTP próprio estiver ligado**; antes disso, o `config push` é recusado com `entitlement_required`.
Ordem: configurar o SMTP da Brevo no painel → rodar o `config push` acima.
