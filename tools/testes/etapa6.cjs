// Testes da Etapa 6 (HUD) no projeto mesa-teste, com contas fictícias.
// Token ligado ao personagem, aviso de recarga do HUD, saída da sala, e o tempo real do snapshot (T-H2).
// Uso: node tools/testes/etapa6.cjs
// Uso: node tools/testes/etapa5.cjs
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


const snap = (pv) => ({
  nome: 'TESTE Fixture', nivel: 1, classe: 'Guardião', subclasse: 'Firme', forma: null, evasao: 9, limiarMaior: 7, limiarGrave: 14,
  pv: { max: 6, atual: pv }, estresse: { max: 6, atual: 0 }, esperanca: { max: 6, atual: 2 }, armadura: { max: 3, atual: 0 }, condicoes: [],
});
const canal = (u, room, on) => new Promise((res) => {
  const ch = u.c.channel(`sala:${room}`, { config: { private: true } });
  on(ch);
  ch.subscribe((s) => s === 'SUBSCRIBED' && res(ch));
});

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room, room2;
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Etapa 6' })).data;
    const convite = (await gm.c.rpc('room_invite', { r: room })).data;
    await pl.c.rpc('join_room', { code: convite });
    const grid = { type: 'square', size: 100, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, unit: 'm', cell: 1.5 };
    const map = (await gm.c.from('maps').insert({ room_id: room, name: 'HUD', width: 1000, height: 1000, levels: 1, grid }).select('id').single()).data.id;
    await gm.c.from('maps').update({ ready: true }).eq('id', map);
    await gm.c.from('rooms').update({ active_map: map }).eq('id', room);
    const rc = (await pl.c.from('room_characters').insert({ room_id: room, character_key: 'teste-fixture-1', name: 'TESTE Guardião' }).select('id').single()).data.id;
    await pl.c.from('character_snapshots').insert({ room_character_id: rc, data: snap(0) });

    // ─── token ligado ───
    let r = await gm.c.from('tokens').insert({ room_id: room, map_id: map, name: 'Herói', x: 150, y: 150, room_character_id: rc }).select('id, controlled_by, room_character_id').single();
    check(!r.error && r.data.room_character_id === rc, 'mestre cria token ligado ao personagem');
    check(r.data?.controlled_by === pl.id, 'sem controlador definido, quem joga o personagem passa a mover');
    const tok = r.data.id;
    const outro = (await gm.c.from('tokens').insert({ room_id: room, map_id: map, name: 'Lobo', x: 350, y: 150 }).select('id').single()).data.id;
    r = await gm.c.from('tokens').update({ room_character_id: rc }).eq('id', outro).select('controlled_by').single();
    check(!r.error && r.data.controlled_by === pl.id, 'mestre liga token existente ao personagem');
    r = await pl.c.from('tokens').update({ room_character_id: null }).eq('id', tok);
    check(!!r.error, 'jogador não desliga o token do personagem');
    room2 = (await ix.c.rpc('create_room', { room_name: 'Teste Etapa 6 (outra)' })).data;
    const rcX = (await ix.c.from('room_characters').insert({ room_id: room2, character_key: 'x', name: 'Outro' }).select('id').single()).data.id;
    r = await gm.c.from('tokens').update({ room_character_id: rcX }).eq('id', outro);
    check(!!r.error, 'personagem de outra sala é recusado');
    r = await pl.c.from('tokens').select('id, room_character_id').eq('id', tok).single();
    check(r.data?.room_character_id === rc, 'jogador vê a ligação do token');
    const { error: emv } = await pl.c.rpc('move_token', { t: tok, tx: 250, ty: 150 });
    check(!emv, 'jogador move o token ligado ao seu personagem');

    // ─── T-H2: snapshot ao vivo para o mestre, nada para outra sala ───
    const chegou = [], avisos = [];
    const chGm = await canal(gm, room, (ch) => {
      ch.on('postgres_changes', { event: '*', schema: 'public', table: 'character_snapshots', filter: `room_id=eq.${room}` }, (p) => chegou.push({ t: Date.now(), p }));
      ch.on('broadcast', { event: 'personagens-alterados' }, () => avisos.push(1));
    });
    const vazou = [];
    const chIx = await canal(ix, room2, (ch) => ch.on('postgres_changes', { event: '*', schema: 'public', table: 'character_snapshots' }, (p) => vazou.push(p)));
    await sleep(1500);
    const t0 = Date.now();
    await pl.c.from('character_snapshots').upsert({ room_character_id: rc, data: snap(3) }, { onConflict: 'room_character_id' });
    for (let i = 0; i < 40 && !chegou.length; i++) await sleep(100);
    const ms = chegou.length ? chegou[0].t - t0 : Infinity;
    check(chegou[0]?.p?.new?.data?.pv?.atual === 3 && ms < 2000, `T-H2: PV alterado chega ao mestre em ${ms} ms (< 2 s)`);
    await sleep(800);
    check(vazou.length === 0, 'T-H2: usuário de outra sala não recebe');

    // ─── aviso de recarga ao mudar a visibilidade ───
    avisos.length = 0;
    await pl.c.from('room_characters').update({ visibility: 'private' }).eq('id', rc);
    for (let i = 0; i < 30 && !avisos.length; i++) await sleep(100);
    check(avisos.length > 0, 'mudar a visibilidade avisa a sala para recarregar o HUD');
    await gm.c.removeChannel(chGm); await ix.c.removeChannel(chIx);

    // ─── saída da sala ───
    await gm.c.from('room_members').delete().eq('room_id', room).eq('user_id', pl.id);
    r = await gm.c.from('room_characters').select('id').eq('id', rc);
    check(!r.error && r.data.length === 0, 'jogador removido da sala leva o personagem vinculado junto');
    r = await gm.c.from('tokens').select('room_character_id, controlled_by').eq('id', tok).single();
    check(r.data && r.data.room_character_id === null && r.data.controlled_by === null, 'o token fica no mapa, sem a ligação e sem o controlador que saiu');
  } catch (e) {
    console.error(e);
    results.push(false);
  } finally {
    if (room) check(!(await gm.c.from('rooms').delete().eq('id', room)).error, 'limpeza: sala do mestre');
    if (room2) check(!(await ix.c.from('rooms').delete().eq('id', room2)).error, 'limpeza: sala do outro');
    const ok = results.filter(Boolean).length;
    console.log(`\nEtapa 6 / HUD: ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
