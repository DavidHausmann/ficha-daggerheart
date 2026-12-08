# Etapa 4c — Chat, presença e log de rolagens

Data: 07/12/2026 · Projeto Supabase de testes `mesa-teste` · Ficha publicada e personagens reais: **não tocados**. Nada commitado.

## O que foi entregue

| Parte | Onde |
|---|---|
| Tabelas `messages` (chat com sussurros) e `rolls` (log de rolagens), regras de acesso, limite de envio, tempo real | `supabase/migrations/20261212120000_chat_rolagens.sql` (aplicada) |
| Rolagem na mesa sorteada **no servidor**: `roll_dice(sala, fórmula, rótulo, privada)` | mesma migração |
| Presença (quem está com a sala aberta) no canal da sala | `mesa/src/sala/canal.ts` |
| Chat e rolagens numa linha do tempo, não lidas, paginação | `mesa/src/sala/useChat.ts` |
| Painel "Chat" (botão com contador), sussurro, `/r` e `/rp`, rolagem livre, apagar | `mesa/src/sala/PainelChat.tsx`, `Sala.tsx` |
| Bolinha de online na lista de participantes; botão "Sala (online/total)" | `Sala.tsx` |
| Testes | `tools/testes/etapa4c.cjs` |

## Como funciona

- **Chat:**
  - mensagem para todos ou **sussurro** para um participante;
  - o banco grava o autor e o horário, e o cliente não escolhe nenhum dos dois;
  - o sussurro só é lido pelo autor e pelo destinatário (nem o mestre lê sussurros entre jogadores);
  - o autor apaga as próprias mensagens; o mestre apaga qualquer uma.
- **Rolagens** têm duas origens, mostradas num selo:
  - **mesa:** sorteada no servidor com o gerador criptográfico do Postgres (sem viés). Fórmula livre com `d2, d3, d4, d6, d8, d10, d12, d20, d100`, somas, subtrações e modificadores (`1d2+2d3`, `d20-d4+5`), até 60 dados.
  - **ficha** (a partir da Etapa 5): a ficha calcula e envia. O banco só confere a coerência: faces dentro do dado, total = soma das faces ± modificador, origem e semente que o jogador não escolhe. **A ficha continua sendo a fonte da verdade** do resultado.
- **Rolagem privada:** vista só pelo autor e pelo mestre (do mestre, só pelos mestres).
- **Log:**
  - o jogador não apaga o log; o mestre pode apagar uma rolagem;
  - cada rolagem tem uma **semente** gerada pelo servidor, que a animação 3D usa na Etapa 7.
- **Limite:** 20 envios a cada 10 s por pessoa e sala (mensagens e rolagens, contados à parte).
- **Presença:** cada aba aberta na sala se anuncia no canal privado (só membros entram). Serve só para mostrar quem está online, não para controlar acesso.

## Decisões de projeto

- **Chat e log na mesma linha do tempo**, num painel só. Na tela pequena, um painel lateral por vez é mais usável que dois.
- **Rolar na mesa sem ficha** (mestre e rolagens livres): sorteio no servidor, para ninguém escolher o resultado pela API. As rolagens dos personagens continuam vindo da ficha (Etapa 5).
- **Sussurro privado de verdade:** o mestre não lê sussurros entre jogadores. Se quiserem que ele leia, mudo a regra.
- **O texto do chat é sempre texto puro** (nada de HTML), com quebras de linha preservadas.

## Testes

### Banco e funções — `etapa4c.cjs`: **45/45**
- **Chat:**
  - o autor é gravado pelo servidor e não pode ser falsificado;
  - o intruso não lê nem escreve;
  - mensagens vazias e longas demais são recusadas;
  - sussurro só para quem está na sala;
  - o destinatário lê o sussurro e o outro jogador não, inclusive **ao vivo**;
  - a rajada é barrada na 21ª mensagem;
  - as regras de apagar valem como descrito acima.
- **Rolagens da mesa:**
  - `2d6+3`, `1d2+2d3-1`, `d20-d4` com total certo;
  - fórmulas inválidas recusadas (`2d7`, `abc`, `61d6`, `5`, vazia, `2d6+`, `d0`);
  - 60d6 com faces no intervalo e variadas;
  - não rola em sala alheia.
- **Privadas:** o mestre vê todas; o jogador vê só a própria; o outro jogador não vê nenhuma.
- **Rolagens da ficha:**
  - registradas com origem "ficha";
  - recusadas: total que não confere, face fora do dado, dado inexistente, origem "mesa" forçada, semente escolhida, sala alheia.
- **Log:** o jogador não apaga; o mestre apaga.
- **Presença:**
  - o mestre vê o jogador entrar e sair;
  - canal de sala alheia é recusado.

### No navegador (mestre e jogador)
- Presença: "Sala (2/2)". Quando o jogador sai, o mestre passa a ver "Sala (1/2)".
- O jogador envia uma mensagem com `<b>` (aparece como texto), rola `/r 2d6+3 Ataque de espada`, `1d2+2d3` pelo campo e `/rp d20 segredo`. A fórmula `2d7` mostra o erro em português.
- O mestre, com o chat fechado, vê o contador **4** (mensagem + 3 rolagens, incluindo a privada). Ao abrir, o contador zera.
- O mestre sussurra ao jogador: chega ao vivo como "sussurro para você".
- Painel: a lista ocupa o espaço livre, e os formulários cabem em 1280×800 sem rolar a página.
