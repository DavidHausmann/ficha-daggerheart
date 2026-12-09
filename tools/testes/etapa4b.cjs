// Testes da Etapa 4b (escuridão, visão e luz) no projeto mesa-teste, com contas fictícias.
// Uso: node tools/testes/etapa4b.cjs   (precisa de: npm install jpeg-js@0.4.4 --prefix local/testdeps)
// Mapa 1000×1000, célula 100 px, tiles de 512 (2×2, um nível). Cada tile é um JPEG de uma cor.
// Parede vertical x=500 (bloqueia luz) com porta fechada em y 400–500.
// Herói do jogador em (250,450), visão no escuro de 2 células (200 px).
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

// o ponto (x,y) está dentro do GeoJSON (par-ímpar sobre todos os anéis)?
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

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room, map;
  const arquivos = [];
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Etapa 4b' })).data;
    await pl.c.rpc('join_room', { code: (await gm.c.rpc('room_invite', { r: room })).data });
    const grid = { type: 'square', size: 100, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, unit: 'm', cell: 1.5 };
    map = (await gm.c.from('maps').insert({ room_id: room, name: 'Escuro', width: 1000, height: 1000, levels: 1, grid }).select('id').single()).data.id;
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
    await gm.c.from('walls').insert({ room_id: room, map_id: map, kind: 'segmento', points: [[700, 900], [900, 900]] });
    const door = (await gm.c.from('doors').insert({ room_id: room, map_id: map, points: [[500, 400], [500, 500]] }).select('id').single()).data.id;
    const T = (f) => gm.c.from('tokens').insert({ room_id: room, map_id: map, ...f }).select('id').single().then((r) => r.data.id);
    const heroi = await T({ name: 'Herói', x: 250, y: 450, controlled_by: pl.id, vision: 2 });
    const perto1 = await T({ name: 'Lobo perto', x: 300, y: 550 });
    const atras = await T({ name: 'Ogro atrás da porta', x: 700, y: 450 });
    const longe = await T({ name: 'Rato no fundo', x: 250, y: 880 });

    const avisos = [];
    const ch = pl.c.channel(`sala:${room}`, { config: { private: true } });
    ch.on('broadcast', { event: 'visao-alterada' }, () => avisos.push('visao'));
    await new Promise((res) => ch.subscribe((s) => s === 'SUBSCRIBED' && res()));
    await sleep(800);

    // ligar a escuridão
    let t0 = Date.now();
    let r = await gm.c.from('maps').update({ darkness: true }).eq('id', map);
    check(!r.error, `mestre liga a escuridão (${Date.now() - t0} ms)`);
    await sleep(1500);
    check(avisos.includes('visao'), 'jogador é avisado de que a visão mudou');
    const vis = async () => {
      const a = (await pl.c.rpc('my_vision', { m: map })).data;
      const e = (await pl.c.rpc('my_exploration', { m: map })).data;
      return a ? { ...a, explored: e?.explored } : a;
    };
    let v = await vis();
    check(v?.dark && dentro(v.current, 250, 450) && dentro(v.current, 380, 450), 'jogador vê ao redor do próprio token (visão no escuro)');
    check(!dentro(v.current, 600, 450), 'não vê através da porta fechada');
    check(!dentro(v.current, 250, 800), 'não vê além do alcance da visão no escuro');
    const ids = async () => ((await pl.c.from('tokens').select('id').eq('map_id', map)).data ?? []).map((t) => t.id);
    let vistos = await ids();
    check(vistos.includes(heroi) && vistos.includes(perto1), 'token dentro da visão chega');
    check(!vistos.includes(atras) && !vistos.includes(longe), 'tokens fora da visão (atrás da porta, no escuro) não chegam');

    // T-L1: luz radial ilumina área em linha de visão
    const luz = (await gm.c.from('lights').insert({ room_id: room, map_id: map, x: 250, y: 850, radius: 1.5 }).select('id').single()).data.id;
    await sleep(500);
    v = await vis();
    check(dentro(v.current, 250, 870), 'luz radial ilumina e o jogador vê a área iluminada em linha de visão');
    check((await ids()).includes(longe), 'token na área iluminada passa a chegar');

    // T-L2: luz atrás da porta; porta fechada bloqueia, aberta libera
    await gm.c.from('lights').insert({ room_id: room, map_id: map, x: 700, y: 450, radius: 1.5 });
    v = await vis();
    check(!dentro(v.current, 700, 450) && !(await ids()).includes(atras), 'luz atrás da porta fechada não é vista (T-L2)');
    t0 = Date.now();
    await gm.c.from('doors').update({ open: true }).eq('id', door);
    const tPorta = Date.now() - t0;
    v = await vis();
    check(dentro(v.current, 700, 450) && (await ids()).includes(atras), `porta aberta: o jogador vê a sala iluminada ao lado (${tPorta} ms)`);
    check(!dentro(v.current, 700, 200), 'mesmo com a porta aberta, a parede continua tapando o resto');
    await gm.c.from('doors').update({ open: false }).eq('id', door);
    v = await vis();
    check(!dentro(v.current, 700, 450), 'porta fechada de novo: deixa de ver');
    check(dentro(v.explored, 700, 450), 'mas a área continua na região explorada');

    // luz focal
    await gm.c.from('lights').insert({ room_id: room, map_id: map, x: 100, y: 100, radius: 2, angle: 60, direction: 0 });
    v = await vis();
    check(dentro(v.current, 250, 100) && !dentro(v.current, 100, 250), 'luz focal ilumina só o setor para onde aponta (T-L1)');

    // movimento muda a visão; exploração acumula
    t0 = Date.now();
    r = await pl.c.rpc('move_token', { t: heroi, tx: 250, ty: 250 });
    const tMov = Date.now() - t0;
    check(!r.error, `jogador move o token no escuro (${tMov} ms com recálculo da visão)`);
    v = await vis();
    check(dentro(v.current, 250, 150) && !dentro(v.current, 300, 550), 'visão acompanha o token');
    check(dentro(v.explored, 300, 550), 'região já vista continua explorada');
    vistos = await ids();
    check(!vistos.includes(perto1), 'token que ficou fora da visão deixa de chegar');

    // tiles
    const { data: lista } = await pl.c.functions.invoke('mapa-tiles', { body: { mapId: map, level: 0 } });
    const chaves = Object.fromEntries((lista?.tiles ?? []).map((t) => [`${t.tx}_${t.ty}`, t.corte ? 'corte' : 'url']));
    check(Object.keys(chaves).length === 4, `os 4 tiles tocam a região explorada (${JSON.stringify(chaves)})`);
    check(Object.values(chaves).every((x) => x === 'corte'), 'tiles na borda do explorado vêm marcados para recorte, sem URL');
    const cut = await cortar(pl, map, 0, 0);
    check(cut.status === 200 && cut.img.width === 512, 'função devolve o tile recortado');
    if (cut.img) {
      check(perto(px(cut.img, 250, 250), COR['0_0']), 'dentro do explorado: a imagem do mapa');
      // explorado em células inteiras: procura um ponto do tile 0_0 que ficou fora do explorado
      const ve = await vis();
      let fora = null;
      for (let yy = 10; yy < 512 && !fora; yy += 25) for (let xx = 10; xx < 512 && !fora; xx += 25) if (!dentro(ve.explored, xx, yy)) fora = [xx, yy];
      check(fora && perto(px(cut.img, fora[0], fora[1]), [11, 10, 15]), `fora do explorado: escuro (nada do mapa) em ${fora}`);
      check(dentro(ve.explored, 250, 250) && dentro(ve.explored, 299, 299), 'explorado em células inteiras: a célula inteira em volta do token (não só um círculo)');
    }
    // tile 1_1 só teve um canto visto (pela porta aberta, com a luz em 700,450)
    r = await cortar(pl, map, 1, 1);
    check(r.status === 200 && perto(px(r.img, 188, 10), COR['1_1']) && perto(px(r.img, 388, 438), [11, 10, 15]),
      'tile com só um canto visto: o canto mostra o mapa, o resto (nunca visto) vem escuro');
    r = await cortar(pl, map, 5, 5);
    check(r.status === 403, 'tile fora da região explorada: recorte recusado');
    r = await cortar(ix, map, 0, 0);
    check(r.status === 403, 'intruso: recorte recusado');
    r = await cortar(gm, map, 0, 0);
    check(r.status === 403, 'mestre não precisa de recorte (recebe os originais)');

    // paredes recortadas pela região explorada
    r = await pl.c.rpc('player_walls', { m: map });
    check(!(r.data ?? []).some((w) => w.points.some((p) => p[1] >= 900 && p[0] >= 700)), 'parede em área nunca explorada não chega');

    // permissões
    r = await pl.c.from('lights').select('id');
    check(!r.error && r.data.length === 0, 'jogador não lê as luzes');
    r = await pl.c.from('visibility_regions').select('map_id');
    check(r.error || r.data.length === 0, 'jogador não lê as regiões de visão direto');
    r = await pl.c.from('tokens').update({ vision: 50 }).eq('id', heroi);
    check(r.error, 'jogador não aumenta a própria visão');
    r = await pl.c.from('maps').update({ darkness: false }).eq('id', map).select('id');
    check(!r.error && r.data.length === 0, 'jogador não desliga a escuridão');
    r = await pl.c.rpc('forget_exploration', { m: map });
    check(r.error, 'jogador não apaga a exploração');
    r = await ix.c.rpc('my_vision', { m: map });
    check(r.error, 'intruso não recebe visão');
    r = await pl.c.from('lights').update({ radius: 50 }).eq('id', luz).select('id');
    check(!r.error && r.data.length === 0, 'jogador não altera luzes');

    // esquecer a exploração
    r = await gm.c.rpc('forget_exploration', { m: map });
    v = await vis();
    check(!r.error && !dentro(v.explored, 300, 550) && dentro(v.explored, 250, 150), 'mestre apaga a exploração: fica só o que se vê agora');

    // desligar
    await gm.c.from('maps').update({ darkness: false }).eq('id', map);
    v = await vis();
    vistos = await ids();
    check(v?.dark === false && vistos.length === 4, 'escuridão desligada: tudo volta a chegar');
    await ch.unsubscribe();
  } catch (e) {
    console.error(e); results.push(false);
  } finally {
    if (arquivos.length) await gm.c.storage.from('mapas').remove(arquivos);
    if (room) await gm.c.from('rooms').delete().eq('id', room);
    const ok = results.filter(Boolean).length;
    console.log(`\nEtapa 4b / escuridão e luz: ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
