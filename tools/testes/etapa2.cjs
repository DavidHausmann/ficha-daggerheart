// Testes de acesso da Etapa 2 (mapas, tiles, tokens, canal privado) no projeto mesa-teste, com contas fictícias.
// Uso: node tools/testes/etapa2.cjs   (precisa de mesa-app/node_modules e de local/contas-teste.json — rode rls_etapa1.py antes)
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const { createClient } = require(require.resolve('@supabase/supabase-js', { paths: [path.join(ROOT, 'mesa-app')] }));

const env = Object.fromEntries(fs.readFileSync(process.env.MESA_ENV_FILE || path.join(ROOT, 'mesa-app', '.env.local'), 'utf8')
  .split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const URL = env.VITE_SUPABASE_URL, KEY = env.VITE_SUPABASE_KEY;
const contas = JSON.parse(fs.readFileSync(process.env.MESA_CONTAS || path.join(ROOT, 'local', 'contas-teste.json'), 'utf8'));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const results = [];
function check(cond, msg) { results.push(!!cond); console.log((cond ? 'PASSOU ' : 'FALHOU ') + msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(role) {
  const c = createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: contas[role].email, password: contas[role].senha });
  if (error) throw error;
  await c.realtime.setAuth(data.session.access_token);
  return { c, id: data.user.id };
}

function subscribe(client, topic, onEvent) {
  return new Promise((resolve) => {
    const ch = client.channel(topic, { config: { private: true, broadcast: { self: false } } });
    ch.on('broadcast', { event: 'teste' }, (m) => onEvent && onEvent({ kind: 'broadcast', m }));
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'tokens' }, (m) => onEvent && onEvent({ kind: 'pg', m }));
    let done = false;
    ch.subscribe((status) => { if (!done && status !== 'CLOSED') { done = true; resolve({ ch, status }); } });
    setTimeout(() => { if (!done) { done = true; resolve({ ch, status: 'SEM_RESPOSTA' }); } }, 10000);
  });
}

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room, room2;
  try {
    // preparação
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Etapa 2' })).data;
    const code = (await gm.c.rpc('room_invite', { r: room })).data;
    await pl.c.rpc('join_room', { code });
    const mA = (await gm.c.from('maps').insert({ room_id: room, name: 'Mapa A', width: 600, height: 400, tile_size: 512, levels: 1 }).select('id').single()).data.id;
    const mB = (await gm.c.from('maps').insert({ room_id: room, name: 'Mapa B', width: 600, height: 400, tile_size: 512, levels: 1 }).select('id').single()).data.id;
    check(mA && mB, 'mestre cria dois mapas');
    const up = await gm.c.storage.from('mapas').upload(`${room}/${mA}/t/0/0_0.jpg`, PNG, { contentType: 'image/jpeg' });
    check(!up.error, 'mestre envia tile do mapa A');
    await gm.c.storage.from('mapas').upload(`${room}/${mB}/t/0/0_0.jpg`, PNG, { contentType: 'image/jpeg' });
    await gm.c.from('maps').update({ ready: true }).eq('id', mA);
    const act = await gm.c.from('rooms').update({ active_map: mA }).eq('id', room).select('id').single();
    check(!act.error, 'mestre define o mapa A como ativo');

    // mapas
    let r = await pl.c.from('maps').select('id').eq('room_id', room);
    check(r.data?.length === 1 && r.data[0].id === mA, 'jogador vê só o mapa ativo');
    r = await ix.c.from('maps').select('id').eq('room_id', room);
    check(r.data?.length === 0, 'intruso não vê mapas');
    r = await pl.c.from('maps').insert({ room_id: room, name: 'X', width: 10, height: 10 });
    check(r.error, 'jogador não cria mapa');
    r = await pl.c.from('maps').update({ name: 'hack' }).eq('id', mA).select('id');
    check(!r.error && r.data.length === 0, 'jogador não renomeia mapa');
    r = await pl.c.from('rooms').update({ active_map: mB }).eq('id', room).select('id');
    check(!r.error && r.data.length === 0, 'jogador não troca o mapa ativo');

    // Storage direto
    r = await pl.c.storage.from('mapas').download(`${room}/${mA}/t/0/0_0.jpg`);
    check(r.error, 'jogador não baixa tile direto do Storage');
    r = await pl.c.storage.from('mapas').list(`${room}/${mA}/t/0`);
    check(!r.error && r.data.length === 0, 'jogador não lista tiles');
    r = await ix.c.storage.from('mapas').download(`${room}/${mA}/t/0/0_0.jpg`);
    check(r.error, 'intruso não baixa tile');
    r = await pl.c.storage.from('mapas').upload(`${room}/${mA}/t/0/9_9.jpg`, PNG, { contentType: 'image/jpeg' });
    check(r.error, 'jogador não envia tile');
    r = await gm.c.storage.from('mapas').upload(`${room}/${mA}/t/0/bad.jpg`, Buffer.from('x'), { contentType: 'text/plain' });
    check(r.error, 'bucket recusa tipo de arquivo não permitido');

    // Edge Function
    const tiles = (who, body) => who.c.functions.invoke('mapa-tiles', { body });
    r = await tiles(pl, { mapId: mA, level: 0 });
    check(!r.error && r.data.tiles.length === 1, 'jogador recebe URL assinada do mapa ativo');
    if (!r.error) {
      const res = await fetch(r.data.tiles[0].url);
      check(res.status === 200, 'URL assinada baixa o tile');
    }
    r = await tiles(pl, { mapId: mB, level: 0 });
    check(r.error && r.error.context?.status === 404, 'jogador não recebe tiles de mapa inativo');
    r = await tiles(ix, { mapId: mA, level: 0 });
    check(r.error && r.error.context?.status === 404, 'intruso não recebe tiles');
    r = await tiles(gm, { mapId: mB, level: 0 });
    check(r.error && r.error.context?.status === 409, 'mapa não pronto é recusado');
    const anon = await fetch(`${URL}/functions/v1/mapa-tiles`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ mapId: mA, level: 0 }) });
    check(anon.status === 401, 'sem login a função recusa');

    // tokens
    const t = async (fields) => (await gm.c.from('tokens').insert({ room_id: room, map_id: mA, x: 35, y: 35, ...fields }).select('id').single());
    const t1 = (await t({ name: 'Herói', controlled_by: pl.id })).data.id;
    const t2 = (await t({ name: 'Aliado' })).data.id;
    const t3 = (await t({ name: 'Emboscada', hidden: true })).data.id;
    const t4 = (await gm.c.from('tokens').insert({ room_id: room, map_id: mB, name: 'Outro mapa', x: 0, y: 0 }).select('id').single()).data.id;
    check(t1 && t2 && t3 && t4, 'mestre cria tokens');
    r = await pl.c.from('tokens').select('id').eq('room_id', room);
    const seen = new Set((r.data || []).map((x) => x.id));
    check(seen.has(t1) && seen.has(t2) && !seen.has(t3) && !seen.has(t4), 'jogador vê só tokens visíveis do mapa ativo');
    r = await ix.c.from('tokens').select('id').eq('room_id', room);
    check(r.data?.length === 0, 'intruso não vê tokens');
    r = await pl.c.rpc('move_token', { t: t1, tx: 105, ty: 35 });
    check(!r.error && r.data?.x === 105, 'jogador move o próprio token (move_token)');
    r = await pl.c.rpc('move_token', { t: t2, tx: 300, ty: 35 });
    check(r.error?.code === '42501', 'jogador não move token de outro');
    r = await pl.c.from('tokens').update({ name: 'Renomeado' }).eq('id', t1);
    check(r.error?.code === '42501', 'jogador não renomeia o próprio token');
    r = await pl.c.from('tokens').update({ hidden: true }).eq('id', t1);
    check(r.error?.code === '42501', 'jogador não oculta token');
    r = await pl.c.from('tokens').update({ controlled_by: null }).eq('id', t1);
    check(r.error?.code === '42501', 'jogador não troca o controlador');
    r = await pl.c.from('tokens').delete().eq('id', t1).select('id');
    check(!r.error && r.data.length === 0, 'jogador não apaga token');
    r = await pl.c.from('tokens').insert({ room_id: room, map_id: mA, name: 'X', x: 0, y: 0 });
    check(r.error, 'jogador não cria token');
    r = await gm.c.from('tokens').update({ controlled_by: ix.id }).eq('id', t2);
    check(r.error, 'controlador precisa ser participante');

    // integridade entre salas
    room2 = (await ix.c.rpc('create_room', { room_name: 'Sala do intruso' })).data;
    const mX = (await ix.c.from('maps').insert({ room_id: room2, name: 'Mapa X', width: 10, height: 10 }).select('id').single()).data.id;
    r = await gm.c.from('rooms').update({ active_map: mX }).eq('id', room);
    check(r.error, 'mapa ativo não pode ser de outra sala');
    r = await gm.c.from('tokens').insert({ room_id: room, map_id: mX, name: 'X', x: 0, y: 0 });
    check(r.error, 'token não pode usar mapa de outra sala');
    r = await ix.c.from('tokens').insert({ room_id: room2, map_id: mA, name: 'X', x: 0, y: 0 });
    check(r.error, 'intruso não põe token no mapa de outra sala');
    r = await ix.c.storage.from('mapas').upload(`${room}/${mA}/t/0/1_0.jpg`, PNG, { contentType: 'image/jpeg' });
    check(r.error, 'intruso não envia tile para sala alheia');

    // Realtime privado
    const evPl = [], evIx = [];
    const sGm = await subscribe(gm.c, `sala:${room}`);
    const sPl = await subscribe(pl.c, `sala:${room}`, (e) => evPl.push(e));
    const sIx = await subscribe(ix.c, `sala:${room}`, (e) => evIx.push(e));
    check(sGm.status === 'SUBSCRIBED' && sPl.status === 'SUBSCRIBED', 'mestre e jogador entram no canal privado da sala');
    check(sIx.status !== 'SUBSCRIBED', `intruso é recusado no canal privado (${sIx.status})`);
    await sleep(1500);
    await sGm.ch.send({ type: 'broadcast', event: 'teste', payload: { ok: 1 } });
    await gm.c.from('tokens').update({ x: 140 }).eq('id', t2);
    await gm.c.from('tokens').update({ x: 141 }).eq('id', t3);
    await sleep(3000);
    check(evPl.some((e) => e.kind === 'broadcast'), 'jogador recebe broadcast do mestre');
    const pgIds = evPl.filter((e) => e.kind === 'pg').map((e) => e.m.new?.id);
    check(pgIds.includes(t2), 'jogador recebe mudança de token visível');
    check(!pgIds.includes(t3), 'jogador não recebe mudança de token oculto');
    check(evIx.length === 0, 'intruso não recebe nada');
    for (const s of [sGm, sPl, sIx]) await s.ch.unsubscribe();
  } catch (e) {
    console.error(e); results.push(false);
  } finally {
    // limpeza
    for (const [who, r] of [[gm, room], [ix, room2]]) {
      if (!r) continue;
      const { data: maps } = await who.c.from('maps').select('id').eq('room_id', r);
      for (const m of maps || []) {
        const { data: files } = await who.c.storage.from('mapas').list(`${r}/${m.id}/t/0`);
        if (files?.length) await who.c.storage.from('mapas').remove(files.map((f) => `${r}/${m.id}/t/0/${f.name}`));
      }
      await who.c.from('rooms').delete().eq('id', r);
    }
    const ok = results.filter(Boolean).length;
    console.log(`\nEtapa 2 / acesso: ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
