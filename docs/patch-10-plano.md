# Patch 10 — diagnóstico e plano

Situação de partida (09/12/2026): `validar.sh` com 345/346. A única falha é a verificação de presença "mestre vê o jogador online" (Etapa 4c), que oscila: passou 1 vez em 3. Ela já existia antes do patch.

## 1. Diagnóstico dos problemas atuais

| Problema | Causa encontrada |
|---|---|
| A luz não revela através da névoa | A névoa pintada pelo mestre é uma trava independente. Tiles, tokens, paredes e portas só chegam ao jogador se estiverem na área revelada da névoa (`player_tiles`, `sees_point`, `fog_area`). A luz só entra no cálculo de visão no escuro (`recalc_vision`) e nunca abre a névoa. Num mapa sem escuridão, a luz não tem efeito nenhum. |
| Conexão e sincronização falham com a névoa ativa | Tempestade de pedidos. **Névoa:** cada gravação do mestre avisa todos os jogadores, e cada jogador refaz névoa, tokens, paredes e **todas** as partes do mapa (`tiles.renovar`). **Visão:** a visão é recalculada a cada movimento de token com luz e a cada parede ou luz alterada, uma linha por vez, sem agrupar. **Bloqueio:** a geometria pesada roda dentro do `move_token`, que segura a linha bloqueada. **Recortes:** os tiles de borda custam O(tiles²). No lado do jogador nada é agrupado nem adiado. |
| Os dados não aparecem na tela do mestre | Nada exclui o mestre. Há três causas possíveis: (a) a rolagem que chega com a aba da mesa oculta é descartada (o mestre costuma estar na ficha ou no Escudo); (b) se a primeira rolagem chega antes de a sala montar, o carregamento do palco falha e todas as rolagens seguintes são ignoradas; (c) um erro no meio da animação deixa a fila presa para sempre. |
| Os dados demoram no jogador | Cada rolagem passa por: até 16 simulações físicas na linha principal; espera de 2,6 s parada; 0,5 s de desaparecimento; e uma fila em série de até 3 rolagens. |
| A sombra fica depois da rolagem | Ao desaparecer, os dados reduzem a opacidade, mas a sombra não. Ela só some quando a fila esvazia, e se a fila travar, não some nunca. |
| A exploração mostra um círculo em volta do token | Com a visão padrão em 0, o que o jogador vê é um círculo do tamanho do token. A memória guarda a soma desses círculos (polígonos), não as células da grade. O movimento é em saltos, então o caminho também deixa buracos. A memória já é **individual por jogador** (uma linha por jogador e mapa). |

## 2. Decisões que mudam o comportamento atual

O usuário aprovou em 09/12/2026 as propostas 1 a 4 como recomendadas. As propostas 5 a 7 seguem como abaixo, salvo objeção.

1. **Luz × névoa.** Proposta: dentro da área iluminada, a luz abre a névoa **só onde um token do jogador tem linha de visão**. As paredes continuam bloqueando a luz e a visão. A área assim revelada entra na memória daquele jogador. A visão própria do token (sem luz) continua respeitando a névoa. Para esconder algo numa área iluminada, o mestre usa "Oculto" no token.
2. **Cenas.** Proposta: criar a tabela de cenas. Cada cena tem um ou mais mapas, cada um com sua posição. Paredes, névoa, luzes, tokens e visibilidade passam a ser da cena. Os mapas viram biblioteca do mestre. Cada mapa existente vira uma cena com o mesmo conteúdo, sem perda.
3. **ADM.** Proposta: o ADM tem todos os poderes de mestre, exceto apagar a sala, remover o dono ou tirar o ADM do dono. O dono sempre pode retirar o ADM de qualquer pessoa. O botão atual "Tornar mestre" vira "Dar ADM".
4. **Editar Vida, Estresse, Esperança e Armadura pela mesa.** Proposta: a mesa abre a ficha do próprio jogador num painel incorporado (mesma origem). A edição acontece na própria ficha, que continua sendo a fonte da verdade, e o HUD atualiza pelo envio que já existe. Não há escrita da mesa direto nos dados da ficha.
5. **Mestre e paredes.** A especificação manda o mestre também parar nas paredes. Proposta: bloquear por padrão; **Alt + arrastar** reposiciona sem colisão, para o mestre corrigir um token preso.
6. **Shift.** Hoje o Shift significa "soltar fora da grade". Proposta: Shift + arrastar um objeto selecionado **redimensiona**; soltar fora da grade passa para **Ctrl**.
7. **Botão direito.** Ordem de prioridade:
   1. Shift + direito = ping.
   2. Régua ativa: direito fixa um ponto.
   3. Desenho de parede em andamento: direito finaliza.
   4. Direito sobre um objeto selecionado: menu contextual.
   5. Segurar o direito no vazio: mostra o cursor aos outros.

   Só uma dessas ações acontece por clique.

## 3. Entregas (cada uma testada e publicada separadamente)

- **A.** Seção 1 (correções) e desempenho básico: agrupar e adiar avisos, deixar de redesenhar a cena a cada movimento.
- **B.** Paredes com 3 modos, desenho livre, régua, áreas (esfera e cone), ping, cursor, desfazer e refazer.
- **C.** Cenas, biblioteca e barra inferior, assets, props, montaria, notas, anexos e luz pelo menu contextual, ADM.
- **D.** Alternância entre ficha e mesa: botão de mapa na ficha e ficha incorporada na mesa.

## Entrega C — decisões de implementação (09/12/2026)

- **Cena = registro de `maps`.** Paredes, névoa, luzes, tokens e visão continuam ligados a ela, sem migração de dados:
  cada mapa existente já é uma cena idêntica. Cena nova pode ser montada com 1 a 12 mapas da biblioteca; o navegador do
  mestre compõe as imagens e corta os tiles pelo mesmo caminho do envio de hoje, então a entrega protegida dos tiles
  (névoa, escuridão, recorte) não muda. `maps.composicao` registra quais mapas e onde.
  Limite: mudar a composição de uma cena pronta = criar outra cena (paredes não são copiadas nesta entrega).
- **Biblioteca pessoal** (`library_items`, bucket `biblioteca/<dono>/`): mapas (nunca compartilhados) e arte
  (personagem, prop, montaria, objeto). Arte pode ser compartilhada com salas. Token usa `image_path = 'lib:<caminho>'`:
  a arte é enviada uma vez e reaproveitada; quem vê o token consegue a URL da arte, e só ele.
- **Props, montaria, anexos:** colunas novas em `tokens` (`kind`, `pinned`, `mount_id`, `rotation`, `anexos`).
  Prop fixado não anda (nem pelo mestre, sem desafixar). Montar/desmontar por RPC; cavaleiro e montaria andam juntos.
  Luz anexada a token usa os campos de luz que o token já tinha.
- **Notas** com visibilidade: do mestre (todos os ADMs), privada, todos, para uma pessoa.
- **ADM:** papel `gm` existente. Só o dono dá ou tira ADM; ADM não remove outro ADM nem o dono, não apaga a sala;
  `reclaim_room` devolve o controle ao dono.

## Entrega D — decisões de implementação (09/12/2026)

- **Ficha → mesa:** o Conector põe um botão com ícone de mapa em `header.topo`, logo antes de `.botao-tema`
  (a ficha compilada não é editada; se o React redesenhar o topo, o botão volta). Com vínculo, leva à sala na
  mesma aba; sem vínculo, à lista de salas.
- **Mesa → ficha:** botão "Ficha" (ou "Escudo", para o mestre vinculado pelo Escudo) abre a ficha num painel
  incorporado (iframe da mesma origem). A mesa sabe qual ficha abrir pelo vínculo que o Conector grava no
  aparelho (`mesa:vinculo:<personagem>`), porque os dados da ficha moram no IndexedDB do aparelho: em outro
  aparelho, sem a ficha, o botão não aparece. O painel fica montado depois da 1ª abertura (fechar não recarrega).
- **HUD:** sem caminho novo. A ficha incorporada roda o próprio Conector, que envia o snapshot como antes.
  Dentro da mesa, o Conector esconde o painel dele e o botão de mapa.
