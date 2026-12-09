#!/bin/sh
# Etapa 8 (+ patch 10): validação completa da mesa no projeto mesa-teste (contas e personagens fictícios).
# Roda todas as baterias, confere que a ficha publicada não foi tocada e que a mesa compila.
# Uso: sh tools/testes/validar.sh
cd "$(dirname "$0")/../.." || exit 1
falhou=0
resumo=""

rodar() { # nome comando...
  nome="$1"; shift
  saida=$("$@" 2>&1)
  cod=$?
  linha=$(printf '%s\n' "$saida" | grep -E 'verifica' | tail -1)
  [ -z "$linha" ] && linha="(sem resumo)"
  if [ $cod -eq 0 ]; then st="OK   "; else st="FALHA"; falhou=1; printf '%s\n' "$saida" | grep -E 'FALHOU|Error|erro' | head -10; fi
  resumo="$resumo
$st $nome — $linha"
}

echo "Validação da mesa — $(date '+%d/%m/%Y %H:%M')"
rodar "Etapa 1  contas, salas e RLS"           python -I tools/testes/rls_etapa1.py
rodar "Etapa 2  mapa, tiles e tokens"          node tools/testes/etapa2.cjs
rodar "Etapa 3  paredes, portas, movimento"    node tools/testes/etapa3.cjs
rodar "Etapa 4a névoa e mapa protegido (T-S1)" node tools/testes/etapa4a.cjs
rodar "Etapa 4b escuridão e luz"               node tools/testes/etapa4b.cjs
rodar "Etapa 4c chat, presença, rolagens"      node tools/testes/etapa4c.cjs
rodar "Etapa 5  Conector (banco)"              node tools/testes/etapa5.cjs
rodar "Etapa 6  HUD"                           node tools/testes/etapa6.cjs
rodar "Etapa 7  dados 3D (motor)"              node tools/testes/etapa7.cjs
rodar "Patch 10 luz através da névoa e memória" node tools/testes/etapa10a.cjs
rodar "Patch 10 paredes, desenhos e modelos"  node tools/testes/etapa10b.cjs
rodar "Patch 10 biblioteca, objetos, notas, ADM" node tools/testes/etapa10c.cjs
rodar "Patch 10 ficha ⇄ mesa" node tools/testes/etapa10d.cjs

# isolamento: a ficha publicada (arquivos da raiz) não pode ter mudado
if git diff --quiet HEAD -- index.html owlbear-combate.js owlbear-combate-bridge.js assets 2>/dev/null; then
  resumo="$resumo
OK    Ficha publicada intocada (index.html, owlbear-combate*.js, assets iguais ao último commit)"
else
  falhou=1
  resumo="$resumo
FALHA Ficha publicada foi alterada: $(git diff --stat HEAD -- index.html owlbear-combate.js owlbear-combate-bridge.js assets | tail -1)"
fi

# CSS: cada classe de layout da mesa definida uma vez só (um segundo `.mesa-area {` zerou a altura do mapa em produção)
dup=$(grep -oE '^\.[a-z-]+ \{' mesa-app/src/styles.css | sort | uniq -d | grep -E 'mesa|sala' || true)
if [ -z "$dup" ]; then
  resumo="$resumo
OK    CSS sem regras de layout duplicadas (.mesa-area, .sala-*)"
else
  falhou=1
  resumo="$resumo
FALHA CSS com regra duplicada: $dup"
fi

# a mesa e o Conector compilam
if (cd mesa-app && npm run build >/dev/null 2>&1); then
  resumo="$resumo
OK    Build da mesa e do Conector"
else
  falhou=1
  resumo="$resumo
FALHA Build da mesa e do Conector"
fi

printf '%s\n\n' "$resumo"
if [ $falhou -eq 0 ]; then echo "RESULTADO: tudo passou"; else echo "RESULTADO: há falhas"; fi
exit $falhou
