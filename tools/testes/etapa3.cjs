// Testes da Etapa 3 (paredes, portas, movimento validado no servidor) no projeto mesa-teste, com contas fictícias.
// Uso: node tools/testes/etapa3.cjs
// Mapa 1000×1000, célula 100 px. Parede vertical em x=500 com porta em y 400–500. Bloco preenchido 700–800.
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const { createClient } = require(require.resolve('@supabase/supabase-js', { paths: [path.join(ROOT, 'mesa-app')] }));

const env = Object.fromEntries(fs.readFileSync(process.env.MESA_ENV_FILE || path.join(ROOT, 'mesa-app', '.env.local'), 'utf8')
  .split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const contas = JSON.parse(fs.readFileSync(process.env.MESA_CONTAS || path.join(ROOT, 'local', 'contas-teste.json'), 'utf8'));
const results = [];
const check = (cond, msg) => { results.push(!!cond); console.log((cond ? 'PASSOU ' : 'FALHOU ') + msg); };
const near = (a, b) => Math.abs(a - b) < 0.01;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(role) {
  const c = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: contas[role].email, password: contas[role].senha });
  if (error) throw error;
  await c.realtime.setAuth(data.session.access_token);
  return { c, id: data.user.id };
}

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room, room2;
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Etapa 3' })).data;
    await pl.c.rpc('join_room', { code: (await gm.c.rpc('room_invite', { r: room })).data });
    const grid = { type: 'square', size: 100, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, unit: 'm', cell: 1.5 };
    const map = (await gm.c.from('maps').insert({ room_id: room, name: 'Paredes', width: 1000, height: 1000, levels: 1, grid }).select('id').single()).data.id;
    await gm.c.from('maps').update({ ready: true }).eq('id', map);
    await gm.c.from('rooms').update({ active_map: map }).eq('id', room);
    const tok = (await gm.c.from('tokens').insert({ room_id: room, map_id: map, name: 'Herói', x: 150, y: 150, controlled_by: pl.id }).select('id').single()).data.id;

    // T-P1 / T-P2: as três formas
    const W = (f) => gm.c.from('walls').insert({ room_id: room, map_id: map, ...f }).select('id, points, closed, filled').single();
    let r = await W({ kind: 'segmento', points: [[500, 0], [500, 1000]] });
    check(!r.error, 'mestre cria parede por segmentos');
    const wSeg = r.data?.id;
    r = await W({ kind: 'retangulo', points: [[700, 700], [800, 700], [800, 800], [700, 800]], closed: true, filled: true });
    check(!r.error && r.data.filled, 'mestre cria retângulo preenchido');
    r = await W({ kind: 'livre', points: [[100, 700], [130, 690], [180, 720], [200, 780], [150, 820], [110, 790]], closed: true });
    check(!r.error && r.data.closed, 'linha livre com contorno fechado é aceita como polígono');
    r = await gm.c.from('walls').select('id, kind, points').eq('map_id', map);
    check(r.data?.length === 3 && r.data.find((w) => w.id === wSeg)?.points[1][1] === 1000, 'as três formas voltam do banco (recarregar)');
    r = await W({ kind: 'segmento', points: [[0, 0]] });
    check(r.error, 'parede com um ponto só é recusada');
    r = await W({ kind: 'segmento', points: [['a', 1], [2, 3]] });
    check(r.error, 'ponto inválido é recusado');
    r = await W({ kind: 'segmento', points: [[0, 0], [1, 1]], filled: true });
    check(r.error, 'preenchido exige contorno fechado');

    const door = (await gm.c.from('doors').insert({ room_id: room, map_id: map, points: [[500, 400], [500, 500]] }).select('id, open').single());
    check(!door.error && door.data.open === false, 'mestre cria porta (fechada)');
    const doorId = door.data?.id;
    r = await gm.c.from('doors').insert({ room_id: room, map_id: map, points: [[10, 10], [10, 10]] });
    check(r.error, 'porta de comprimento zero é recusada');

    // acesso
    // (desde a Etapa 4a o jogador recebe as paredes por player_walls(), recortadas pela névoa; sem névoa vêm todas)
    r = await pl.c.rpc('player_walls', { m: map });
    check(r.data?.length === 3, 'jogador recebe as paredes do mapa ativo');
    r = await ix.c.from('walls').select('id').eq('map_id', map);
    check(r.data?.length === 0 && (await ix.c.rpc('player_walls', { m: map })).error, 'intruso não vê paredes');
    r = await pl.c.from('walls').insert({ room_id: room, map_id: map, kind: 'segmento', points: [[0, 0], [1, 1]] });
    check(r.error, 'jogador não cria parede');
    r = await pl.c.from('walls').delete().eq('id', wSeg).select('id');
    check(!r.error && r.data.length === 0, 'jogador não apaga parede');
    r = await pl.c.from('doors').update({ open: true }).eq('id', doorId).select('id');
    check(!r.error && r.data.length === 0, 'jogador não abre porta');
    r = await gm.c.from('walls').select('geom').limit(1);
    check(r.error, 'a geometria interna não é exposta pela API');

    // T-P3: parede bloqueia
    r = await pl.c.rpc('move_token', { t: tok, tx: 850, ty: 150 });
    check(!r.error && r.data.blocked && near(r.data.x, 450) && near(r.data.y, 150), `jogador para antes da parede (x=${r.data?.x})`);
    r = await pl.c.from('tokens').update({ x: 850 }).eq('id', tok);
    check(r.error?.code === '42501', 'chamada direta à API para mover é recusada');
    r = await pl.c.from('tokens').select('x').eq('id', tok).single();
    check(near(r.data.x, 450), 'posição gravada continua antes da parede');

    // T-P4: porta fechada bloqueia, aberta libera
    r = await pl.c.rpc('move_token', { t: tok, tx: 150, ty: 450 });
    check(!r.error && !r.data.blocked, 'jogador anda livre do mesmo lado');
    r = await pl.c.rpc('move_token', { t: tok, tx: 850, ty: 450 });
    check(r.data?.blocked && near(r.data.x, 450), 'porta fechada bloqueia');

    const evPl = [];
    const ch = pl.c.channel(`sala:${room}`, { config: { private: true } })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'doors', filter: `room_id=eq.${room}` }, (p) => evPl.push(p));
    await new Promise((res) => ch.subscribe((s) => s === 'SUBSCRIBED' && res()));
    await sleep(1000);
    r = await gm.c.from('doors').update({ open: true }).eq('id', doorId).select('open').single();
    check(r.data?.open === true, 'mestre abre a porta');
    await sleep(2500);
    check(evPl.some((e) => e.new?.id === doorId && e.new.open === true), 'abertura chega ao jogador em tempo real');
    await ch.unsubscribe();
    r = await pl.c.rpc('move_token', { t: tok, tx: 850, ty: 450 });
    check(!r.error && !r.data.blocked && near(r.data.x, 850), 'porta aberta libera a passagem');
    r = await pl.c.rpc('move_token', { t: tok, tx: 150, ty: 150 });
    check(r.data?.blocked && r.data.x > 500, `parede fora do vão da porta continua bloqueando (x=${r.data?.x?.toFixed(1)})`);
    await gm.c.from('doors').update({ open: false }).eq('id', doorId);
    r = await pl.c.rpc('move_token', { t: tok, tx: 150, ty: 450 });
    check(r.data?.blocked, 'porta fechada de novo volta a bloquear');

    // bloco preenchido
    await pl.c.rpc('move_token', { t: tok, tx: 850, ty: 250 });
    r = await pl.c.rpc('move_token', { t: tok, tx: 750, ty: 750 });
    check(r.data?.blocked && r.data.y < 700, `jogador não entra no bloco preenchido (y=${r.data?.y?.toFixed(1)})`);

    // mestre e permissões
    // patch 10: parede bloqueia também o mestre; com `livre` (Alt ao soltar) ele reposiciona por cima de tudo
    const antesGm = (await gm.c.from('tokens').select('x,y').eq('id', tok).single()).data;
    r = await gm.c.rpc('move_token', { t: tok, tx: 750, ty: 750 });
    check(!r.error && r.data.blocked, `parede/bloco bloqueia também o mestre (de ${antesGm.x},${antesGm.y})`);
    r = await gm.c.rpc('move_token', { t: tok, tx: 150, ty: 150, livre: true });
    check(!r.error && !r.data.blocked && near(r.data.x, 150), 'mestre reposiciona livremente com movimento livre (Alt)');
    r = await pl.c.rpc('move_token', { t: tok, tx: 750, ty: 750, livre: true });
    check(!r.error && r.data.blocked, 'jogador pedindo movimento livre continua bloqueado');
    const tGm = (await gm.c.from('tokens').insert({ room_id: room, map_id: map, name: 'Ogro', x: 250, y: 250 }).select('id').single()).data.id;
    r = await pl.c.rpc('move_token', { t: tGm, tx: 350, ty: 250 });
    check(r.error?.code === '42501', 'jogador não move token do mestre pela função');
    r = await ix.c.rpc('move_token', { t: tok, tx: 200, ty: 150 });
    check(r.error, 'intruso não move token');
    r = await pl.c.rpc('move_token', { t: tok, tx: -500, ty: 99999 });
    check(!r.error && r.data.x >= 0 && r.data.y <= 1000, 'destino fora do mapa é limitado às bordas');

    // integridade entre salas
    room2 = (await ix.c.rpc('create_room', { room_name: 'Sala do intruso' })).data;
    const mX = (await ix.c.from('maps').insert({ room_id: room2, name: 'X', width: 10, height: 10 }).select('id').single()).data.id;
    r = await gm.c.from('walls').insert({ room_id: room, map_id: mX, kind: 'segmento', points: [[0, 0], [5, 5]] });
    check(r.error, 'parede não pode usar mapa de outra sala');
    r = await ix.c.from('doors').insert({ room_id: room2, map_id: map, points: [[0, 0], [5, 5]] });
    check(r.error, 'intruso não põe porta no mapa de outra sala');
  } catch (e) {
    console.error(e); results.push(false);
  } finally {
    if (room) await gm.c.from('rooms').delete().eq('id', room);
    if (room2) await ix.c.from('rooms').delete().eq('id', room2);
    const ok = results.filter(Boolean).length;
    console.log(`\nEtapa 3 / paredes e movimento: ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
