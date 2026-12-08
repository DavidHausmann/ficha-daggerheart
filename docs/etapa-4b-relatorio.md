# Etapa 4b — Escuridão, visão e luz

Data: 07/12/2026 · Projeto Supabase de testes `mesa-teste` · Ficha publicada e personagens reais: **não tocados**. Nada commitado.

## O que foi entregue

| Parte | Onde |
|---|---|
| Escuridão por mapa (`maps.darkness`), visão no escuro e luz própria nos tokens, tabela `lights`, região de visão por jogador | `supabase/migrations/20261211120000_escuridao_luz.sql` (aplicada) |
| Cálculo da visão no banco (linha de visão contra paredes e portas fechadas, luzes radiais e focais) e recálculo automático | mesma migração (`vis_poly`, `light_poly`, `recalc_vision` e gatilhos) |
| Regras: no escuro, o jogador só recebe tokens que enxerga; portas e paredes só da área explorada | mesma migração (`sees_point`, `fog_area`) |
| Tiles no escuro: só os que tocam a área explorada; os da borda são **recortados no servidor** na hora | `supabase/functions/mapa-tiles` (atualizada) e `supabase/functions/mapa-tile-cut` (nova, publicada) |
| Mapas passam a ser enviados em **JPEG** (antes WebP) | `mesa/src/mesa/tiles.ts`, `nevoa.ts` |
| Visão do jogador e camada escura | `mesa/src/mesa/useVisao.ts`, `Mesa.tsx` |
| Ferramenta Luz (L), ícones arrastáveis, alcances desenhados para o mestre, painel da luz | `Mesa.tsx`, `PainelLuz.tsx`, `desenho.tsx` |
| Liga/desliga escuridão e "Esquecer o explorado" | `PainelMapas.tsx` |
| Visão e luz no token (em células; luz focal com abertura e direção) | `PainelToken.tsx` |
| Testes | `tools/testes/etapa4b.cjs`; sala visual: `tools/testes/e2e4b_setup.cjs` |

## Como funciona

1. **O mestre liga a escuridão** no painel Mapas. Sem escuridão, nada muda em relação à 4a.
2. **O banco calcula a visão de cada jogador**, separadamente:
   - para cada token dele que não esteja oculto: o que está em linha de visão (raios contra paredes que bloqueiam luz e portas fechadas), limitado a **visão no escuro** do token (mínimo: o próprio tamanho) **ou** ao que estiver iluminado;
   - iluminado = luzes do mestre + luz própria dos tokens, cada uma também bloqueada por paredes e portas;
   - o resultado é a **visão atual**; ela se soma à **área explorada**, que fica guardada.
3. **Recalcula sozinho** quando um token anda, uma porta abre ou fecha, uma parede ou luz muda, ou a escuridão liga e desliga. Depois avisa pelo canal da sala (`visao-alterada`, só para o jogador afetado quando for o caso).
4. **O que o jogador recebe no escuro:**
   - **Tokens:** só os que ele enxerga agora (os dele sempre).
   - **Tiles:** os que tocam a área explorada. Os da borda vêm da função `mapa-tile-cut`, que lê o original no servidor, pinta de escuro tudo fora da área explorada e devolve o JPEG. O original desses tiles nunca sai.
   - **Paredes e portas:** só da área explorada (junto com a névoa, se houver).
   - **Luzes:** não recebe (só o mestre lê a tabela); vê apenas o efeito.
   - Na tela, o que foi explorado mas não está na visão atual aparece escurecido; tokens ali não aparecem.
5. **Arrasto:** com escuridão ligada, a posição durante o arrasto **não é transmitida** a ninguém. Os outros só recebem o resultado do servidor depois que o token para.

## Decisões de projeto

- **Visão por jogador, não compartilhada.** Cada jogador vê o que os próprios tokens veem. Compartilhar a visão do grupo pode virar opção depois; o padrão mais seguro é não vazar.
- **Cálculo no servidor.** O navegador do jogador nunca recebe a planta completa nem a posição das luzes, então não pode calcular sozinho; o banco calcula e entrega só o resultado.
- **Recorte de tiles no servidor, não no navegador do mestre** (diferente da névoa). A visão muda a cada passo de qualquer token, e não dá para depender do mestre estar com a sala aberta. Por isso os tiles passaram a ser **JPEG**: a função do servidor precisa decodificar a imagem, e o decodificador de JPEG roda bem lá; o de WebP não. Os mapas novos já saem em JPEG (qualidade 0,85, fundo escuro onde a imagem é transparente). Mapas antigos em WebP precisariam ser reenviados; no projeto de testes não havia nenhum.
- **Recálculo síncrono.** Medido no teste: ligar a escuridão ~97 ms, abrir/fechar porta ~52 ms, mover token ~47 ms. Não precisou de fila.
- **Memória do explorado.** O jogador continua vendo (escurecido) o mapa por onde já passou. O mestre tem o botão "Esquecer o explorado" para zerar.
- **Arrasto sem transmissão no escuro.** O arrasto ao vivo é efêmero e iria a todos da sala; filtrar por jogador exigiria o servidor no meio de cada mensagem. Mais simples e seguro: no escuro, não transmitir.

## Testes

### Banco e funções — `etapa4b.cjs`: **38/38**
- **Visão:**
  - o jogador vê ao redor do próprio token;
  - não vê através de porta fechada;
  - não vê além da visão no escuro.
- **Tokens:** dentro da visão chegam; atrás da porta e no escuro, não.
- **Luzes:**
  - luz radial ilumina o que está em linha de visão;
  - luz atrás de porta fechada não é vista; com a porta aberta, passa a ser (T-L2);
  - luz focal ilumina só o cone (T-L1).
- **Exploração:**
  - a visão acompanha o token;
  - a área explorada fica guardada depois que o token se afasta;
  - "esquecer" deixa só o que se vê agora.
- **Tiles:**
  - só os que tocam a área explorada;
  - o recorte do servidor mostra o mapa dentro do explorado e escuro fora;
  - tile fora do explorado: 403.
- **Permissões:**
  - o jogador não lê luzes nem regiões de visão;
  - não muda visão e luz do token nem a escuridão do mapa;
  - o intruso não recebe nada.
- **Desligar:** com a escuridão desligada, tudo volta ao comportamento da 4a.

### No navegador (mestre e jogador, sala `e2e4b_setup.cjs`)
- Ao ligar a escuridão, a tela do jogador fica escura com o círculo de visão do Herói. Só chegam os 2 tiles da borda, ambos recortados; no pixel, o escuro (11,10,15) aparece fora do explorado e o mapa dentro.
- O mestre põe uma luz (ferramenta L) perto do Rato: o Rato aparece ao vivo para o jogador, que não recebe o ícone da luz.
- O mestre arrasta a luz para trás da porta fechada: o Rato some e o Ogro continua invisível. Ao abrir a porta, o Ogro e a área iluminada aparecem, chegando os 4 tiles.
- O jogador arrasta o Herói no escuro: **0** mensagens de arrasto enviadas. Com a escuridão desligada, o mesmo arrasto envia **7** (prova de que a captura funcionava).
- Painel da luz: alcance 2, focal, direção 180° → o setor desenhado confere. Delete exclui.
- Sem erros novos no console.

### Regressão
Rodadas de novo depois da troca para JPEG: Etapa 1 (RLS) **29/29**, Etapa 2 **40/40** (o teste passou a enviar tiles `.jpg`), Etapa 3 **32/32**, Etapa 4a **44/44**, Etapa 4b **38/38**.

## Limitações conhecidas
- Com escuridão ligada, cada passo de token faz o jogador baixar de novo a lista de tiles e os recortes da borda. Com 4–5 jogadores e mapa grande, isso pode pesar; dá para pôr cache por versão na Etapa 8, se necessário.
- Luz é só claro/escuro: a cor da luz aparece só no ícone do mestre, não tinge o mapa.
- A luz própria de token (campo "Luz" no painel do token) usa o mesmo cálculo das luzes do mestre, mas não tem teste automático próprio.
- A visão do jogador é poligonal (96 raios + vértices). Em salas muito grandes o contorno fica levemente facetado.
