// Patch 10 / entrega D — ficha ⇄ mesa: qual ficha a mesa abre (vínculo local) e o botão de mapa no Conector.
// Sem rede: compila o módulo da mesa com esbuild e confere o Conector compilado.
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..', '..');
const esbuild = require(require.resolve('esbuild', { paths: [path.join(ROOT, 'mesa-app')] }));

const results = [];
const check = (cond, msg) => { results.push(!!cond); console.log((cond ? 'PASSOU ' : 'FALHOU ') + msg); };

const loja = new Map();
global.localStorage = {
  get length() { return loja.size; },
  key: (i) => [...loja.keys()][i] ?? null,
  getItem: (k) => (loja.has(k) ? loja.get(k) : null),
  setItem: (k, v) => loja.set(k, String(v)),
  clear: () => loja.clear(),
};

const out = esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'mesa-app', 'src', 'sala', 'PainelFicha.tsx')],
  bundle: true, write: false, format: 'cjs', platform: 'node', external: ['react', 'react/jsx-runtime'], jsx: 'automatic',
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(mod, mod.exports, (m) => require(require.resolve(m, { paths: [path.join(ROOT, 'mesa-app')] })));
const { fichaLocalDaSala } = mod.exports;

const SALA = 'sala-1';
check(fichaLocalDaSala(SALA) === null, 'sem vínculo neste aparelho: a mesa não mostra o botão Ficha');

loja.set('mesa:vinculo:abc-123', JSON.stringify({ roomId: 'outra', roomName: 'Outra' }));
check(fichaLocalDaSala(SALA) === null, 'vínculo de outra sala não abre ficha aqui');

loja.set('mesa:vinculo:escudo:camp-9', JSON.stringify({ roomId: SALA, roomName: 'S' }));
let f = fichaLocalDaSala(SALA);
check(f && f.escudo && f.href === '/mestre', 'mestre vinculado pelo Escudo: abre /mestre');

loja.set('mesa:vinculo:p 1/x', JSON.stringify({ roomId: SALA, roomName: 'S' }));
f = fichaLocalDaSala(SALA);
check(f && !f.escudo && f.href === '/personagem/p%201%2Fx/ficha', 'personagem vence o Escudo e a chave vai codificada na URL');

loja.clear();
loja.set('mesa:vinculo:quebrado', '{não é json');
loja.set('mesa:vinculo:bom', JSON.stringify({ roomId: SALA, roomName: 'S' }));
check(fichaLocalDaSala(SALA)?.href === '/personagem/bom/ficha', 'vínculo corrompido é ignorado sem esconder os outros');

const conectores = ['mesa-app/dist/conector.js', 'mesa/conector.js'].map((p) => path.join(ROOT, p)).filter((p) => fs.existsSync(p));
for (const p of conectores) {
  const js = fs.readFileSync(p, 'utf8');
  const rel = path.relative(ROOT, p).split(path.sep).join('/');
  check(js.includes('botao-mesa') && js.includes('Ir para a mesa'), `${rel}: botão de mapa ao lado do tema`);
  check(js.includes('header.topo .botao-tema'), `${rel}: botão ancorado no topo da ficha`);
}

const ok = results.filter(Boolean).length;
console.log(`\nPatch 10 / entrega D: ${ok}/${results.length} verificações passaram`);
process.exit(ok === results.length ? 0 : 1);
