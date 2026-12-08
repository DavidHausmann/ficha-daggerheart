# Mesa virtual Daggerheart — arquitetura e plano por etapas (v2)

Status: **proposta para aprovação**. Nenhum dado foi migrado e a ficha não foi alterada.

## 0. Onde as coisas rodam

Não existe um servidor próprio do Claude. Tudo fica em contas suas:

| Ambiente | Onde | Para quê |
|---|---|---|
| **Desenvolvimento** | seu computador (`localhost`) | código da mesa e cópia da ficha para testes |
| **Backend de teste** | projeto Supabase **`mesa-teste`** na sua conta | contas, salas e dados fictícios dos testes |
| **Backend de produção** | projeto Supabase **`mesa`** na sua conta (criado só após a validação) | sessões reais |
| **Site** | GitHub Pages (`ficha.trama3d.app.br`), repositório `DavidHausmann/ficha-daggerheart` | ficha atual + `/mesa/` |

A ficha publicada e o app instalado continuam como estão durante todo o desenvolvimento.

## 1. Princípios

1. **A ficha é a fonte da verdade** dos personagens e dos resultados das rolagens. Não é reescrita nem substituída.
2. O único ponto de contato é o **Conector**: troca dos dois scripts legíveis que hoje falam com o Owlbear (`owlbear-combate-bridge.js` e `owlbear-combate.js`). O bundle compilado não é tocado.
3. **Mínimo necessário e consentimento**: a sala recebe só os campos do HUD e as rolagens; nunca a ficha inteira.
4. **Servidor decide o que o jogador pode ver** (mapa oculto, tokens fora da visão, movimento através de paredes).
5. **Isolamento dos testes**: dados reais não entram em nenhum teste até a validação final (§8).

## 2. Fatos levantados na ficha atual

| Item | Onde está | Consequência |
|---|---|---|
| Fichas | IndexedDB `ficha-daggerheart` → `personagens` (`estado.pvMarcados`, `estresseMarcado`, `esperanca`, `armaduraMarcada`, `condicoes`, `nivel`, `nome`…) | Leitura local pelo Conector |
| Retratos | IndexedDB → `imagens` | Envio opcional, com consentimento |
| Evasão, Limiares, PV/Estresse/Esperança máx., Armadura máx. | **Só em memória**; o `owlbear-combate.js` já os recebe da ficha (`estresseMax.total` etc.) | Captura pelo Conector, testada na Etapa 0 antes de qualquer leitura de tela |
| Rolagens | O bridge recebe um *plano* (`dice[]`: `role`, `sides`, `sign`) e uma função `evaluate(rng)` com as regras da ficha | A ficha continua calculando |
| Fórmulas | `window.__dhNt` (avaliador da ficha) **já aceita** `1d2 + 2d3`, `1d2+2d3-1`, `1d12 - 1d4`, `d8+2` (testado) | Campo de fórmula livre sem regra nova |
| Limite atual | O bridge só aceita D4, D6, D8, D10, D12, D20 | A mesa precisa de **D2** (moeda) e **D3** (D6 numerado 1–3) |
| Causas de mudança | Danos, gasto de Esperança, Estresse por habilidade e transformações passam pelo `owlbear-combate.js` | Log com causa para essas ações; diferença numérica como reserva |

## 3. Arquitetura de rede

```mermaid
flowchart LR
  subgraph Jogador
    F[Ficha compilada<br/>IndexedDB local] --> C[Conector]
  end
  subgraph Participantes
    M[Mesa /mesa]
  end
  C -- "rolagens, snapshot mínimo, eventos" --> API[Supabase<br/>Postgres + PostGIS + RLS]
  API -- "Realtime: Postgres Changes" --> M
  M <-- "Realtime: Broadcast (gestos) e Presence" --> M
  M -- "mover token, revelar" --> EF[Edge Functions<br/>visão, movimento, mapa]
  EF --> API
  EF -- "URLs assinadas só de tiles liberados" --> M
  ST[(Storage privado<br/>tiles do mapa)] --> EF
```

- **Mesma origem** (`ficha.trama3d.app.br/mesa/`): um login só, compartilhado por ficha e mesa.
- **Três canais**: estado persistente no banco (tokens, paredes, portas, névoa, chat, rolagens, HUD, logs) via Realtime; gestos efêmeros via Broadcast (ponteiro, arrasto, traço, régua); presença via Presence. **O banco é a verdade.**
- **Edge Functions** (Deno, no Supabase) para tudo que o jogador não pode decidir: validar movimento, calcular visão e liberar partes do mapa.
- **PostGIS** (extensão do Postgres) guarda paredes, portas, névoa e regiões visíveis como geometria, para que o próprio banco filtre por posição.

### 3.1 Estado da conexão na ficha

O Conector mostra no painel da ficha: **Conectado** (canal Realtime ativo e presença confirmada), **Reconectando…** (tentativas com espera crescente) ou **Desconectado** (sem sala ou sem rede). Rolagens feitas sem conexão ficam em fila e são enviadas na volta, com o horário original.

## 4. Requisitos → onde serão implementados → como provar

### 4.1 Integração com a ficha e rolagens

| Requisito | Implementação | Etapa | Teste que demonstra |
|---|---|---|---|
| Ficha calcula o resultado | Conector sorteia as faces (`crypto.getRandomValues`) e chama o `evaluate()` da ficha | 5 | T-R1: resultado gravado = resultado exibido na ficha |
| Mesa anima as mesmas faces, sem sortear | Mesa só lê `dice[].face`; física com face pré-definida (§6) | 7 | T-R2: comparar faces e total gravados com as faces paradas na tela (captura automática) |
| Fórmula livre (`1d2 + 2d3`, ±) | Campo “Rolagem livre” no painel do Conector usando `__dhNt`; D2 e D3 adicionados à mesa | 5 e 7 | T-R3: lote de fórmulas com dados mínimos e máximos forçados |
| Ataques e danos com fórmula livre | **A avaliar** na Etapa 0: se a ficha já aceita dano personalizado (homebrew de armas); se não, fica só a rolagem livre | 0 | Relatório da Etapa 0 |
| Mesa registra e exibe os resultados | Tabela `rolls` + painel de log de rolagens | 4 | T-R4: rolagem aparece no log de todos, com autor e personagem |
| Ficha não espera a animação | Envio assíncrono; retorno imediato para a ficha | 5 | T-R5: rolagem conclui na ficha com a mesa fechada |
| Escolher sala e personagem | Painel “Mesa” do Conector: lista as salas da conta e os personagens locais; um personagem ativo por sala | 5 | T-V1: usuário com 2 personagens vincula o segundo |
| Estado da conexão visível | §3.1 | 5 | T-V2: derrubar a rede → “Reconectando…” → volta para “Conectado” |
| Só o necessário, com consentimento | Snapshot mínimo (§5.1); tela de vínculo lista o que será compartilhado; retrato opcional | 5 | T-V3: inspecionar o tráfego e o banco: nenhum campo fora da lista |

### 4.2 HUD e log de atualizações

| Requisito | Implementação | Etapa | Teste |
|---|---|---|---|
| HUD com retrato, nome, nível, classe, Evasão, Limiares, PV, Estresse, Esperança, Armadura | Painel compacto alimentado por `character_snapshots` | 6 | T-H1: valores do HUD = valores da ficha |
| Atualização ao vivo só para autorizados | Realtime + RLS por sala; personagem privado só para dono e mestre | 6 | T-H2: alterar PV na ficha → HUD do mestre muda em < 2 s; usuário de outra sala não recebe |
| Log com causa | Eventos semânticos emitidos pelo `owlbear-combate.js` (dano de X, Esperança gasta em Y, Estresse por habilidade, transformação) | 5 | T-H3: dano por ataque gera “recebeu 7 de dano (limiar maior) → 2 PV” |
| Diferença numérica como reserva | Comparação de snapshots quando a mudança não veio de uma ação conhecida (“alteração manual”) | 5 | T-H4: marcar PV à mão gera “PV 2 → 3 (alteração manual)” |
| Valores calculados confiáveis | Captura no `owlbear-combate.js`; leitura de tela só se a captura falhar | 0 | T-0A: captura bate com a tela em 5 personagens fictícios de classes diferentes |

### 4.3 Paredes, portas e movimento

| Requisito | Implementação | Etapa | Teste |
|---|---|---|---|
| Paredes por segmentos, retângulos preenchidos e linhas livres | Ferramentas do mestre; geometria PostGIS (`LINESTRING`/`POLYGON`) | 3 | T-P1: criar as três formas e recarregar a sala |
| Fechar contorno da linha livre | Botão/tecla “fechar” e fechamento automático ao clicar no primeiro ponto | 3 | T-P2: contorno fechado vira polígono |
| Paredes bloqueiam movimento | Validação no cliente (feedback imediato) **e** no servidor (função SQL `move_token` testa a trajetória contra paredes e portas fechadas, na mesma transação que grava a posição) | 3 | T-P3: arrastar token através da parede → token para na parede; chamada direta à API também é recusada |
| Paredes bloqueiam luz | Polígono de visibilidade (§4.4) usa paredes | 4b | T-L2 |
| Portas abrem e fecham | Porta = trecho de uma parede com estado `aberta/fechada`; o mestre alterna com um clique | 3 | T-P4: porta fechada bloqueia; aberta libera; estado sincronizado para todos |
| Apagar névoa não afeta paredes e portas | Camadas separadas (tabelas diferentes); a borracha só escreve na máscara da névoa | 4a | T-N4 |
| **Com grade** | Pontas das paredes encaixam nos **vértices da grade** (cantos das células); Shift desliga o encaixe; porta ocupa exatamente **uma aresta de célula** (ou N arestas, ajustável) | 3 | T-P5 |
| **Sem grade** | Desenho livre com **ímã** de 10 px nas pontas de paredes existentes (para fechar cantos sem frestas); porta com comprimento livre, mínimo de 0,5 m | 3 | T-P5 |

### 4.4 Névoa, escuridão e iluminação

| Requisito | Implementação | Etapa | Teste |
|---|---|---|---|
| Esconder e revelar áreas | Máscara de névoa por mapa (imagem em tons de cinza no Storage privado, editada no navegador do mestre) + tabela `fog` com a classificação dos tiles e a área revelada (PostGIS) | 4a | T-N1 |
| Preencher e remover preenchimento em áreas | Ferramentas retângulo, polígono e “mapa inteiro” | 4a | T-N2 |
| Borracha com bordas suaves e dispersão configurável | Pincel com raio, dureza e gradiente; edita só a máscara | 4a | T-N3: revelar com dureza 30% gera degradê |
| Borracha não altera paredes e portas | Camadas separadas | 4a | T-N4: após apagar, paredes e portas idênticas (comparação no banco) |
| Luz focal e radial com alcance | Fontes de luz (radial: raio; focal: raio + ângulo + direção), presas a tokens ou ao mapa | 4b | T-L1 |
| Visão por personagem no escuro | Cada token tem alcance de visão; o jogador vê a união da visão e das luzes dos **seus** tokens, recortada pelas paredes | 4b | T-L3 |
| Paredes e portas fechadas bloqueiam luz | Polígono de visibilidade por *ray casting* contra paredes e portas fechadas | 4b | T-L2: luz não atravessa porta fechada; abrir a porta ilumina a sala ao lado |

### 4.5 Proteção das áreas ocultas

Se o jogador baixar a imagem inteira do mapa, a névoa vira só um efeito visual. Por isso o mapa **nunca é entregue inteiro** a jogadores:

1. O mestre envia o mapa original para um bucket **privado**. Só o mestre o acessa.
2. O navegador do mestre corta o mapa em **tiles** (ex.: 256 × 256 px) e envia os tiles ao Storage privado.
3. A região que o jogador pode ver é calculada **no servidor**: `liberado = área revelada pela névoa` ∩ (`visão acumulada dos tokens dele`, se o modo escuridão estiver ligado). Ela é recalculada pela Edge Function a cada movimento de token, porta ou edição de névoa.
4. O cliente do jogador pede tiles; a Edge Function `mapa-tiles` só devolve **URLs assinadas de curta duração** para tiles que tocam a região liberada.
5. Tiles na borda são entregues **já com a névoa aplicada** (o navegador do mestre gera a versão recortada ao editar a névoa), então o degradê não deixa vazar o que está atrás.
6. Tokens ocultos, ou fora da visão do jogador, são filtrados pelo banco (RLS + PostGIS) e nunca chegam ao cliente dele.
7. Paredes e portas são enviadas ao jogador só dentro da região liberada, com uma margem, para que a visão local seja desenhada sem revelar a planta do resto do mapa.

> Implementado na Etapa 4a (ver `docs/etapa-4a-relatorio.md`): sem escuridão, a região liberada é a área revelada pela névoa; as regras do banco filtram tokens e portas, `player_walls()` recorta as paredes, e gatilhos avisam o canal da sala quando algo entra ou sai da área. Na 4b a região passa a ser névoa ∩ visão.
>
> Implementado na Etapa 4b (ver `docs/etapa-4b-relatorio.md`): a visão é calculada **no banco**, em gatilhos SQL síncronos (não em Edge Function): `recalc_vision` guarda por jogador a visão atual e a explorada em `visibility_regions`; `sees_point` filtra tokens; `fog_area` = (revelado ∩ explorado) + 1 célula para portas e paredes. Os tiles de borda no escuro são recortados na hora pela função `mapa-tile-cut`, por isso os tiles do mapa passaram a ser **JPEG**. Luzes ficam na tabela `lights` (só o mestre lê). Com escuridão ligada, o arrasto ao vivo não é transmitido.

## 5. Dados

### 5.1 Snapshot mínimo do personagem (o que a sala recebe)

`nome`, `nível`, `classe`, `subclasse`, `evasão`, `limiares`, `PV (máx/marcados)`, `Estresse (máx/marcados)`, `Esperança (máx/atual)`, `Armadura (máx/marcada)`, `condições`, `transformação ativa`, `retrato` (opcional). Nada de inventário, diário, notas ou história.

### 5.2 Tabelas (Supabase)

`profiles`, `rooms`, `room_members` (`gm`/`player`), `room_characters` (vínculo + visibilidade), `character_snapshots` (§5.1), `maps` (grade, tamanho, caminho dos tiles), `tokens` (posição, visão, luz, `hidden`), `walls` (geometria, `blocks_move`, `blocks_light`), `doors` (trecho de parede, `open`), `fog` (máscara no Storage + classificação dos tiles + área revelada), `lights`, `visibility_regions` (por jogador e mapa), `drawings`, `messages`, `rolls`, `sheet_events` (campo, antes, depois, causa, autor, horário). Todas com RLS por sala.

## 6. Dados físicos 3D

- **Three.js** + **cannon-es** num canvas transparente **sobre o mapa** (sem modal).
- Gravidade, impulso, rotação, quique, atrito e colisões com o mapa e entre dados; trajetória variada a partir de um `seed` gravado com a rolagem.
- **Face pré-definida sem giro final**: simula a trajetória antes, invisivelmente; descobre a face que ficaria para cima; aplica ao modelo visual, desde o primeiro quadro, a rotação que leva a face recebida para aquela posição. O dado para mostrando o valor certo, sem troca no fim.
- Dados: Esperança (marfim/dourado), Medo (vermelho/preto), D20 do mestre, D10 redesenhado, D4, D6, D8, D12, **D2** (moeda) e **D3** (D6 numerado 1–3).
- **Pendência**: o “D20 art” estava na extensão do Owlbear, cujo código não está nesta máquina. Precisamos das imagens originais ou de uma recriação com a mesma paleta.

## 7. Etapas

| # | Etapa | Entrega | Toca a ficha? | Depende de serviço externo? |
|---|---|---|---|---|
| 0 | **Provas de conceito** | Captura dos valores calculados (T-0A); fontes de eventos com causa; dano com fórmula livre; protótipo de face pré-definida; protótipo de tiles + URL assinada | Só a cópia local | Supabase `mesa-teste` (tiles) |
| 1 | **Fundação** | Projeto `mesa-teste`, schema + RLS + PostGIS, cadastro e login por e-mail, lobby: criar sala, convite, papéis | Não | Supabase Auth, Postgres e e-mail de confirmação |
| 2 | **Mapa e tokens** | Envio do mapa, geração de tiles, grade, zoom e arrasto, tokens | Não | Supabase Storage |
| 3 | **Paredes, portas e movimento** | §4.3 + função SQL `move_token` (PostGIS) | Não | Supabase Postgres/PostGIS |
| 4a | **Névoa** | §4.4 (névoa) + entrega protegida do mapa (§4.5) | Não | Edge Functions + Storage |
| 4b | **Escuridão e luz** | Visão por token, luzes, `visibility_regions` no servidor | Não | Edge Functions |
| 4c | **Chat, presença, log de rolagens** | Chat com nome, personagem e horário; quem está online | Não | Supabase Realtime |
| 5 | **Conector da ficha** (cópia local) | Vínculo sala/personagem, estado da conexão, rolagens, rolagem livre, snapshot mínimo, eventos com causa | **Sim, na cópia de teste** | Realtime |
| 6 | **HUD** | Painel ao vivo + token ligado ao personagem | Não | Realtime |
| 7 | **Dados físicos 3D** | §6 | Não | Não (roda no navegador) |
| 8 | **Validação em sala de teste** | Roteiro §8 completo | — | Supabase `mesa-teste` |
| 9 | **Produção** | Projeto `mesa`, deploy em `/mesa/`, Conector na ficha publicada; **migração opcional** de fichas para a conta, com backup exportado antes | **Sim, após aprovação** | Supabase `mesa` + GitHub Pages |

## 8. Testes e isolamento dos dados reais

**Isolamento**

- A ficha de teste roda em `http://localhost:8765`: outra origem, com IndexedDB **separado**. As fichas reais (app instalado e `ficha.trama3d.app.br`) não são lidas nem alteradas.
- Personagens **fictícios** criados por roteiro (fixtures), um por classe usada nos testes.
- Backend **`mesa-teste`** separado; contas de teste próprias (ex.: `mestre@teste`, `jogador1@teste`).
- Testes automáticos com Playwright abrindo **dois navegadores isolados** (mestre e jogador) na mesma sala.

**Roteiro da sala de teste** (mestre + pelo menos 1 jogador)

| ID | Verificação | Etapa |
|---|---|---|
| T-V1/V2 | Vínculo, troca de personagem, queda e reconexão | 5 |
| T-R1/R2/R5 | Rolagem calculada pela ficha, mesmas faces e total na mesa, ficha sem esperar | 5 e 7 |
| T-R3 | Fórmulas livres (`1d2 + 2d3`, negativos) | 5 e 7 |
| T-H1/H2 | PV, Estresse, Esperança e Armadura atualizando no HUD | 6 |
| T-H3/H4 | Mudanças no log, com causa quando houver | 5 |
| T-P3 | Token bloqueado por parede, inclusive em chamada direta à API | 3 |
| T-P4 + T-L2 | Porta fechada bloqueia passagem e luz; aberta libera | 3 e 4b |
| T-N1–N4 | Névoa preenchida, removida e apagada com bordas suaves; paredes intactas | 4a |
| T-L1/L3 | Luz focal e radial respeitando paredes, portas e alcance | 4b |
| **T-S1** | **Segurança**: logado como jogador, pedir à API todos os tiles e tokens do mapa → só chegam os liberados; tiles de borda sem conteúdo oculto | 4a |

Só depois de o roteiro passar inteiro o Conector vai para a ficha publicada (Etapa 9).

## 9. Riscos e limites

- **Supabase gratuito**: 500 MB de banco, 1 GB de Storage, 500 mil chamadas de Edge Function por mês; o projeto **pausa após 7 dias sem uso**. Para sessões regulares, plano Pro (~US$ 25/mês) no projeto de produção.
- **Custo de processamento da visão**: recalcular a região visível a cada movimento é feito no servidor; mapas com centenas de paredes podem exigir simplificação ou cache.
- **Valores calculados**: se a captura no `owlbear-combate.js` falhar (T-0A), a alternativa é ler a tela, o que é mais frágil e só será usado como último recurso.
- **D20 art** pendente (§6).
- **Repositório público**: artes e textos do jogo ficam visíveis.
