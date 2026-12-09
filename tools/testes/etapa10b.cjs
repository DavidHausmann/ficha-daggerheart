// Patch 10 / entrega B — paredes visíveis, anotações e modelos de área: permissões no banco (projeto mesa-teste, contas fictícias).
// Uso: node tools/testes/etapa10b.cjs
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
  return { c, id: data.user.id, token: data.session.access_token };
}

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room, room2;
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Patch 10 / entrega B' })).data;
    await pl.c.rpc('join_room', { code: (await gm.c.rpc('room_invite', { r: room })).data });
    const grid = { type: 'square', size: 100, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, unit: 'm', cell: 1.5 };
    const mk = async (name) => (await gm.c.from('maps').insert({ room_id: room, name, width: 1000, height: 1000, levels: 1, grid }).select('id').single()).data.id;
    const map = await mk('Ativo'), outro = await mk('Outro');
    await gm.c.from('maps').update({ ready: true }).in('id', [map, outro]);
    await gm.c.from('rooms').update({ active_map: map }).eq('id', room);

    // paredes visíveis
    await gm.c.from('walls').insert({ room_id: room, map_id: map, kind: 'segmento', points: [[500, 0], [500, 1000]] });
    const w2 = (await gm.c.from('walls').insert({ room_id: room, map_id: map, kind: 'segmento', points: [[0, 500], [400, 500]], visible: true }).select('id').single()).data?.id;
    let r = await pl.c.rpc('player_walls', { m: map });
    const vis = (r.data ?? []).filter((w) => w.visible).length, inv = (r.data ?? []).filter((w) => !w.visible).length;
    check(!r.error && vis === 1 && inv === 1, `jogador recebe as paredes com o aviso de visível (${vis} visível, ${inv} oculta)`);
    r = await pl.c.from('walls').update({ visible: false }).eq('id', w2).select('id');
    check(!r.error && r.data.length === 0, 'jogador não muda a visibilidade da parede');
    r = await gm.c.from('walls').update({ visible: false }).eq('id', w2).select('visible').single();
    check(!r.error && r.data.visible === false, 'mestre esconde a parede dos jogadores');

    // anotações
    const D = (cli, f) => cli.c.from('drawings').insert({ room_id: room, map_id: map, points: [[10, 10], [60, 80], [120, 40]], ...f }).select('id').single();
    r = await D(pl, {});
    check(!r.error, 'jogador desenha no mapa ativo');
    const dPl = r.data?.id;
    r = await D(pl, { map_id: outro });
    check(r.error, 'jogador não desenha em outro mapa');
    r = await D(pl, { publico: false });
    check(r.error, 'jogador não cria desenho oculto');
    r = await D(gm, { publico: false, color: '#ff0000' });
    check(!r.error, 'mestre cria desenho só para si');
    const dGm = r.data?.id;
    r = await pl.c.from('drawings').select('id').eq('map_id', map);
    const ids = (r.data ?? []).map((x) => x.id);
    check(ids.includes(dPl) && !ids.includes(dGm), 'jogador vê os públicos e não o desenho oculto do mestre');
    r = await D(pl, { color: 'red' });
    check(r.error, 'cor inválida recusada');
    r = await ix.c.from('drawings').select('id').eq('map_id', map);
    check(!r.error && r.data.length === 0, 'intruso não vê desenhos');
    r = await pl.c.from('drawings').delete().eq('id', dGm).select('id');
    check(!r.error && r.data.length === 0, 'jogador não apaga desenho alheio');
    r = await gm.c.from('drawings').delete().eq('id', dPl).select('id');
    check(!r.error && r.data.length === 1, 'mestre apaga desenho do jogador');

    // modelos de área
    const M = (cli, f) => cli.c.from('templates').insert({ room_id: room, map_id: map, kind: 'esfera', x: 300, y: 300, size: 2, ...f }).select('id').single();
    r = await M(pl, { kind: 'cone', direction: 45 });
    check(!r.error, 'jogador cria um cone');
    const tPl = r.data?.id;
    r = await pl.c.from('templates').update({ x: 350, size: 3 }).eq('id', tPl).select('x,size').single();
    check(!r.error && r.data.size === 3, 'jogador move e redimensiona o próprio modelo');
    r = await pl.c.from('templates').update({ publico: false }).eq('id', tPl);
    check(r.error, 'jogador não oculta modelo');
    r = await M(gm, { publico: false });
    const tGm = r.data?.id;
    check(!r.error, 'mestre cria modelo oculto');
    r = await pl.c.from('templates').select('id');
    check(!(r.data ?? []).some((x) => x.id === tGm), 'jogador não vê o modelo oculto do mestre');
    r = await pl.c.from('templates').update({ x: 10 }).eq('id', tGm).select('id');
    check(!r.error && r.data.length === 0, 'jogador não move modelo do mestre');
    r = await M(pl, { kind: 'triangulo' });
    check(r.error, 'tipo de modelo inválido recusado');
    r = await M(pl, { size: 500 });
    check(r.error, 'tamanho absurdo recusado');
    r = await gm.c.from('templates').update({ x: 500 }).eq('id', tPl).select('id');
    check(!r.error && r.data.length === 1, 'mestre move o modelo do jogador');

    // outra sala: nada vaza
    room2 = (await ix.c.rpc('create_room', { room_name: 'Sala do intruso' })).data;
    r = await ix.c.from('templates').insert({ room_id: room2, map_id: map, kind: 'esfera', x: 1, y: 1 });
    check(r.error, 'intruso não cria modelo no mapa de outra sala');
  } catch (e) {
    console.error(e); results.push(false);
  } finally {
    if (room) await gm.c.from('rooms').delete().eq('id', room);
    if (room2) await ix.c.from('rooms').delete().eq('id', room2);
    const ok = results.filter(Boolean).length;
    console.log(`\nPatch 10 / entrega B (banco): ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
