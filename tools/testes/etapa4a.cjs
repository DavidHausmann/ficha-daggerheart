// Testes da Etapa 4a (névoa e entrega protegida do mapa) no projeto mesa-teste, com contas fictícias.
// Uso: node tools/testes/etapa4a.cjs
// Mapa 1024×1024, tiles de 512 (nível 0: 2×2; nível 1: 1). Célula 100 px.
// Revelado: x 0–768, y 0–512 (blocos de 32 px). Tile 0/0_0 todo revelado, 0/1_0 borda, 0/0_1 e 0/1_1 ocultos.
// Cada arquivo falso diz o que é ("ORIG ..." ou "JOG ..."), para provar qual versão o jogador recebeu.
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const { createClient } = require(require.resolve('@supabase/supabase-js', { paths: [path.join(ROOT, 'mesa-app')] }));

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
  return { c, id: data.user.id };
}

const H1 = '0123456789abcdef', H2 = 'fedcba9876543210';
const runsAte = (linhas, colFim) => Array.from({ length: linhas }, (_, y) => [y, 0, colFim]);

async function tilesDe(cli, mapId, level) {
  const { data, error } = await cli.c.functions.invoke('mapa-tiles', { body: { mapId, level } });
  if (error) return { error };
  const out = {};
  for (const t of data.tiles) out[`${t.tx}_${t.ty}`] = await (await fetch(t.url)).text();
  return { tiles: out };
}

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room, room2, map;
  const arquivos = [];
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Etapa 4a' })).data;
    await pl.c.rpc('join_room', { code: (await gm.c.rpc('room_invite', { r: room })).data });
    const grid = { type: 'square', size: 100, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, unit: 'm', cell: 1.5 };
    map = (await gm.c.from('maps').insert({ room_id: room, name: 'Névoa', width: 1024, height: 1024, levels: 2, grid }).select('id').single()).data.id;
    const base = `${room}/${map}`;
    const up = async (p, txt) => {
      const r = await gm.c.storage.from('mapas').upload(`${base}/${p}`, new Blob([txt], { type: 'image/jpeg' }), { contentType: 'image/jpeg', upsert: true });
      if (r.error) throw r.error;
      arquivos.push(`${base}/${p}`);
    };
    for (const k of ['0_0', '1_0', '0_1', '1_1']) await up(`t/0/${k}.jpg`, `ORIG 0/${k}`);
    await up('t/1/0_0.jpg', 'ORIG 1/0_0');
    await up(`j/0/1_0-${H1}.jpg`, 'JOG 0/1_0');
    await up(`j/1/0_0-${H2}.jpg`, 'JOG 1/0_0');
    await gm.c.from('maps').update({ ready: true }).eq('id', map);
    await gm.c.from('rooms').update({ active_map: map }).eq('id', room);

    const T = (f) => gm.c.from('tokens').insert({ room_id: room, map_id: map, ...f }).select('id').single().then((r) => r.data.id);
    const tVis = await T({ name: 'Visível', x: 150, y: 150 });
    const tNev = await T({ name: 'Na névoa', x: 900, y: 900 });
    const tMeu = await T({ name: 'Meu na névoa', x: 950, y: 750, controlled_by: pl.id });
    const W = (f) => gm.c.from('walls').insert({ room_id: room, map_id: map, ...f }).select('id').single().then((r) => r.data.id);
    const wLonga = await W({ kind: 'segmento', points: [[0, 300], [1000, 300]] });
    await W({ kind: 'segmento', points: [[100, 900], [400, 900]] });
    await W({ kind: 'retangulo', points: [[700, 800], [800, 800], [800, 900], [700, 900]], closed: true, filled: true });
    const wMeia = await W({ kind: 'retangulo', points: [[600, 400], [1000, 400], [1000, 700], [600, 700]], closed: true, filled: true });
    const dVis = (await gm.c.from('doors').insert({ room_id: room, map_id: map, points: [[300, 250], [300, 350]] }).select('id').single()).data.id;
    const dNev = (await gm.c.from('doors').insert({ room_id: room, map_id: map, points: [[200, 950], [300, 950]] }).select('id').single()).data.id;

    // sem névoa: tudo como antes
    let r = await tilesDe(pl, map, 0);
    check(Object.keys(r.tiles ?? {}).length === 4, 'sem névoa o jogador recebe os 4 tiles do nível 0');
    r = await pl.c.from('tokens').select('id').eq('map_id', map);
    check(r.data?.length === 3, 'sem névoa o jogador vê os 3 tokens');

    // paredes e portas antes da névoa (para T-N4)
    const paredesAntes = JSON.stringify((await gm.c.from('walls').select('id, points, closed, filled').eq('map_id', map).order('id')).data);
    const portasAntes = JSON.stringify((await gm.c.from('doors').select('id, points, open').eq('map_id', map).order('id')).data);

    // canal do jogador para os avisos do banco
    const avisos = [];
    const ch = pl.c.channel(`sala:${room}`, { config: { private: true } });
    for (const ev of ['nevoa-alterada', 'paredes-alteradas', 'tokens-recarregar']) ch.on('broadcast', { event: ev }, (m) => avisos.push(ev));
    await new Promise((res) => ch.subscribe((s) => s === 'SUBSCRIBED' && res()));
    await sleep(800);

    // T-N1: liga a névoa com parte revelada
    const fog = { map_id: map, room_id: room, enabled: true, mask_path: `${base}/nevoa/1.png`, block: 32,
      tiles: { '0/0_0': 'f', '0/1_0': H1, '1/0_0': H2 }, runs: runsAte(16, 23) };
    r = await gm.c.from('fog').insert(fog).select('version').single();
    check(!r.error && r.data.version === 1, 'mestre liga a névoa');
    await sleep(2000);
    check(avisos.includes('nevoa-alterada'), 'jogador é avisado pelo banco de que a névoa mudou');

    // T-S1: tiles
    r = await tilesDe(pl, map, 0);
    const t0 = r.tiles ?? {};
    check(Object.keys(t0).sort().join(',') === '0_0,1_0', `jogador recebe só os tiles que tocam a área revelada (${Object.keys(t0).join(',')})`);
    check(t0['0_0'] === 'ORIG 0/0_0', 'tile todo revelado vem do original');
    check(t0['1_0'] === 'JOG 0/1_0', 'tile de borda vem da versão já recortada, nunca do original');
    r = await tilesDe(pl, map, 1);
    check(r.tiles?.['0_0'] === 'JOG 1/0_0', 'nível mais afastado também vem recortado');
    r = await tilesDe(gm, map, 0);
    check(Object.values(r.tiles ?? {}).filter((v) => v.startsWith('ORIG')).length === 4, 'mestre recebe os 4 originais');
    r = await pl.c.storage.from('mapas').download(`${base}/t/0/1_1.jpg`);
    check(r.error, 'jogador não baixa tile oculto direto do Storage');
    r = await pl.c.storage.from('mapas').download(`${base}/nevoa/1.png`);
    check(r.error, 'jogador não lê a máscara da névoa');
    r = await tilesDe(ix, map, 0);
    check(r.error, 'intruso não recebe tiles');

    // tokens
    r = await pl.c.from('tokens').select('id').eq('map_id', map);
    const ids = (r.data ?? []).map((t) => t.id);
    check(ids.includes(tVis) && !ids.includes(tNev), 'token na névoa não chega ao jogador; o visível chega');
    check(ids.includes(tMeu), 'o token do próprio jogador chega mesmo na névoa');

    // paredes recortadas
    r = await pl.c.from('walls').select('id').eq('map_id', map);
    check(!r.error && r.data.length === 0, 'jogador não lê a tabela de paredes');
    r = await pl.c.rpc('player_walls', { m: map });
    const pw = r.data ?? [];
    const longa = pw.filter((w) => w.id.startsWith(wLonga));
    const maxX = Math.max(...longa.flatMap((w) => w.points.map((p) => p[0])));
    check(longa.length === 1 && maxX > 860 && maxX <= 868.01, `parede longa chega recortada na área revelada + margem (até x=${maxX})`);
    check(!pw.some((w) => w.points.some((p) => p[1] > 612.01)), 'nenhum trecho de parede além da margem da área revelada');
    const meia = pw.filter((w) => w.id.startsWith(wMeia));
    check(meia.length === 1 && meia[0].filled && meia[0].closed, 'bloco preenchido parcialmente visível chega recortado e preenchido');
    check(pw.length === 2, `paredes totalmente na névoa não chegam (${pw.length} recortes)`);
    r = await ix.c.rpc('player_walls', { m: map });
    check(r.error, 'intruso não recebe paredes');

    // portas
    r = await pl.c.from('doors').select('id').eq('map_id', map);
    const pd = (r.data ?? []).map((d) => d.id);
    check(pd.includes(dVis) && !pd.includes(dNev), 'porta na névoa não chega; a da área revelada chega');

    // forma revelada para o jogador
    r = await pl.c.rpc('player_fog', { m: map });
    check(r.data?.enabled && r.data.runs.length === 16, 'jogador recebe a forma da área revelada');
    r = await pl.c.from('fog').select('tiles').eq('map_id', map);
    check(!r.error && r.data.length === 0, 'jogador não lê a tabela da névoa');
    r = await ix.c.rpc('player_fog', { m: map });
    check(r.error, 'intruso não recebe a névoa');
    r = await ix.c.rpc('fog_visible', { m: map, x: 100, y: 100 });
    check(r.data === false, 'intruso não sonda a névoa de outra sala');

    // validação e permissões
    r = await pl.c.from('fog').update({ runs: runsAte(32, 31) }).eq('map_id', map).select('map_id');
    check(!r.error && r.data.length === 0, 'jogador não altera a névoa');
    r = await gm.c.from('fog').update({ tiles: { '0/0_0': 'x' } }).eq('map_id', map);
    check(r.error, 'marca de tile inválida é recusada');
    r = await gm.c.from('fog').update({ tiles: { '../0_0': 'f' } }).eq('map_id', map);
    check(r.error, 'chave de tile inválida é recusada');
    r = await gm.c.from('fog').update({ runs: [[0, 5, 2]] }).eq('map_id', map);
    check(r.error, 'faixa revelada invertida é recusada');
    r = await gm.c.from('fog').update({ mask_path: `outra/${map}/nevoa/1.png` }).eq('map_id', map);
    check(r.error, 'máscara fora da pasta do mapa é recusada');

    // tokens entrando e saindo da névoa
    avisos.length = 0;
    await gm.c.rpc('move_token', { t: tNev, tx: 150, ty: 450, livre: true });
    await sleep(2000);
    check(avisos.includes('tokens-recarregar'), 'token saindo da névoa avisa os jogadores');
    r = await pl.c.from('tokens').select('id').eq('id', tNev);
    check(r.data?.length === 1, 'token que saiu da névoa passa a chegar');
    await gm.c.rpc('move_token', { t: tNev, tx: 900, ty: 900, livre: true });
    r = await pl.c.from('tokens').select('id').eq('id', tNev);
    check(r.data?.length === 0, 'token que voltou para a névoa some para o jogador');
    r = await pl.c.rpc('move_token', { t: tMeu, tx: 950, ty: 950 });
    r = await pl.c.from('tokens').select('id').eq('id', tMeu);
    check(r.data?.length === 1, 'jogador continua vendo o próprio token andando na névoa');

    // aviso de paredes
    avisos.length = 0;
    await gm.c.from('walls').update({ blocks_light: false }).eq('id', wLonga);
    await sleep(2000);
    check(avisos.includes('paredes-alteradas'), 'mudança de parede avisa os jogadores');

    // T-N4: mexer na névoa não altera paredes e portas
    r = await gm.c.from('fog').update({ runs: runsAte(32, 31), tiles: { '0/0_0': 'f', '0/1_0': 'f', '0/0_1': 'f', '0/1_1': 'f', '1/0_0': 'f' } }).eq('map_id', map).select('version').single();
    check(r.data?.version === 2, 'mestre revela o mapa inteiro (versão 2)');
    const paredesDepois = JSON.stringify((await gm.c.from('walls').select('id, points, closed, filled').eq('map_id', map).order('id')).data);
    const portasDepois = JSON.stringify((await gm.c.from('doors').select('id, points, open').eq('map_id', map).order('id')).data);
    check(paredesAntes === paredesDepois && portasAntes === portasDepois, 'paredes e portas idênticas depois de editar a névoa (T-N4)');
    r = await tilesDe(pl, map, 0);
    check(Object.values(r.tiles ?? {}).filter((v) => v.startsWith('ORIG')).length === 4, 'tudo revelado: jogador recebe os originais');
    r = await pl.c.from('tokens').select('id').eq('map_id', map);
    check(r.data?.length === 3, 'tudo revelado: jogador vê todos os tokens');

    // cobrir tudo
    r = await gm.c.from('fog').update({ runs: [], tiles: {} }).eq('map_id', map).select('version').single();
    r = await tilesDe(pl, map, 0);
    check(Object.keys(r.tiles ?? {}).length === 0, 'tudo coberto: nenhum tile chega');
    r = await pl.c.rpc('player_walls', { m: map });
    check(r.data?.length === 0, 'tudo coberto: nenhuma parede chega');
    r = await pl.c.from('tokens').select('id').eq('map_id', map);
    check(r.data?.length === 1 && r.data[0].id === tMeu, 'tudo coberto: só o próprio token chega');

    // desligar
    await gm.c.from('fog').update({ enabled: false }).eq('map_id', map);
    r = await tilesDe(pl, map, 0);
    check(Object.keys(r.tiles ?? {}).length === 4, 'névoa desligada: volta a entregar tudo');

    // integridade entre salas
    room2 = (await ix.c.rpc('create_room', { room_name: 'Sala do intruso' })).data;
    r = await ix.c.from('fog').insert({ map_id: map, room_id: room2, enabled: false });
    check(r.error, 'intruso não cria névoa para mapa de outra sala');
    await ch.unsubscribe();
  } catch (e) {
    console.error(e); results.push(false);
  } finally {
    if (arquivos.length) await gm.c.storage.from('mapas').remove(arquivos);
    if (room) await gm.c.from('rooms').delete().eq('id', room);
    if (room2) await ix.c.from('rooms').delete().eq('id', room2);
    const ok = results.filter(Boolean).length;
    console.log(`\nEtapa 4a / névoa e mapa protegido: ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
