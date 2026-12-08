#!/bin/sh
# Cria uma cópia ISOLADA da ficha em local/ficha-teste (servida em outra porta = outra origem = IndexedDB separado).
# A ficha publicada e os arquivos da raiz do repositório não são alterados.
set -e
cd "$(dirname "$0")/.."
rm -rf local/ficha-teste && mkdir -p local/ficha-teste
cp -r index.html assets arte dominios icone.png icone.svg owlbear-combate.css owlbear-combate.js owlbear-combate-bridge.js local/ficha-teste/
cp tools/poc/probe.js local/ficha-teste/probe.js
# injeta a sonda logo depois do owlbear-combate.js, só na cópia
sed -i 's#<script src="/owlbear-combate.js"></script>#<script src="/owlbear-combate.js"></script>\n    <script src="/probe.js"></script>#' local/ficha-teste/index.html
echo "copia pronta em local/ficha-teste"
