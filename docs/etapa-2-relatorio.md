# Etapa 2 — Mapa e tokens

Data: 08/12/2026 · Projeto Supabase de testes `mesa-teste` · Ficha publicada e personagens reais: **não tocados**. Nada commitado.

## O que foi entregue

| Parte | Onde |
|---|---|
| Tabelas `maps` e `tokens`, mapa ativo da sala, regras de acesso, buckets privados `mapas` e `tokens`, canal Realtime privado por sala | `supabase/migrations/20261208120000_mapas_tokens.sql` (aplicada) |
| Edge Function `mapa-tiles` (assina os tiles com o login do usuário) | `supabase/functions/mapa-tiles/index.ts` (publicada) |
| Corte do mapa em tiles no navegador do mestre, carregamento por nível de zoom | `mesa/src/mesa/tiles.ts` |
| Mesa: zoom no cursor, arrastar, pinça, teclado, grade, tokens com arrasto ao vivo | `mesa/src/mesa/Mesa.tsx` |
| Painéis do mestre: mapas + grade; token (criar/editar/ocultar/excluir) | `mesa/src/mesa/PainelMapas.tsx`, `PainelToken.tsx` |
| Canal único da sala (banco + broadcast + estado da conexão) | `mesa/src/sala/canal.ts` |
| Testes de acesso | `tools/testes/etapa2.cjs` |

**Como o mapa é protegido já nesta etapa:** o mestre envia a imagem, o navegador dele corta em tiles de 512 px (vários níveis de zoom; lado máximo 8192 px) e envia ao bucket privado. Jogadores não leem o bucket: pedem à função `mapa-tiles`, que lê o mapa **com o login do jogador** (as regras do banco só liberam o mapa ativo) e devolve links de 10 minutos. Na Etapa 4a essa mesma função passa a filtrar pela névoa.

**Quem pode o quê:** mestre cria/edita tudo; jogador vê só o mapa ativo e os tokens visíveis dele, e só **move** os tokens que controla (um gatilho no banco recusa qualquer outra mudança).

## Testes

### Acesso — `etapa2.cjs`: **40/40** · Etapa 1 rodada de novo: **29/29**
Inclui: jogador vê só o mapa ativo; não baixa, não lista nem envia tiles direto do Storage; a função recusa mapa inativo (404), intruso (404), sem login (401) e mapa não pronto (409); jogador vê só tokens visíveis do mapa ativo; move o próprio token mas não o de outro; não renomeia, não oculta, não troca o controlador, não apaga, não cria; controlador precisa ser participante; mapa ativo e tokens não podem apontar para mapa de outra sala; **intruso é recusado no canal privado** e não recebe nada; **mudança em token oculto não chega ao jogador**.

### Ponta a ponta (mestre em `localhost`, jogador em `127.0.0.1`)

| Verificação | Resultado |
|---|---|
| Enviar mapa 3000×2000 → 32 tiles em 3 níveis; vira o mapa ativo | passou |
| Jogador recebe o mapa pela função e a grade configurada (100 px) | passou |
| Zoom no cursor (o ponto sob o cursor fica parado); arrastar o fundo; troca de nível de tiles com o zoom | passou |
| Token com imagem (reduzida a 256 px), tamanho 1 encaixa no centro da célula; tamanho 2 no vértice | passou |
| Jogador vê o token dele marcado como "seu" e o do mestre sem poder mover; não vê o oculto | passou |
| Mestre arrasta: o jogador vê a posição intermediária ao vivo; ao soltar grava encaixado (1100, 900) | passou |
| Jogador arrasta o próprio token: encaixa e o mestre vê; tentar arrastar o do mestre não faz nada | passou |
| Ocultar token: some da tela do jogador; reexibir: volta | passou |
| Setas do teclado movem o token selecionado uma célula | passou |
| Segundo mapa: prévia só para o mestre; "Mostrar aos jogadores" troca a tela do jogador na hora | passou |
| Excluir mapa ativo: arquivos apagados do Storage; jogador vê "o mestre ainda não mostrou um mapa" | passou |
| Excluir a sala: tela do jogador reage; Storage, mapas, tokens e salas ficam zerados | passou |

### Ajustes feitos durante os testes
- O carregador de tiles era descartado pelo ciclo duplo de efeitos do React em desenvolvimento e nenhum tile aparecia — agora é criado dentro do efeito.
- Campos numéricos da grade corrigiam o valor a cada tecla (digitar 45 virava 85) — agora aceitam a digitação e só aplicam valores válidos.
- Captura do ponteiro protegida (evita erro quando o ponteiro já foi liberado).
- Excluir a sala agora apaga antes os arquivos do Storage (o banco apaga mapas e tokens em cascata, mas não os arquivos).

## Limitações e pendências

| Item | Situação |
|---|---|
| Conferência visual fina (emendas entre tiles, nitidez) | O painel do navegador desta sessão estava estreito demais para inspecionar; tudo foi verificado pelo DOM (tamanhos e posições dos tiles). Vale você abrir e olhar. |
| Arrasto ao vivo é efêmero e não autenticado por token | Um participante poderia mandar uma posição falsa **temporária** de um token visível; a posição gravada é sempre validada pelo banco. Tokens ocultos nunca são transmitidos. |
| Canais públicos ainda permitidos no projeto | A mesa usa só canal privado. Desligar "acesso público" do Realtime no painel do Supabase antes da produção. |
| Mapas acima de 8192 px | São reduzidos ao enviar (limite de memória dos navegadores). |
| Dependências externas | Supabase Storage (buckets privados), Edge Functions e Realtime. |
