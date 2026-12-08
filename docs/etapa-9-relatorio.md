# Etapa 9 — Produção

Status: **mesa publicada** em https://ficha.trama3d.app.br/mesa/ e **Conector ligado** na ficha publicada (08/12/2026).

## O que foi feito

| Item | Situação |
|---|---|
| Projeto Supabase `mesa` (plano gratuito, sa-east-1) | Criado. Ref `oumqznitrnpoajuikpid` |
| Banco | 9 migrações aplicadas (inclui a nova `20261215120000_permissoes_funcoes.sql`, que tira o EXECUTE padrão das funções internas). Edge Functions publicadas. Paridade de esquema com `mesa-teste` conferida |
| Auth | `site_url` e redirecionamentos para `/mesa/`, senha mínima de 8, confirmação de e-mail ligada (`supabase/producao/`) |
| Validação em produção | Baterias rodadas com contas temporárias, depois apagadas. Produção está vazia: 0 usuários, 0 salas, 0 arquivos |
| Mesa em `/mesa/` | `npm run build:producao` (em `mesa-app/`) gera `mesa/` com a URL e a chave pública de produção |
| Conector na ficha | `index.html` e `404.html` carregam `/mesa/conector.js`; `owlbear-combate.js` mostra "Mesa vinculada" quando há vínculo |
| Commit e push | `main` (GitHub Pages) e `mesa-dev` |
| Conferência ao vivo | Ficha abre como antes, painel "Mesa" aparece com "sem login", `/mesa/` abre o login, sem erros no console |

A ficha sem vínculo funciona exatamente como antes: o Conector só age quando a pessoa entra na mesa e vincula um personagem.

## Pendente: SMTP próprio (ação sua)

Sem SMTP próprio, o Supabase só envia e-mail de confirmação para membros da organização. **Jogadores reais não conseguem confirmar o cadastro até isso ser feito.**

1. Crie uma conta num provedor de e-mail transacional (ex.: Brevo, plano gratuito com 300 e-mails/dia) e valide o domínio `trama3d.app.br` (registros SPF/DKIM no DNS).
2. No painel do Supabase, projeto **mesa** → Authentication → **Emails → SMTP Settings** → ative "Enable custom SMTP" e preencha host, porta, usuário, senha, remetente (ex.: `mesa@trama3d.app.br`) e nome ("Mesa Daggerheart").
3. Em Authentication → Rate Limits, ajuste o limite de e-mails por hora (o padrão com SMTP próprio é 30).
4. Teste criando uma conta em https://ficha.trama3d.app.br/mesa/.

## Migração de personagens para a conta

Continua **opcional e para depois**, sempre com backup exportado antes. O Conector não depende dela: a ficha segue guardando os personagens no navegador.

## Como atualizar a produção

```sh
cd mesa-app && npm run build:producao   # gera ../mesa/
sh tools/testes/validar.sh              # baterias em mesa-teste
```

Migrações novas: aplicar primeiro em `mesa-teste`, validar e só então em `mesa` (ver `supabase/producao/LEIAME.md`).

## Observação

O plano gratuito pausa o projeto após 7 dias sem uso. Se as sessões forem regulares, considere o plano Pro (cerca de US$ 25/mês).
