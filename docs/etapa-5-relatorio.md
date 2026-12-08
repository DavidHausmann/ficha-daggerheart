# Etapa 5 — Conector da ficha

Status: **concluída na cópia de teste** (`local/ficha-teste`, servida em `http://localhost:8766`). A ficha publicada, o `index.html` e o `owlbear-combate.js` da raiz **não foram alterados**. Ligar o Conector na ficha publicada é da Etapa 9 e precisa da sua aprovação.

## O que foi entregue

- **Conector** (`mesa/src/conector/`): um script único, `/mesa/conector.js`, que a ficha carrega logo depois do `owlbear-combate.js`. Ele:
  - mostra o painel "Mesa" no canto inferior esquerdo da ficha: login, escolha da sala, o que será compartilhado, quem vê, retrato opcional, status da conexão e rolagem livre;
  - vincula **um personagem por jogador por sala**: trocar de personagem atualiza o mesmo vínculo;
  - envia à mesa o **resultado das rolagens que a ficha calculou** (Dualidade, ataque, dano, rolagens do Escudo do Mestre e rolagem livre);
  - mantém um **snapshot mínimo** do personagem: nome, nível, classe/subclasse, Evasão, Limiares, PV/Estresse/Esperança/Armadura (máx. e marcados), condições, forma e, opcionalmente, o retrato;
  - registra no **log** cada mudança de PV, Estresse, Esperança, Armadura, condições, forma e nível, com antes → depois e a causa;
  - guarda numa **fila local** o que não pôde ser enviado sem rede e reenvia com o horário original.
- **Banco** (`supabase/migrations/20261213120000_conector.sql`): tabelas `room_characters`, `character_snapshots` e `sheet_events`, todas com RLS, e colunas novas em `rolls` (`room_character_id`, `rolled_at`).
- **Testes**:
  - `tools/testes/etapa5.cjs`: 44 verificações de banco;
  - `tools/testes/ver_sala.cjs`: inspeção de uma sala, para o teste manual;
  - `tools/montar-conector-teste.sh`: monta a mesa e o Conector na cópia de teste.

## Como funciona

1. **A ficha continua sendo a fonte da verdade.**
   - Quando a ficha vai rolar, o Conector entrega a ela números aleatórios criptográficos (`crypto.getRandomValues`).
   - A ficha aplica as próprias regras (`evaluate`) e mostra o resultado na hora, como sempre.
   - O Conector só lê o que ela calculou, confere que as faces somam o total e envia sem esperar a resposta (*fire-and-forget*). A ficha nunca fica esperando a rede.
2. **Sem vínculo com a mesa, nada muda.** O Conector repassa a chamada à ponte do Owlbear que já existia: rolagem local ou Owlbear, como hoje.
3. **Causa das mudanças**, em ordem de prioridade:
   1. um registro novo no painel de combate (ataque, dano, forma bestial);
   2. o painel "Calcular dano recebido", lido no clique em Aplicar: "recebeu 12 de dano (limiar maior), marcou 1 Armadura";
   3. o botão de diálogo clicado até 1,5 s antes;
   4. "alteração manual".
   Ao abrir a ficha, as diferenças em relação ao último snapshot da mesa vão para o log como "alterado com a mesa fechada".
4. **O servidor não confia no cliente.** Ele grava o autor e o nome do personagem a partir do vínculo e confere a lista de campos do snapshot, o tamanho do retrato, os dados permitidos e a soma. Também limita o horário original a, no máximo, 1 dia atrás e nunca no futuro, e limita a taxa de envio.
5. **Visibilidade.** Com "Toda a sala", todos da sala veem o personagem. Com "Só eu e o mestre", o vínculo, o snapshot, o log e as rolagens ficam visíveis só para o dono e o mestre. Isso vale também no tempo real, porque o Realtime respeita a RLS. As rolagens de um personagem privado **viram privadas no servidor**, mesmo que o cliente mande o contrário.
6. **Vínculo órfão.** Se a sala for apagada ou o mestre desvincular o personagem, o Conector percebe ao reconectar ou quando um envio é recusado, limpa o vínculo local e a fila daquela sala e avisa o jogador.

## Decisões de projeto

- **Mesma origem, mesmo login.**
  - O Conector é servido em `/mesa/conector.js`, na mesma origem da ficha. Ele usa a sessão que a mesa já guardou, então não há segundo login.
  - Em produção, ficha e mesa ficam no mesmo domínio: ficha em `/`, mesa em `/mesa/`.
  - Ele é compilado pelo Vite como um script IIFE separado (`vite.conector.config.ts`): cerca de 257 KB, 70 KB com gzip, carregado só pela ficha.
- **Sem mexer no código compilado da ficha.**
  - O Conector entra pelos pontos de extensão que a ficha já oferece: `window.__dhOwlbear` (rolagens) e `window.__dhCombat.panel` (dados do personagem e valores calculados).
  - Ele envolve esses pontos e guarda a ponte anterior para delegar a ela quando não há vínculo com a mesa.
- **Texto do painel de combate.** Na cópia de teste, o `owlbear-combate.js` recebeu uma troca de texto para mostrar "Mesa vinculada · a ficha rola e envia o resultado à mesa".
  - A troca é feita pelo script de montagem, só na cópia.
  - Na Etapa 9, essa linha precisará entrar no `owlbear-combate.js` da raiz.
  - Limitação: o texto só se atualiza quando o painel volta a desenhar, por exemplo ao recarregar ou ao mudar algo.
- **Dado descartado.** Na vantagem e desvantagem do Escudo do Mestre, o d20 que não conta vai com `x: true`. Ele aparece no log, mas não entra na soma, e o servidor recusa uma rolagem só com dados descartados.
- **Um personagem por jogador por sala.** Isso simplifica o token vinculado e o HUD da Etapa 6. Quem quiser trocar de personagem vincula outro, e o vínculo anterior é substituído.
- **Retrato.** É opcional e vai como imagem webp de 96 px embutida no snapshot, com limite de 80 KB no servidor. Não usa o Storage.

## Testes

### Banco — `etapa5.cjs`: **44/44**

| Grupo | Resultado |
|---|---|
| Vínculo | quem não é da sala não vincula; dono gravado pelo servidor; um por jogador por sala; trocar atualiza; ninguém muda o dono; o mestre não altera o vínculo |
| Snapshot | dono grava e faz upsert; campo fora da lista (inventário) é recusado; retrato por URL ou grande demais é recusado; retrato pequeno é aceito; o mestre lê, mas não grava |
| Log | nome vem do vínculo; campo fora da lista e causa longa demais são recusados; horário futuro é limitado ao agora; o mestre não registra no personagem do jogador; o jogador não apaga o log |
| Rolagens da ficha | entram como "ficha"; total que não bate, só descartados e d7 são recusados; o descartado não soma; horário antigo é limitado a 1 dia; o horário da fila é preservado; vínculo de outra sala é recusado |
| Visibilidade | público: o outro jogador vê; privado: o outro jogador não vê vínculo, snapshot, log nem rolagem (nem ao vivo); o mestre vê tudo; a rolagem vira privada no servidor |
| Desvincular | o outro jogador não desvincula; o mestre desvincula; o snapshot sai junto; as rolagens ficam no histórico sem o vínculo |

Regressão:
- `etapa4c.cjs` 45/45, já que `dados_ok` e `rolls_guard` mudaram.
- A verificação "ao sair, some da presença" falhou uma vez por tempo; agora ela espera até 6 s em vez de 2 s fixos.

### No navegador (cópia de teste, personagens fictícios `teste-fixture-*`)

| Teste | Resultado |
|---|---|
| T-H1 snapshot igual à tela | Bate: PV, Estresse, Esperança, Armadura, Evasão, Limiares, classe e subclasse |
| T-R1 ataque | "2d12+1d6 = 15 com Esperança", com as faces iguais às mostradas pela ficha |
| Dano e rolagem livre | 1d4; "1d2+2d3-1 = 4"; "d20+3" |
| T-H3 dano recebido | "pv 1 → 3 · recebeu 12 de dano (limiar maior)" |
| T-H4 mudança manual | "estresse 2 → 3 · alteração manual" |
| Esperança no ataque | "esperanca 3 → 4 · Ataque: Ataque Desarmado: 15 com Esperança" |
| Sem rede | a rolagem ficou na fila e chegou depois com o horário original |
| T-V1 trocar de personagem | o vínculo passou de "TESTE Guardião" para "TESTE Bardo" no mesmo registro; o vínculo local do anterior foi removido |
| Visibilidade privada | a troca no painel aplica e avisa "Personagem privado: só você e o mestre veem." |
| T-V2 reconexão | offline → "Desconectado"; online → "Conectado" e a fila é esvaziada |
| Sala apagada | o vínculo local é limpo e o jogador vê o aviso |
| Texto do painel de combate | "Mesa vinculada · a ficha rola e envia o resultado à mesa" |

Não testado no navegador:
- **Escudo do Mestre** (`rollMaster`). A conversão (`doMestre`) cobre os três formatos que a ficha devolve e é conferida pelos mesmos testes de banco (descartado, soma, dados permitidos). O teste visual fica para a validação da Etapa 8.
- **Retrato real** de um personagem. O caminho do snapshot com retrato foi testado no banco; a geração da imagem webp não foi exercitada com um retrato carregado.

## Para a Etapa 9 (precisa de você)

- Pôr `<script src="/mesa/conector.js"></script>` no `index.html` publicado e a troca de texto no `owlbear-combate.js`.
- Aplicar a migração no projeto `mesa` de produção.
- A migração de personagens para uma conta continua **opcional**, depois e com backup. O Conector não precisa dela: o personagem continua no navegador, e a mesa só recebe o snapshot.
