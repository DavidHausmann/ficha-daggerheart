# Etapa 7 — Dados físicos 3D

Status: **concluída**, com uma ressalva. A conferência das faces foi feita na mesa e numa bateria automática. Já a **olhada visual da animação ficou para você**: o navegador do Claude só desenha a página quando a janela do app está em primeiro plano, e isso não aconteceu durante o teste.

## O que foi entregue

- **Dados 3D sobre o mapa**, num canvas transparente (sem janela modal), que cobre só a área do mapa e não o painel lateral.
- Toda rolagem nova que chega à mesa é animada. Vale para as rolagens da mesa (`/r`, rolagem livre) e para as da ficha (via Conector).
- A animação usa o `seed` que o servidor gravou na rolagem, e o dado **para mostrando a face do log**, sem giro nem troca no fim.
- **Dados**:
  - Esperança (marfim/dourado) e Medo (vermelho/preto);
  - D20 e D10 do mestre (paleta provisória até recebermos o "D20 art");
  - D4, D6, D8, D12;
  - **D2** (moeda) e **D3** (D6 numerado 1–3, duas vezes).
  - O d20 **descartado** na vantagem/desvantagem rola mais apagado.
- **Pendências da Etapa 0 resolvidas**:
  - **D4**, que se lê pelo vértice de cima: cada face mostra os três números, cada um junto do seu vértice e com o topo apontando para ele.
  - Números do **D10** maiores e deslocados para a parte larga da face.
- **Opção "Mostrar dados 3D sobre o mapa"** no painel do chat, lembrada no navegador.
  - Começa desligada para quem pediu ao sistema menos movimento (`prefers-reduced-motion`).
  - Desligada, o resultado continua no log, como sempre.
- **Arquivos**:
  - `mesa/src/dados/motor.ts`: sólidos, física e plano. Não depende de DOM, então roda nos testes.
  - `mesa/src/dados/palco.ts`: cena Three.js e animação.
  - `mesa/src/dados/useDados3D.ts`: liga o palco às rolagens que chegam pelo Realtime.
  - `tools/testes/etapa7.cjs`: teste da bateria do motor.

## Como a face sai certa

1. O motor simula a trajetória antes, sem mostrar nada: gravidade, impulso, rotação, quique, atrito e colisões com o chão, as bordas e entre os dados.
2. Ele vê qual face (no D4, qual vértice) ficou para cima.
3. Ele escolhe uma **rotação de simetria do próprio sólido** que leva a face recebida até essa posição e a aplica ao modelo desde o primeiro quadro. Como o sólido é simétrico, o formato não muda; só os números trocam de lugar.
4. Se um dado terminar encostado ou inclinado, o motor tenta outra trajetória, até 16 vezes.
   - Se nenhuma assentar por completo, por exemplo com muitos dados numa área pequena, ele usa a melhor delas.
   - O valor de cima continua sendo o recebido; o dado só fica levemente inclinado.

## Decisões de projeto

- **Three.js e cannon-es só são baixados na primeira rolagem**: cerca de 145 KB com gzip. O pacote principal da mesa não cresceu (488 → 491 KB sem gzip).
- **Aba escondida não acumula animações.** O navegador pausa a animação em aba oculta. Ao voltar, a mesa tocaria todas as rolagens em sequência; por isso, com a aba escondida, a rolagem não entra na fila. A fila guarda no máximo 3 rolagens.
- **No máximo 12 dados animados por rolagem.** O servidor aceita até 60; o resto aparece só no log.
- **O d100 não tem sólido próprio e fica só no log.**
- **A trajetória depende do tamanho da tela de cada um.**
  - As bordas do arremesso são o que a câmera enxerga do mapa, e a força do arremesso acompanha a área.
  - Mesma tela e mesmo seed dão o mesmo arremesso.
  - O **valor final é o mesmo para todos**, porque vem do log.
- **Resultados aparecem para quem pode vê-los.** Rolagens privadas só animam para quem as recebe pelo Realtime: a RLS da Etapa 4c vale também aqui.

## Testes

### Motor — `etapa7.cjs`: **16/16**

- Os 8 sólidos têm os valores 1..N e as simetrias esperadas: d2 com 48, d3 e d6 com 24, d4 com 12, d8 com 24, d10 com 10, d12 e d20 com 60.
- Conversão do log para dados 3D: Esperança, Medo, D20, descartado; o d100 fica fora; no máximo 12 dados.
- Mesmo seed e mesma área → mesma trajetória.
- **Bateria**: 150 rolagens de 1 a 8 dados, todos os tipos, em 3 tamanhos de tela.
  - **669 dados, 0 divergências** entre o valor recebido e o mostrado. Inclui 60 D4, 64 D2 e 78 D3.
  - Animação: mediana de 3,9 s, 90% em até 5,7 s.
  - Cálculo antes de começar: 87 ms em média.
- O primeiro ajuste, com a física da Etapa 0, deixou 2 rolagens sem trajetória assentada numa área pequena e 90% das animações em até 7,7 s.
  - Correções: arremesso proporcional à área, um pouco mais de amortecimento e o plano de reserva.

### Na mesa (navegador, mestre)

| Teste | Resultado |
|---|---|
| Rolagem `2d12+1d20+1d10+1d8+1d6+1d4+1d3+1d2` pelo chat | Os 9 dados pararam com as faces do log: 2, 12, 14, 2, 4, 3, 2, 2, 1. Animação de 3,9 s |
| Canvas sobre o mapa | 920×709 px, só a área do mapa (o painel do chat ao lado fica livre) |
| Desligar e religar a opção | Remove e recria o canvas; a escolha fica gravada |

A conferência em desenvolvimento lê da cena o que cada dado mostra ao parar e grava em `window.__mesaDados`. Ela só existe no modo de desenvolvimento.

**Para você conferir quando puder:**
1. Abra a mesa local com a janela em primeiro plano.
2. Role `/r 2d12+1d20+1d4` no chat.
3. Veja se o visual agrada: cores, tamanho dos números, D4 lido pelo vértice de cima.

### Correção encontrada no caminho

- Ao montar o mapa com a página oculta, a área visível podia ter largura e altura zero. A escala da vista virava 0 e o mapa ficava preto (aviso "`Infinity` is an invalid value" no console).
- Agora a mesa só enquadra o mapa quando tem as duas medidas.

## Pendências

- **"D20 art"**: as imagens originais estavam na extensão do Owlbear. Até chegarem, D20 e D10 usam a paleta provisória (roxo-escuro com dourado).
