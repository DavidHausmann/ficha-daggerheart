# Etapa 3 — Paredes, portas e movimento

Data: 07/12/2026 · Projeto Supabase de testes `mesa-teste` · Ficha publicada e personagens reais: **não tocados**. Nada commitado.

## O que foi entregue

| Parte | Onde |
|---|---|
| Tabelas `walls` e `doors` (pontos em JSON; geometria PostGIS gerada no banco), regras de acesso, tempo real | `supabase/migrations/20261209120000_paredes_portas.sql` (aplicada) |
| Função `move_token` no banco: valida o caminho e para o token antes da parede ou porta fechada | mesma migração |
| Gatilho: jogador só muda posição por `move_token` (gravação direta de x/y é recusada) | mesma migração (`tokens_guard`) |
| Geometria no cliente (mesma regra do servidor, para a resposta ser imediata) | `mesa/src/mesa/geo.ts` |
| Ferramentas de desenho: Selecionar (V), Parede (W), Retângulo (R), Livre (F), Porta (D) | `mesa/src/mesa/desenho.tsx`, `Mesa.tsx` |
| Painel da parede/porta (bloqueia movimento, bloqueia luz, preenchida; abrir/fechar; excluir) | `mesa/src/mesa/PainelParede.tsx` |
| Sala: carrega e sincroniza paredes e portas; seleção única (token, parede ou porta) | `mesa/src/Sala.tsx` |
| Testes | `tools/testes/etapa3.cjs` |

### Como desenhar
- **Parede**: clique ponto a ponto. Enter ou duplo clique termina; clicar no 1º ponto (ou C) fecha o contorno; Backspace desfaz o último ponto; Esc cancela.
- **Retângulo**: arraste. Gera um bloco fechado e preenchido (não se entra nele).
- **Livre**: arraste à mão. O traço é simplificado; termina perto do início (ou com C) e fecha o contorno.
- **Porta**: com grade, um clique cria a porta numa aresta de célula e o arraste cria várias arestas. Sem grade, ela encaixa na parede mais próxima: o clique cria uma célula de comprimento e o arraste aceita comprimento livre, com mínimo de 0,5 m.
- **Encaixe**: com grade, as pontas vão para os vértices e Shift desliga o encaixe. Sem grade, as pontas são puxadas (ímã de 10 px de tela) para as pontas que já existem.
- Espaço + arrastar ou o botão do meio move o mapa durante o desenho. Delete exclui a parede ou porta selecionada.

### Regras de movimento
- **Jogador**: o banco calcula o trajeto e, se ele cruza uma parede que bloqueia ou uma porta fechada, o token para antes dela, à distância do seu raio. Ele também não termina dentro de um bloco preenchido. A porta aberta "abre" a parede embaixo dela.
- **Mestre**: move livremente, atravessando paredes.
- O cliente faz a mesma conta antes de enviar: a prévia do caminho fica vermelha quando há bloqueio, e o token encaixa na última célula livre. O servidor decide de verdade.

## Decisões diferentes do plano
| Plano | Feito | Por quê |
|---|---|---|
| Edge Function `move-token` | Função SQL `move_token` (SECURITY DEFINER) | Valida e grava na mesma transação, com o token travado (`for update`). Não tem ida e volta extra nem partida a frio, e o PostGIS já está no banco. `docs/arquitetura-mesa.md` foi atualizado. |
| — | Jogadores recebem as paredes do mapa ativo (não são desenhadas para eles) | O cliente precisa delas para a prévia e o encaixe imediatos. Na **Etapa 4a** isso passa a ser limitado à área revelada, para que o traçado das paredes não entregue a forma de salas ainda ocultas. |

## Testes

### Acesso e regras — `etapa3.cjs`: **32/32** · regressão: Etapa 2 **40/40**, Etapa 1 **29/29**
O que os testes cobrem:
- Criar os três tipos de parede e relê-los, e recusar pontos inválidos.
- Jogador: vê só as paredes e portas do mapa ativo e não cria, edita nem apaga paredes ou portas.
- Movimento:
  - A parede bloqueia, e quem chama a API direto também é parado.
  - Porta fechada bloqueia e porta aberta deixa passar.
  - O jogador recebe pelo tempo real a porta abrindo.
  - Não se termina dentro de um bloco preenchido.
  - O mestre atravessa; o jogador não move o token do mestre.
- Intruso é recusado; o destino é limitado ao mapa; paredes não podem apontar para um mapa de outra sala.
- A gravação direta de x/y pelo jogador é recusada (42501).

### Ponta a ponta (mestre em `localhost`, jogador em `127.0.0.1`, mapa 1400×1000, grade 70)

| Verificação | Resultado |
|---|---|
| Parede ponto a ponto com encaixe na grade (702,138 → 700,140) | passou |
| Retângulo → bloco fechado e preenchido nos vértices da grade | passou |
| Traço livre terminando perto do início → contorno fechado, simplificado para 3 pontos | passou |
| Selecionar parede → painel "Bloco"; Delete exclui | passou |
| Porta com grade: clique = 1 aresta (70 px), arraste = 2 arestas | passou |
| Porta sem grade: clique = 1 célula sobre a parede; arraste curto → mínimo 0,5 m (23,3 px) | passou |
| Ímã sem grade: ponta a 7 px da existente gruda nela | passou |
| Recarregar: 4 paredes, 5 portas e a grade continuam | passou |
| Jogador: vê as portas e não vê as paredes nem as ferramentas; o botão de porta fica desabilitado para ele | passou |
| Jogador arrasta através da porta fechada: prévia vermelha, para em 665 (parede em 700, raio 35) | passou |
| Mestre abre a porta: o jogador vê aberta na hora e atravessa | passou |
| Depois de atravessar, para em 805 antes do bloco preenchido (840) | passou |
| Trecho de parede sem porta bloqueia (para em 665) | passou |
| Mestre fecha a porta: o jogador vê fechada e volta a ser barrado | passou |
| Mestre arrasta o token sem bloqueio | passou |

### Problemas encontrados e corrigidos
- **Falha de segurança:** um token sem controlador (`controlled_by` nulo) fazia a checagem de permissão dar NULL em vez de "não". Com isso, um jogador podia mover o token do mestre. A checagem agora é `coalesce(..., false)`, e há um teste para isso.
- `move_token` falhava com "coluna ambígua" por causa de um nome de variável igual a uma coluna do PostGIS (renomeada).
- O teste da diagonal esperava um ponto de parada errado (o teste foi corrigido, a função estava certa).

## Limitações e pendências

| Item | Situação |
|---|---|
| Paredes do mapa ativo chegam aos jogadores | Não são desenhadas para eles, mas estão nos dados. Na Etapa 4a ficarão limitadas à área revelada. |
| `blocks_light` | Fica gravado e editável, mas só tem efeito na Etapa 4b (luz e visão). |
| Arrastar o bloco/vértices de uma parede já criada | Não há edição de pontos: exclua e redesenhe. Dá para incluir depois, se fizer falta. |
| Conferência visual fina | O painel do navegador desta sessão continuou estreito; os testes foram feitos com eventos de ponteiro e conferidos pelo DOM e pelo banco. Vale você abrir e desenhar algumas paredes com o mouse. |
