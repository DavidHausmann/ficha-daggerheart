// Testes da Etapa 7 (dados 3D): bateria do motor sem navegador.
// Compila mesa/src/dados/motor.ts com o esbuild da mesa e confere, para muitas rolagens, que cada dado
// termina mostrando exatamente o valor recebido (face pré-definida), incluindo D4 (pelo vértice), D2, D3 e o descartado.
// Uso: node tools/testes/etapa7.cjs
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const esbuild = require(require.resolve('esbuild', { paths: [path.join(ROOT, 'mesa-app')] }));

const results = [];
const check = (cond, msg) => { results.push(!!cond); console.log((cond ? 'PASSOU ' : 'FALHOU ') + msg); };

const out = esbuild.buildSync({
  entryPoints: [path.join(ROOT, 'mesa-app', 'src', 'dados', 'motor.ts')], bundle: true, platform: 'node', format: 'cjs', write: false,
  nodePaths: [path.join(ROOT, 'mesa-app', 'node_modules')],
});
const m = { exports: {} };
new Function('module', 'exports', 'require', out.outputFiles[0].text)(m, m.exports, require);
const { modelo, planejar, valorMostrado, pedidosDe, LADOS_3D, QUADROS_POR_S } = m.exports;

// sólidos: número de valores e de simetrias esperados
const esperado = { 2: [2, 2], 3: [6, 24], 4: [4, 12], 6: [6, 24], 8: [8, 24], 10: [10, 10], 12: [12, 60], 20: [20, 60] };
for (const l of LADOS_3D) {
  const md = modelo(l);
  const vals = [...new Set(md.valores.map((v) => v.value))].sort((a, b) => a - b);
  const faixa = Array.from({ length: l }, (_, i) => i + 1);
  check(JSON.stringify(vals) === JSON.stringify(faixa) && md.valores.length === esperado[l][0] && md.sym.length >= esperado[l][1] / (l === 2 ? 1 : 1) && md.sym.length > 0,
    `d${l}: valores 1..${l} (${md.valores.length} posições) e ${md.sym.length} simetrias`);
}

// conversão das rolagens do log
const ped = pedidosDe([{ d: 12, f: 7, k: 'hope' }, { d: 12, f: 3, k: 'fear' }, { d: 20, f: 15 }, { d: 20, f: 4, x: true }, { d: 100, f: 42 }, { d: 10, f: 10 }]);
check(ped.length === 5 && ped[0].estilo === 'esperanca' && ped[1].estilo === 'medo' && ped[2].estilo === 'd20' && ped[3].descartado && ped[4].estilo === 'd10',
  'rolagem do log vira dados 3D (Esperança, Medo, D20, descartado; d100 fica só no log)');
check(pedidosDe(Array.from({ length: 40 }, () => ({ d: 6, f: 1 }))).length === 12, 'no máximo 12 dados animados por rolagem');

// determinismo: mesmo seed e área → mesma trajetória
const area = { x: 7, z: 4.5 };
const a = planejar([{ lados: 20, valor: 20, estilo: 'd20' }, { lados: 4, valor: 3, estilo: 'padrao' }], 123456, area);
const b = planejar([{ lados: 20, valor: 20, estilo: 'd20' }, { lados: 4, valor: 3, estilo: 'padrao' }], 123456, area);
check(JSON.stringify(a.quadros[a.quadros.length - 1]) === JSON.stringify(b.quadros[b.quadros.length - 1]) && a.quadros.length === b.quadros.length,
  'mesmo seed → mesma trajetória (todos veem o mesmo arremesso na mesma tela)');

// bateria: rolagens com 1 a 8 dados de todos os tipos, em áreas de tamanhos diferentes
let rng = 987654321;
const rand = () => { rng = (rng * 1103515245 + 12345) >>> 0; return rng / 4294967296; };
const tipos = [[12, 'esperanca'], [12, 'medo'], [20, 'd20'], [10, 'd10'], [8, 'padrao'], [6, 'padrao'], [4, 'padrao'], [3, 'padrao'], [2, 'padrao'], [12, 'padrao']];
const areas = [{ x: 7, z: 4.5 }, { x: 4, z: 3 }, { x: 11, z: 6 }];
let total = 0, erros = 0, falhas = 0, tentativas = 0, piorAlinh = 1;
const duracoes = [];
const porLados = {};
const t0 = Date.now();
for (let n = 0; n < 150; n++) {
  const dados = Array.from({ length: 1 + (n % 8) }, () => {
    const [lados, estilo] = tipos[Math.floor(rand() * tipos.length)];
    return { lados, estilo, valor: 1 + Math.floor(rand() * lados) };
  });
  try {
    const p = planejar(dados, Math.floor(rand() * 2 ** 32), areas[n % areas.length]);
    tentativas += p.tentativa;
    duracoes.push(p.quadros.length / QUADROS_POR_S);
    dados.forEach((d, i) => {
      const r = valorMostrado(d.lados, p.quadros[p.quadros.length - 1][i], p.correcoes[i]);
      total++;
      porLados[d.lados] = (porLados[d.lados] || 0) + 1;
      piorAlinh = Math.min(piorAlinh, r.alinhamento);
      if (r.valor !== d.valor) { erros++; console.log(`  divergência: d${d.lados} pedido ${d.valor} mostrado ${r.valor}`); }
    });
  } catch (e) { falhas++; console.log('  falha:', e.message); }
}
const ms = Date.now() - t0;
duracoes.sort((x, y) => x - y);
const mediana = duracoes[Math.floor(duracoes.length / 2)], p90 = duracoes[Math.floor(duracoes.length * 0.9)];
console.log(`  ${total} dados (${Object.entries(porLados).map(([l, c]) => `d${l}:${c}`).join(' ')}), ${tentativas} trajetórias refeitas, ` +
  `animação mediana ${mediana.toFixed(1)} s, 90% até ${p90.toFixed(1)} s, cálculo médio ${(ms / 150).toFixed(0)} ms por rolagem`);
check(falhas === 0, 'bateria: toda rolagem achou trajetória assentada');
check(erros === 0 && total > 500, `bateria: ${total} dados, ${erros} divergências entre o valor recebido e o mostrado`);
check(piorAlinh > 0.8, `bateria: o valor de cima é inequívoco (pior alinhamento ${piorAlinh.toFixed(3)}; > 0,96 = assentado)`);
check(p90 <= 6, 'bateria: 90% das animações em até 6 s');
check(ms / 150 < 400, 'bateria: cálculo antes da animação abaixo de 0,4 s em média');

const ok = results.filter(Boolean).length;
console.log(`\nEtapa 7 / dados 3D: ${ok}/${results.length} verificações passaram`);
process.exit(ok === results.length ? 0 : 1);
