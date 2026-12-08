#!/bin/sh
# Etapa 5: põe a mesa compilada e o Conector na CÓPIA de teste da ficha (local/ficha-teste), na mesma origem,
# como ficará em produção (ficha em /, mesa em /mesa/). A ficha publicada e os arquivos da raiz não são tocados.
# Uso: (cd mesa-app && npm run build) && sh tools/montar-conector-teste.sh
set -e
cd "$(dirname "$0")/.."
test -f local/ficha-teste/index.html || sh tools/make-test-copy.sh
rm -rf local/ficha-teste/mesa && cp -r mesa-app/dist local/ficha-teste/mesa
grep -q '/mesa/conector.js' local/ficha-teste/index.html || \
  sed -i 's#<script src="/owlbear-combate.js"></script>#<script src="/owlbear-combate.js"></script>\n    <script src="/mesa/conector.js"></script>#' local/ficha-teste/index.html
grep -n 'script' local/ficha-teste/index.html
# texto do painel de combate (só na cópia): com a mesa vinculada, quem rola é a ficha
grep -q 'Mesa vinculada' local/ficha-teste/owlbear-combate.js || \
  sed -i "s#bridge.getLink(character.id) ? 'Owlbear vinculado · as faces voltam da mesa'#bridge.getLink(character.id)?.rcId ? 'Mesa vinculada · a ficha rola e envia o resultado à mesa' : bridge.getLink(character.id) ? 'Owlbear vinculado · as faces voltam da mesa'#" local/ficha-teste/owlbear-combate.js
grep -c 'Mesa vinculada' local/ficha-teste/owlbear-combate.js
