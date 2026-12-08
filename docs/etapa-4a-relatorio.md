# Etapa 4a — Névoa e mapa protegido

Data: 07/12/2026 · Projeto Supabase de testes `mesa-teste` · Ficha publicada e personagens reais: **não tocados**. Nada commitado.

## O que foi entregue

| Parte | Onde |
|---|---|
| Tabela `fog` (por mapa), área revelada em PostGIS, validações, avisos pelo banco no canal da sala | `supabase/migrations/20261210120000_nevoa.sql` (aplicada) |
| Regras novas: tokens na névoa e portas longe da área revelada não chegam ao jogador; paredes só por `player_walls()`, recortadas | mesma migração |
| `mapa-tiles` entrega ao jogador só os tiles liberados; os de borda saem da versão recortada | `supabase/functions/mapa-tiles/index.ts` (publicada) |
| Máscara, pincel suave, classificação e recorte dos tiles, salvamento | `mesa/src/mesa/nevoa.ts` |
| Estado da névoa (mestre e jogador), fila de salvamento | `mesa/src/mesa/useNevoa.ts` |
| Ferramenta Névoa (N): Revelar/Cobrir × Pincel/Retângulo/Polígono, raio, dureza, Revelar tudo, Cobrir tudo, Ligar/Desligar | `mesa/src/mesa/ferramentaNevoa.tsx`, `Mesa.tsx` |
| Tiles do jogador renovados quando a névoa muda | `mesa/src/mesa/tiles.ts` |
| Testes | `tools/testes/etapa4a.cjs` |

## Como a proteção funciona

1. A **máscara** é uma imagem em tons de cinza: branco é revelado, preto é coberto, e cada pixel vale 4 px do mapa. Ela fica no bucket privado; só o mestre a lê.
2. O mestre pinta no próprio navegador. Ao soltar o traço, depois de meio segundo, o navegador dele faz o salvamento:
   1. **Classifica** cada tile de cada nível de zoom em três tipos:
      - todo revelado → o jogador recebe o original;
      - borda → o jogador recebe uma **versão já recortada**, com a névoa pintada em cima;
      - todo coberto → não existe para o jogador.
   2. Gera e envia os recortes que mudaram. Cada recorte leva no nome o hash da parte da máscara sob ele, então um recorte de uma névoa antiga nunca é reaproveitado.
   3. Envia a máscara e só então grava no banco: a classificação e a área revelada, em blocos de 32 px.
   4. Apaga os recortes e a máscara que deixaram de ser usados.
3. **O que o jogador recebe:**
   - **Tiles:** a função `mapa-tiles` consulta o banco com o login do jogador e assina só os tiles liberados. Para os de borda não existe caminho até o original.
   - **Tokens:** só os da área revelada. Os dele chegam sempre, mesmo na névoa.
   - **Portas:** só as da área revelada, com uma célula de margem.
   - **Paredes:** só os **trechos** dentro dessa mesma área, recortados no banco. Assim a planta do resto do mapa não vaza.
4. **Avisos:** o próprio banco avisa no canal da sala quando a névoa muda, quando uma parede muda e quando um token entra ou sai da névoa. Os jogadores então recarregam o que podem ver. Um token que entra na névoa some da tela deles.
5. **Arrasto ao vivo:** a posição de um token arrastado **dentro da névoa não é transmitida**. Isso vale também para a posição final. Os outros jogadores veem o token até a borda da área revelada, e depois ele some.

## Testes

### Acesso e regras — `etapa4a.cjs`: **44/44**
Usa um mapa com tiles falsos que dizem o que são ("ORIG" ou "JOG"), para provar qual arquivo saiu.
- **Tiles:**
  - o jogador recebe só os tiles que tocam a área revelada (T-S1);
  - o tile todo revelado vem do original; o de borda vem **sempre** do recorte, nos dois níveis de zoom;
  - o mestre recebe os originais;
  - o jogador não baixa tile oculto nem a máscara direto do Storage;
  - o intruso não recebe tiles.
- **Tokens:**
  - o token na névoa não chega e o visível chega;
  - o token do próprio jogador chega mesmo na névoa;
  - ao entrar e sair da névoa, o token some e volta, com aviso pelo banco.
- **Paredes:**
  - o jogador não lê a tabela;
  - a parede longa chega recortada até a margem;
  - o bloco preenchido parcialmente visível chega recortado e preenchido;
  - paredes totalmente cobertas não chegam;
  - a mudança de parede gera aviso.
- **Portas:** a porta na névoa não chega.
- **Validação:**
  - o jogador não lê nem altera a névoa;
  - marcas, chaves e faixas inválidas são recusadas, assim como máscara fora da pasta do mapa;
  - o intruso não sonda nem cria névoa de outra sala.
- **Paredes e portas intactas (T-N4):** continuam idênticas depois de editar a névoa.
- **Revelar, cobrir e desligar:**
  - revelar tudo → tudo chega;
  - cobrir tudo → só o próprio token;
  - desligar → volta ao normal.

### Regressão
Etapa 3: **32/32**, ajustada para receber as paredes por `player_walls()`. Etapa 2: **40/40**. Etapa 1: **29/29**.

### Ponta a ponta (mestre em `localhost`, jogador em `127.0.0.1`)
Mapa 1400×1000 com um quadrado **vermelho "secreto"** na área que ficaria coberta.

| Verificação | Resultado |
|---|---|
| Ligar névoa: jogador fica sem nenhum tile e vê só o próprio token | passou |
| Revelar retângulo + pincel com dureza 30%: a máscara faz degradê (255 → 189 → 58 → 0 em ~60 px) (T-N1, T-N3) | passou |
| Pixels dos tiles recebidos pelo jogador, nos dois níveis: **zero pixels vermelhos**; tiles de borda com névoa aplicada e degradê; a faixa de baixo, coberta, nem chega (T-S1) | passou |
| Ogro sai da névoa: aparece para o jogador; volta: some | passou |
| Arrasto ao vivo para dentro da névoa: só posições da área revelada saíram pelo canal (capturado no WebSocket do mestre); nenhum "fim" na névoa | passou |
| Porta perto da área revelada chega ao jogador; a da névoa não | passou |
| Trecho recortado da parede chega: o jogador é barrado (prévia vermelha, para em 525) | passou |
| Revelar tudo: paredes e portas idênticas no mestre (T-N4); o jogador recebe os originais (agora vê o vermelho) | passou |
| Cobrir tudo: tiles, portas e Ogro somem do jogador na hora | passou |
| Polígono revela a área; recarregar a página do mestre mantém a máscara | passou |
| Storage depois das edições: 3 recortes referenciados = 3 guardados, 1 máscara (sem sobras) | passou |
| Desligar névoa: o jogador volta a ver tudo | passou |
| Excluir a sala: salas, névoas e arquivos de mapa zerados | passou |

## Decisões
| Plano | Feito | Por quê |
|---|---|---|
| Tabela `fog_masks` (blocos raster no banco) | Máscara como imagem no Storage + tabela `fog` com a classificação dos tiles e a área revelada | O raster fica onde as imagens já ficam (privado); o banco guarda só o necessário para filtrar. |
| "Recalcular a região liberada a cada movimento" (Edge Function) | Regras do banco e gatilhos | Sem escuridão (4b) a região liberada só muda quando a névoa muda. O banco filtra direto e avisa os clientes. |
| Edge Function `map-tiles` | A mesma `mapa-tiles` da Etapa 2, agora filtrando | — |

## Limitações e pendências
| Item | Situação |
|---|---|
| Degradê do pincel | O traço soma carimbos, então o degradê real fica um pouco mais duro que a dureza escolhida. Dá para ajustar se você quiser bordas mais macias. |
| Precisão da área revelada | Para tokens e portas a área é medida em blocos de 32 px. Um token na beira da névoa pode aparecer quando está até 32 px dentro dela. Os **tiles** usam a máscara exata. |
| Desfazer | Não há desfazer na névoa; cubra ou revele de novo. |
| Escuridão e visão dos tokens | Etapa 4b. A área liberada passa a ser névoa ∩ visão. |
| Dois mestres editando a névoa ao mesmo tempo | O último salvamento vence. |
| Conferência visual | O painel do navegador continuou estreito. A verificação foi feita por pixels, DOM e banco. Vale você pintar a névoa com o mouse e olhar a tela do jogador. |
