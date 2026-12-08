# Etapa 1 — Fundação (contas, salas, convites, papéis)

Data: 07/12/2026 · Projeto Supabase de testes `mesa-teste` · Ficha publicada e personagens reais: **não tocados**.

## O que foi entregue

| Parte | Onde |
|---|---|
| Esquema, funções e regras de acesso (RLS) | `supabase/migrations/20261207120000_fundacao.sql` (aplicada no `mesa-teste`) |
| App da mesa (Vite + React + TypeScript), rota `/mesa/` | `mesa/` — `npm run dev` → http://localhost:5173/mesa/ |
| Testes automáticos de acesso | `tools/testes/rls_etapa1.py` |
| Ajudante de testes (confirmar/apagar conta, listar salas) | `tools/testes/admin_teste.py` |

Telas: entrar / criar conta / recuperar senha / nova senha; lista de salas; criar sala (quem cria vira mestre); entrar por código ou link;
sala com participantes em tempo real, indicador **Conectado / Reconectando / Desconectado**, convite (só mestre), gerar novo código,
renomear, promover/rebaixar, remover participante, sair, excluir sala (só o dono); perfil (nome na mesa) e sair da conta.

## Testes

### Regras de acesso — `rls_etapa1.py`: **29/29** (rodado de novo ao fim da etapa)
Inclui: intruso não vê sala/membros/perfis; jogador não lê o código do convite nem muda papéis; dono é sempre mestre e não pode ser removido;
código trocado invalida o antigo; mestre não exclui sala de outro dono.

### Ponta a ponta no navegador (mestre em `localhost`, jogador em `127.0.0.1` — sessões separadas)

| Verificação | Resultado |
|---|---|
| Erro de campo só aparece depois da interação; `aria-invalid` acompanha | passou |
| Mestre entra, cria sala, vê código | passou |
| Jogador sem sessão abre link de convite → aviso de convite → entra → cai direto na sala | passou |
| Mestre vê o jogador chegar sem recarregar | passou |
| Promover a mestre: jogador recebe o painel de convite na hora; rebaixar volta | passou |
| Gerar novo código: diálogo, Esc cancela sem efeito, confirmar troca; link antigo recusado | passou |
| Entrar colando o link inteiro com o código em minúsculas | passou |
| Remover jogador: diálogo; a tela do jogador mostra "não participa" na hora | passou |
| Renomear: o nome muda na tela do jogador sem recarregar | passou (após ajuste, abaixo) |
| Jogador sai pela confirmação; volta ao lobby | passou |
| Dono exclui sala: tela do jogador reage na hora | passou |
| Indicador de conexão com eventos offline/online | passou (ver limitação) |
| Sessão persiste ao recarregar; sair da conta limpa a sessão | passou |

### Ajustes feitos durante os testes
- **Renomear em tempo real**: a tabela `rooms` não entra na publicação Realtime de propósito (a linha inteira iria para os jogadores,
  incluindo o código de convite). O mestre envia um aviso Broadcast sem dados e os outros recarregam o nome pela API, que respeita as colunas permitidas.
- Indicador preso em "Reconectando…" ao voltar a rede com o canal ainda ativo — corrigido.
- Mensagens do Supabase para e-mail recusado traduzidas.
- Servidor de desenvolvimento passou a escutar em 127.0.0.1 (o Vite no Windows escutava só em IPv6).

## Pendências e dependências externas

| Item | Situação |
|---|---|
| Cadastro com confirmação por e-mail e recuperação de senha de ponta a ponta | **Depende de SMTP próprio.** O SMTP padrão do Supabase só envia para e-mails da equipe e recusa domínios de teste (`.local`, `example.com`). A tela e a tradução do erro foram testadas; o envio fica para quando configurarmos SMTP (ex.: Brevo, já usado pela Trama3D) — antes da produção. |
| Queda real de conexão (socket caindo e voltando) | Testado só por evento do navegador. O teste real de reconexão entra na Etapa 4c (presença) e na validação (Etapa 8). |
| Botão "Copiar link" | Não verificado automaticamente (área de transferência do painel). Tem alternativa: se a cópia falhar, o link aparece na tela. |
| Broadcast em canal público | Hoje só carrega um aviso sem dados. A partir da Etapa 2 (tokens, rolagens) os canais passam a ser privados, com regra de acesso em `realtime.messages`. |
| Migração registrada no histórico do Supabase | Aplicada via `db query`; registrar no histórico antes da produção (Etapa 9). |

Nada foi commitado nem publicado; a ficha em ficha.trama3d.app.br continua igual.
