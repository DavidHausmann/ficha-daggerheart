# Etapa 6 — HUD dos personagens

Status: **concluída** no projeto `mesa-teste`, com personagens fictícios. Não toca a ficha.

## O que foi entregue

- **HUD na mesa**:
  - É uma faixa recolhível no canto inferior esquerdo do mapa, com um cartão compacto por personagem vinculado. O seu aparece primeiro.
  - Cada cartão mostra retrato (ou iniciais), nome, nível e classe, PV, Estresse e Esperança em caixas, condições, forma, e um ponto que indica se a ficha está aberta e conectada.
  - Clicar no cartão seleciona o token ligado ao personagem.
- **Painel "Personagens"** (botão na barra do topo):
  - cartões completos, com subclasse, jogador, Evasão, Limiares e Armadura;
  - **log de atualizações** ("PV 1 → 2 · alteração manual", "PV 1 → 3 · recebeu 12 de dano (limiar maior)"), filtrável por personagem;
  - o mestre pode apagar entradas do log.
- **Token ligado ao personagem**:
  - No painel do token, o mestre escolhe "Personagem (HUD)".
  - O token passa a mostrar duas barras finas: PV restantes e Estresse marcado.
  - Se o token não tinha controlador, quem joga o personagem passa a movê-lo.
- **Banco** (`supabase/migrations/20261214120000_hud.sql`):
  - `tokens.room_character_id`, que só o mestre altera; o servidor confere que o personagem é da mesma sala.
  - Aviso `personagens-alterados` enviado pelo banco, que faz cada pessoa reler o HUD.
  - Gatilho de saída da sala: quem sai, ou é removido, leva o personagem vinculado junto e deixa de controlar os tokens.
- **Teste**: `tools/testes/etapa6.cjs` (14 verificações).

## Decisões de projeto

- **O HUD só mostra o que a RLS libera.** Personagem privado aparece só para o dono e o mestre, no cartão, nas barras do token e no log. Para quem não pode ver o personagem, o token aparece sem barras; o id do vínculo no token não revela nada.
- **Aviso do banco quando a visibilidade muda.** O Realtime não avisa quem *perdeu* acesso a uma linha. Sem o aviso, um jogador continuaria vendo o último estado de um personagem que ficou privado. O aviso não leva dados; cada cliente relê só o que pode ver.
- **Mesa e ficha na mesma presença.** O Conector entra no canal com `ficha: true`.
  - "Sala (x/y)" e os pontos do painel da sala contam só quem está com a **mesa** aberta.
  - O ponto do HUD indica a **ficha** aberta.
  - Fechada, o HUD mostra a última atualização recebida.
- **Barras no token: PV restantes e Estresse marcado**, as duas informações que mais importam em combate. Esperança e Armadura ficam no cartão.
- **Correção no `tokens_guard`.**
  - O guard confere o controlador do token só quando ele muda.
  - Antes, remover da sala um jogador que controlava um token ligado desfazia a operação inteira: a cascata soltava o token, e o guard recusava porque o controlador já não era da sala.
  - O gatilho de saída usa a marca `mesa.sistema`, só durante a própria execução, para liberar os tokens mesmo quando quem sai é o próprio jogador.

## Testes

### Banco — `etapa6.cjs`: **14/14**

- O mestre cria um token ligado e liga um token existente. Sem controlador, quem joga o personagem passa a mover.
- O jogador não desliga o token do personagem. Personagem de outra sala é recusado.
- O jogador vê a ligação e move o token ligado ao seu personagem.
- **T-H2**: o PV alterado chega ao mestre em **~90 ms** pelo Realtime. Um usuário de outra sala não recebe.
- Mudar a visibilidade gera o aviso `personagens-alterados`.
- Jogador removido da sala: o personagem sai junto, e o token fica no mapa sem a ligação e sem o controlador.

Regressão, porque o `tokens_guard` mudou:

| Teste | Resultado |
|---|---|
| Etapa 1 (RLS) | 29/29 |
| Etapa 2 | 40/40 |
| Etapa 3 | 32/32 |
| Etapa 4a | 44/44 |
| Etapa 4b | 38/38 |
| Etapa 5 | 44/44 |

### No navegador

Três abas: mestre, jogador, e a ficha de teste com "TESTE Bardo" vinculado.

| Teste | Resultado |
|---|---|
| T-H1 HUD = ficha | Nv 3 · Bardo (Trovador), Evasão 10, Limiares 9/16, PV 1/5, Estresse 2/6, Esperança 3/6, Armadura 1/3: iguais à ficha |
| T-H2 ao vivo | "Marcar 1 PV" na ficha → HUD do mestre mudou em **588 ms** (inclui os 350 ms que o Conector espera para juntar mudanças) |
| Log com causa | "PV 1 → 2 · alteração manual" apareceu no painel do mestre |
| Barras no token | "PV 3 de 5; Estresse 2 de 6" no token Herói, para o mestre e para o jogador |
| Ligar token pelo painel | O seletor "Personagem (HUD)" lista "TESTE Bardo — Jogador (teste)"; salvar liga |
| Presença | Com só a ficha aberta, o mestre vê "Sala (1/2)" e o ponto do HUD "ficha aberta". Com a mesa do jogador aberta, "Sala (2/2)" |
| Clique no cartão | Seleciona o token "Herói (seu)" e destaca o cartão |
| Layout 1280×800 | O HUD (216×156 px) não encosta nas ferramentas do mestre nem no zoom |

## Limitações

- O HUD mostra no máximo 20 caixas por trilha; valores maiores aparecem só no número.
- O log guarda os 200 eventos mais recentes da sala na tela. O banco guarda todos, enquanto o personagem estiver vinculado.
- Desvincular o personagem apaga o snapshot e o log dele (cascata). As rolagens ficam no histórico, sem o vínculo.
