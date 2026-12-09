// Patch 10 / seção 1 — luz através da névoa, memória por jogador e recálculo agrupado (projeto mesa-teste, contas fictícias).
// Uso: node tools/testes/etapa10a.cjs   (precisa de: npm install jpeg-js@0.4.4 --prefix local/testdeps)
// Mapa 1000×1000, célula 100 px, 4 tiles de 512 (cada um de uma cor). Só névoa (sem escuridão), tudo coberto.
// Parede vertical x=500 (bloqueia luz). Jogador 1: herói em (250,450). Jogador 2 (conta "intruso", entra na sala): (750,150).
// Luz A em (250,700) do lado do jogador 1; luz B em (750,450) do lado do jogador 2.
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const { createClient } = require(require.resolve('@supabase/supabase-js', { paths: [path.join(ROOT, 'mesa-app')] }));
const jpeg = require(require.resolve('jpeg-js', { paths: [path.join(ROOT, 'local', 'testdeps')] }));

const env = Object.fromEntries(fs.readFileSync(process.env.MESA_ENV_FILE || path.join(ROOT, 'mesa-app', '.env.local'), 'utf8')
  .split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const contas = JSON.parse(fs.readFileSync(process.env.MESA_CONTAS || path.join(ROOT, 'local', 'contas-teste.json'), 'utf8'));
const results = [];
const check = (cond, msg) => { results.push(!!cond); console.log((cond ? 'PASSOU ' : 'FALHOU ') + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(role) {
  const c = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: contas[role].email, password: contas[role].senha });
  if (error) throw error;
  await c.realtime.setAuth(data.session.access_token);
  return { c, id: data.user.id, token: data.session.access_token };
}
const COR = { '0_0': [200, 40, 40], '1_0': [40, 200, 40], '0_1': [40, 40, 200], '1_1': [200, 200, 40] };
function jpg(rgb) {
  const w = 512, h = 512, data = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) { data[i * 4] = rgb[0]; data[i * 4 + 1] = rgb[1]; data[i * 4 + 2] = rgb[2]; data[i * 4 + 3] = 255; }
  return jpeg.encode({ data, width: w, height: h }, 90).data;
}
function dentro(g, x, y) {
  const rs = [];
  const col = (g) => { if (!g) return; if (g.type === 'Polygon') rs.push(...g.coordinates); else if (g.type === 'MultiPolygon') g.coordinates.forEach((p) => rs.push(...p)); else if (g.type === 'GeometryCollection') g.geometries.forEach(col); };
  col(g);
  let d = false;
  for (const r of rs) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
async function cortar(cli, mapId, tx, ty) {
  const res = await fetch(`${env.VITE_SUPABASE_URL}/functions/v1/mapa-tile-cut`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cli.token}`, apikey: env.VITE_SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mapId, level: 0, tx, ty }),
  });
  if (!res.ok) return { status: res.status };
  return { status: res.status, img: jpeg.decode(new Uint8Array(await res.arrayBuffer()), { useTArray: true }) };
}
const px = (img, x, y) => Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));
const perto = (a, b, tol = 30) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const ESCURO = [11, 10, 15];

(async () => {
  const gm = await login('mestre'), p1 = await login('jogador'), p2 = await login('intruso');
  let room, map;
  const arquivos = [];
  const canais = [];
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Patch 10 / luz e névoa' })).data;
    const code = (await gm.c.rpc('room_invite', { r: room })).data;
    await p1.c.rpc('join_room', { code });
    await p2.c.rpc('join_room', { code });
    const grid = { type: 'square', size: 100, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, unit: 'm', cell: 1.5 };
    map = (await gm.c.from('maps').insert({ room_id: room, name: 'Névoa', width: 1000, height: 1000, levels: 1, grid }).select('id').single()).data.id;
    const base = `${room}/${map}`;
    for (const [k, rgb] of Object.entries(COR)) {
      const p = `${base}/t/0/${k}.jpg`;
      const r = await gm.c.storage.from('mapas').upload(p, new Blob([jpg(rgb)], { type: 'image/jpeg' }), { contentType: 'image/jpeg', upsert: true });
      if (r.error) throw r.error;
      arquivos.push(p);
    }
    await gm.c.from('maps').update({ ready: true }).eq('id', map);
    await gm.c.from('rooms').update({ active_map: map }).eq('id', room);
    await gm.c.from('walls').insert({ room_id: room, map_id: map, kind: 'segmento', points: [[500, 0], [500, 1000]] });
    const T = (f) => gm.c.from('tokens').insert({ room_id: room, map_id: map, ...f }).select('id').single().then((r) => r.data.id);
    const heroi = await T({ name: 'Herói', x: 250, y: 450, controlled_by: p1.id, vision: 1 });
    await T({ name: 'Batedora', x: 750, y: 150, controlled_by: p2.id, vision: 1 });
    const lobo = await T({ name: 'Lobo na luz A', x: 260, y: 720 });
    const ogro = await T({ name: 'Ogro na luz B', x: 760, y: 470 });
    // névoa ligada cobrindo tudo
    let r = await gm.c.from('fog').insert({ map_id: map, room_id: room, enabled: true, block: 32, runs: [], tiles: {} });
    check(!r.error, 'mestre liga a névoa cobrindo o mapa inteiro');

    const avisos = { p1: 0 };
    const ch = p1.c.channel(`sala:${room}`, { config: { private: true } });
    ch.on('broadcast', { event: 'visao-alterada' }, (m) => { if (m.payload?.user_id === p1.id) avisos.p1++; });
    await new Promise((res) => ch.subscribe((s) => s === 'SUBSCRIBED' && res()));
    canais.push(ch);
    await sleep(600);

    const ids = async (cli) => ((await cli.c.from('tokens').select('id').eq('map_id', map)).data ?? []).map((t) => t.id);
    const exp = async (cli) => (await cli.c.rpc('my_exploration', { m: map })).data;
    const lista = async (cli) => {
      const { data } = await cli.c.functions.invoke('mapa-tiles', { body: { mapId: map, level: 0 } });
      return Object.fromEntries((data?.tiles ?? []).map((t) => [`${t.tx}_${t.ty}`, t.corte ? 'corte' : 'url']));
    };

    // sem luz: névoa esconde tudo (a visão própria do token não abre a névoa)
    check(Object.keys(await lista(p1)).length === 0, 'sem luz: nenhum tile chega ao jogador (névoa cobre tudo)');
    check(!(await ids(p1)).includes(lobo), 'sem luz: o lobo sob a névoa não chega');

    // luz A do lado do jogador 1
    const luzA = (await gm.c.from('lights').insert({ room_id: room, map_id: map, x: 250, y: 700, radius: 2, angle: 360 }).select('id').single()).data.id;
    await sleep(300);
    let e1 = await exp(p1);
    check(dentro(e1?.lit_explored, 250, 700) && dentro(e1?.lit_explored, 250, 560), 'luz A abre a névoa na linha de visão do jogador 1 (entra na memória dele)');
    check((await ids(p1)).includes(lobo), 'o lobo na área iluminada passa a chegar ao jogador 1');
    let l1 = await lista(p1);
    check(l1['0_1'] === 'corte' && !l1['1_0'] && !l1['1_1'], `jogador 1 recebe só o tile iluminado, recortado (${JSON.stringify(l1)})`);
    let cut = await cortar(p1, map, 0, 1);
    check(cut.status === 200 && perto(px(cut.img, 250, 188), COR['0_1']), 'no recorte, a área iluminada mostra o mapa');
    check(cut.img && perto(px(cut.img, 20, 478), ESCURO), 'no recorte, fora da luz continua escuro (névoa)');
    check((await cortar(p1, map, 1, 0)).status === 403, 'tile do outro lado da parede: recorte recusado');

    // luz B atrás da parede para o jogador 1, mas na linha de visão do jogador 2
    await gm.c.from('lights').insert({ room_id: room, map_id: map, x: 750, y: 450, radius: 2, angle: 360 });
    await sleep(300);
    e1 = await exp(p1);
    const e2 = await exp(p2);
    check(!dentro(e1?.lit_explored, 750, 450) && !(await ids(p1)).includes(ogro), 'luz B atrás da parede: o jogador 1 não vê nada dela (T-L2 com névoa)');
    check(dentro(e2?.lit_explored, 750, 450) && (await ids(p2)).includes(ogro), 'o jogador 2 vê a área da luz B e o ogro');
    check(!dentro(e2?.lit_explored, 250, 700), 'memória individual: o jogador 2 não ganha o que o jogador 1 viu');
    const l2 = await lista(p2);
    check(!!l2['1_0'], `jogador 2 recebe o tile da luz B (${JSON.stringify(l2)})`);
    // tiles da esquerda podem chegar ao jogador 2 só pela faixa x 500–512 (do lado dele da parede): o resto vem escuro
    const c2 = l2['0_1'] ? await cortar(p2, map, 0, 1) : null;
    check(!c2 || (c2.status === 200 && perto(px(c2.img, 250, 188), ESCURO) && perto(px(c2.img, 100, 20), ESCURO)),
      'no recorte do jogador 2, o lado do jogador 1 (atrás da parede) vem escuro');

    // luz A apagada: deixa de ver o lobo, mas a memória continua (tile segue chegando)
    await gm.c.from('lights').update({ enabled: false }).eq('id', luzA);
    await sleep(300);
    check(!(await ids(p1)).includes(lobo), 'luz A apagada: o lobo deixa de chegar (não está mais iluminado)');
    l1 = await lista(p1);
    check(l1['0_1'] === 'corte', 'a área que a luz mostrou continua na memória do jogador 1');

    // paredes inseridas num só comando: um recálculo (um aviso), não um por parede
    await sleep(800);
    avisos.p1 = 0;
    await gm.c.from('walls').insert([0, 1, 2, 3, 4].map((i) => ({ room_id: room, map_id: map, kind: 'segmento', points: [[50 + i * 20, 50], [60 + i * 20, 60]] })));
    await sleep(1500);
    check(avisos.p1 === 1, `5 paredes num comando geram 1 recálculo para o jogador (avisos: ${avisos.p1})`);

    // o jogador não manipula luzes nem a própria memória
    r = await p1.c.from('lights').update({ enabled: true }).eq('id', luzA).select('id');
    check(!r.error && r.data.length === 0, 'jogador não acende luzes');
    r = await p1.c.rpc('my_exploration', { m: map });
    check(!r.error, 'jogador lê a própria memória');
    r = await p1.c.rpc('needs_vision', { m: map });
    check(r.error, 'funções internas fechadas ao jogador');

    // o mestre apaga a exploração: some também o que a luz revelou
    await gm.c.rpc('forget_exploration', { m: map });
    l1 = await lista(p1);
    check(!l1['0_1'], 'mestre apaga a exploração: o que a luz revelou também é esquecido');
    void heroi;
  } catch (e) {
    console.error(e); results.push(false);
  } finally {
    for (const ch of canais) await ch.unsubscribe();
    if (arquivos.length) await gm.c.storage.from('mapas').remove(arquivos);
    if (room) await gm.c.from('rooms').delete().eq('id', room);
    const ok = results.filter(Boolean).length;
    console.log(`\nPatch 10 / luz e névoa: ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
