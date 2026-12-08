# Etapa 0 — provas de conceito (relatório)

Data: 07/12/2026. Ambiente: cópia isolada da ficha em `http://localhost:8766` (outra origem → IndexedDB separado) e protótipos em `http://127.0.0.1:8767`. A ficha publicada, o app instalado e os personagens reais **não foram lidos nem alterados**. Nada foi publicado.

## Resumo

| Prova | Resultado |
|---|---|
| T-0A — valores calculados sem ler a tela | **Aprovado** |
| Fontes de eventos com causa | **Parcial** — ver abaixo |
| Fórmula livre em ataques e danos | **Aprovado** (homebrew de armas + avaliador da ficha) |
| Dados físicos caindo na face recebida | **Aprovado** — 540 dados, 0 divergências |
| Tiles do mapa com URL assinada (T-S1) | **Aprovado** — 8/8 verificações |

## 1. Valores calculados (T-0A)

- A ficha calcula tudo numa função interna e entrega o resultado (`d`) como prop ao painel de combate (`DhCombatEntry`, renderizado pelo `owlbear-combate.js`, que é legível). Props recebidas: `{ p: personagem, c: catálogo, d: derivados, alterar, abrir, avisar }`.
- `d` traz, com origem de cada parcela (`{ total, partes: [{ fonte, valor }] }`): `evasao`, `valorArmadura`, `espacosArmadura`, `limiarMaior`, `limiarGrave`, `pvMax`, `estresseMax`, `esperancaMax`, além de classe, subclasse, domínios, traços, proficiência, armas, habilidades e forma bestial.
- **Teste**: 5 personagens fictícios (Guardião nv1 cota de malha, Bardo nv3 couro, Druida nv2 gibão, Ladino nv5 sem armadura, Guerreiro nv7 cota de malha). Nível, Evasão, Armadura, espaços, limiares, PV, Estresse e Esperança capturados **bateram 100% com a tela**.
- **Ao vivo**: marcar 1 PV na tela atualizou a captura, a tela e o IndexedDB juntos (PV 1 → 2).
- **Limite**: a captura acontece enquanto a página da ficha do personagem está aberta (é onde o painel existe). Mudanças feitas no Criador são publicadas na próxima abertura da ficha. Não é preciso ler a tela.

## 2. Eventos com causa

| Origem | Como capturar | Confiabilidade |
|---|---|---|
| Ataque (acerto, Esperança ganha, Estresse limpo no crítico), dano causado, forma bestial | `registroCombateOwlbear` no personagem, escrito pelo `owlbear-combate.js` (legível): `kind` `attack`/`damage`/`shape`, título, resultado, `hopeGained`, `stressCleared` | Alta |
| Gasto de Esperança em habilidades do painel de combate | função `spendHope` do mesmo script | Alta |
| **Dano recebido** (“Calcular dano recebido”) | Fica no código compilado. O painel (`aside.painel`) mostra o dano digitado, a gravidade (“Dano Maior”), “MARCAR 1 ESPAÇO DE ARMADURA” e “MARCAR 2 PV”; dá para anotar esses dados no clique em **Aplicar** | Média (depende do texto do painel) |
| Botões de habilidade da ficha (ex.: “Linha de Frente: Gaste 3 Esperança…”) | texto do último botão clicado até 1 s antes da mudança | Média |
| +/− manuais, descanso, condições | diferença entre snapshots + título do painel aberto (“Descanso”, “Condições”) | Diferença: alta; causa: média |

Proposta: a causa vem das fontes de alta confiabilidade quando existirem; o enriquecimento pela tela é só complemento e, se falhar, o log mostra a diferença (“PV 2 → 3, alteração manual”) — nunca deixa de registrar a mudança.

## 3. Fórmulas de dados

- O avaliador da ficha (`window.__dhNt`) valida com `^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$`: aceita `1d2 + 2d3`, `d2+2d3-1`, `1d12 - 1d4`, `2d6-1d4+2`.
- Com proficiência, a ficha multiplica **só o primeiro termo de 1 dado**: `d8+1` (prof. 2) → `2d8+1`; `1d2 + 2d3` → `2d2 + 2d3`; `2d6-1d4+2` fica igual. A mesa usará exatamente o que a ficha calcular.
- O campo de dano das **armas homebrew** aceita fórmulas livres (exemplo da própria ficha: `d8+d6`). Ou seja, ataques e danos com fórmula livre já funcionam pela ficha; falta só a mesa aceitar **D2 e D3** — o bridge atual recusa (`aceita D4, D6, D8, D10, D12 ou D20`), e o Conector vai liberar.

## 4. Dados físicos com face pré-definida

Protótipo: `tools/poc/dados.html` (Three.js + cannon-es).

- Simula a trajetória antes (física completa: gravidade, impulso, rotação, quique, atrito, colisão com o chão, bordas e entre dados), lê qual face parou para cima e aplica ao modelo visual, **desde o primeiro quadro**, uma **rotação de simetria do próprio sólido** que leva a face recebida para aquela posição. Como é uma simetria, o formato é idêntico: só os números mudam de lugar. O dado para no valor certo sem giro nem troca no fim.
- Dado inclinado sobre outro: a trajetória é descartada e outra é calculada (média de 0,5 nova tentativa por rolagem, invisível).
- **Bateria**: 120 rolagens com 1 a 8 dados misturando Esperança, Medo, D20, D10, D8, D6, D2 e D3 = **540 dados, 0 divergências, 0 falhas**. Duração: mediana 3,6 s, 90% em até 5,3 s.
- Visual conferido (Esperança marfim/dourado, Medo vermelho/preto, D20 e D10 no mesmo acabamento).
- **A melhorar na Etapa 7**: números do D10 pequenos; orientação dos números em cada face; D4 (que se lê pelo vértice) ainda não implementado; a animação em tempo real precisa ser vista com o navegador em primeiro plano (o teste automático aplicou o quadro final); paleta do D20 é provisória até recebermos o “D20 art”.

## 5. Tiles do mapa com URL assinada (T-S1)

**Aprovado — 8/8 verificações**, no projeto Supabase `mesa-teste`.

Montagem (`tools/poc/tiles_poc.py` + Edge Function `supabase/functions/map-tiles`):

- Mapa de teste 1024×768 com **áreas secretas em vermelho puro** fora da região revelada (uma delas dentro de um tile de borda), fatiado em 12 tiles de 256 px.
- Duas versões no bucket **privado** `mapas-teste`: `gm/` (original) e `jogador/` (névoa já aplicada: pixel oculto = preto).
- A função recebe a lista de tiles, lê a região liberada e assina (validade de 30 s) **só** tiles da versão `jogador/` que tocam essa região. Ela não tem nenhum caminho para assinar a versão `gm/`.

Resultado, testando como jogador (só com a chave pública):

| Verificação | Resultado |
|---|---|
| Pedir os 12 tiles | só 6 liberados; 6 negados (inteiramente ocultos) |
| Pixels secretos nos tiles recebidos | nenhum, inclusive no tile de borda |
| Baixar o tile original direto do Storage | recusado (400) |
| URL pública do bucket | recusada (400) |
| Listar o bucket | 0 itens |
| Pedir a versão do mestre pela função | nada liberado |
| Usar a URL assinada depois de expirar | recusada |

Limites desta prova: a região liberada vem de um arquivo fixo e o pedido usa a chave pública, sem login. Na versão final (Etapa 4a), a função verifica o usuário e a sala, e a região vem do banco (névoa ∩ visão calculada no servidor). O recorte da névoa nos tiles de borda passa a ser gerado pelo navegador do mestre ao editar a névoa.

## Arquivos

- `tools/make-test-copy.sh` — cria a cópia isolada em `local/ficha-teste` (ignorada pelo git).
- `tools/poc/probe.js` — sonda usada só na cópia.
- `tools/poc/dados.html` — protótipo dos dados.
- `tools/poc/tiles_poc.py` e `supabase/functions/map-tiles/` — prova dos tiles (gera, envia e testa).
- Nada foi commitado. No Supabase `mesa-teste` existem só o bucket privado `mapas-teste` (mapa fictício) e a função `map-tiles`.
