# Etapa 8 — Validação em sala de teste (relatório final antes da produção)

Status: **roteiro da §8 aprovado** no projeto `mesa-teste`, com contas e personagens fictícios. Nada foi publicado nem commitado. A **Etapa 9** (produção) precisa da sua aprovação.

## Como rodar a validação

```sh
sh tools/testes/validar.sh
```

O script roda todas as baterias e confere duas coisas extras: que a ficha publicada não foi tocada (`index.html`, `owlbear-combate*.js` e `assets` iguais ao último commit) e que a mesa e o Conector compilam. Leva cerca de 5 minutos.

Resultado de 08/12/2026:

| Bateria | Verificações |
|---|---|
| Etapa 1: contas, salas e RLS | 29/29 |
| Etapa 2: mapa, tiles e tokens | 40/40 |
| Etapa 3: paredes, portas e movimento | 32/32 |
| Etapa 4a: névoa e mapa protegido (T-S1) | 44/44 |
| Etapa 4b: escuridão e luz | 38/38 |
| Etapa 4c: chat, presença e rolagens | 45/45 |
| Etapa 5: Conector (banco) | 44/44 |
| Etapa 6: HUD | 14/14 |
| Etapa 7: dados 3D (motor, 669 dados) | 16/16 |
| Ficha publicada intocada | OK |
| Build da mesa e do Conector | OK |
| **Total** | **302/302** |

## Roteiro da sala de teste (§8)

| ID | Verificação | Onde foi conferido | Resultado |
|---|---|---|---|
| T-V1/V2 | Vínculo, troca de personagem, queda e reconexão | Banco (etapa5) e navegador | Troca substitui o vínculo; offline → "Desconectado" → "Conectado"; a fila de envios esvazia com o horário original; vínculo órfão é limpo com aviso |
| T-R1/R2/R5 | Rolagem calculada pela ficha, mesmas faces e total na mesa, ficha sem esperar | Navegador (Etapas 5 e 7) | "2d12+1d6 = 15 com Esperança", com as faces iguais às da ficha. O envio é *fire-and-forget*: a ficha mostra o resultado na hora. Os dados 3D param nas faces do log (9 de 9 numa rolagem mista; 669 de 669 na bateria) |
| T-R3 | Fórmulas livres (`1d2 + 2d3`, negativos) | Navegador e banco | "1d2+2d3-1 = 4" pela ficha; "2d7" recusado com mensagem em português; D2 e D3 em 3D |
| T-H1/H2 | PV, Estresse, Esperança e Armadura no HUD | Navegador e banco (etapa6) | HUD igual à ficha. "Marcar 1 PV" na ficha mudou o HUD do mestre em 588 ms; no banco, chega em cerca de 90 ms. Outra sala não recebe |
| T-H3/H4 | Log com causa | Navegador (Etapa 5) | "pv 1 → 3 · recebeu 12 de dano (limiar maior)"; "estresse 2 → 3 · alteração manual" |
| T-P3 | Token bloqueado por parede, também em chamada direta à API | etapa3 | Aprovado |
| T-P4 + T-L2 | Porta fechada bloqueia passagem e luz; aberta libera | etapa3, etapa4b e navegador | Aprovado (a luz atrás da porta revelou o Ogro só com a porta aberta) |
| T-N1–N4 | Névoa preenchida, removida, apagada com bordas suaves; paredes intactas | etapa4a e navegador | Aprovado |
| T-L1/L3 | Luz focal e radial respeitando paredes, portas e alcance | etapa4b e navegador | Aprovado |
| **T-S1** | **Segurança**: o jogador pede à API todos os tiles e tokens → só recebe os liberados; tiles de borda sem conteúdo oculto | etapa4a e etapa4b | Aprovado |

## Isolamento dos dados reais

- A ficha de teste roda numa cópia (`local/ficha-teste`, porta 8766), com IndexedDB próprio, e só tem os personagens fictícios `teste-fixture-1..3`.
- As fichas reais (app instalado e `ficha.trama3d.app.br`) não foram lidas nem alteradas.
- O backend `mesa-teste` é separado, com contas `@teste.mesa.local`. As senhas ficam em `local/`, fora do git.
- Todas as salas de teste criadas durante as etapas foram apagadas ao final.

## Diferença em relação ao plano

- **Playwright com dois navegadores isolados não foi montado.**
  - Ele exigiria baixar os navegadores do Playwright (centenas de MB).
  - A mesma cobertura veio por dois caminhos:
    - as baterias de banco, que entram como mestre, jogador e intruso, com Realtime real;
    - os testes manuais no navegador, com mestre e jogador em origens separadas (`localhost` e `127.0.0.1`).
  - Se você quiser a automação de navegador para as próximas mudanças, ela pode entrar como tarefa à parte.
- **Visual dos dados 3D.** A conferência das faces foi feita, mas o navegador do Claude não desenha a página quando a janela do app está em segundo plano. Vale você olhar a animação uma vez (instruções no relatório da Etapa 7).

## O que a Etapa 9 envolve (precisa da sua aprovação)

1. **Criar o projeto Supabase `mesa`** de produção. O plano gratuito pausa após 7 dias sem uso; para sessões regulares, o plano Pro custa cerca de US$ 25/mês.
2. **Aplicar as 8 migrações** de `supabase/migrations/` e publicar as Edge Functions.
3. **Configurar um SMTP próprio** para o cadastro e a recuperação de senha. O SMTP padrão do Supabase é limitado e recusou os domínios de teste.
4. **Publicar a mesa em `/mesa/`** no GitHub Pages da ficha.
5. **Ligar o Conector na ficha publicada**: uma linha `<script src="/mesa/conector.js">` no `index.html` e a troca do texto do painel de combate no `owlbear-combate.js`.
6. **Commit e push** do branch `mesa-dev`.
7. **Migração opcional de personagens para a conta**, só depois e **com backup exportado antes**. O Conector não precisa dela.

## Pendências conhecidas

- **"D20 art"** do Owlbear: D20 e D10 usam uma paleta provisória.
- O texto do painel de combate só atualiza ao vincular quando o painel volta a desenhar.
- O d100 não tem dado 3D próprio e aparece só no log.
