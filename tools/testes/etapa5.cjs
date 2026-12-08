// Testes da Etapa 5 (Conector da ficha) no projeto mesa-teste, com contas fictícias.
// Regras do banco: vínculo, snapshot mínimo, eventos com causa, rolagens vindas da ficha, visibilidade.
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

const snap = (extra = {}) => ({
  nome: 'TESTE Fixture', nivel: 1, classe: 'Guardião', subclasse: 'Firme', forma: null, evasao: 9, limiarMaior: 7, limiarGrave: 14,
  pv: { max: 6, atual: 0 }, estresse: { max: 6, atual: 0 }, esperanca: { max: 6, atual: 2 }, armadura: { max: 3, atual: 0 }, condicoes: [], ...extra,
});

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room, outra;
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Etapa 5' })).data;
    const convite = (await gm.c.rpc('room_invite', { r: room })).data;
    await pl.c.rpc('join_room', { code: convite });

    // ─── vínculo ───
    let r = await ix.c.from('room_characters').insert({ room_id: room, character_key: 'x', name: 'Intruso' });
    check(!!r.error, 'quem não está na sala não vincula personagem');
    r = await pl.c.from('room_characters').insert({ room_id: room, character_key: 'teste-fixture-1', name: 'TESTE Guardião' }).select('id, user_id').single();
    check(!r.error && r.data.user_id === pl.id, 'jogador vincula personagem (dono gravado pelo servidor)');
    const rc = r.data.id;
    r = await pl.c.from('room_characters').insert({ room_id: room, character_key: 'teste-fixture-2', name: 'TESTE Bardo' });
    check(!!r.error, 'um personagem por jogador por sala (segundo vínculo é recusado)');
    r = await pl.c.from('room_characters').update({ character_key: 'teste-fixture-2', name: 'TESTE Bardo' }).eq('id', rc).select('name').single();
    check(r.data?.name === 'TESTE Bardo', 'trocar de personagem atualiza o mesmo vínculo');
    r = await pl.c.from('room_characters').update({ user_id: gm.id }).eq('id', rc);
    check(!!r.error, 'jogador não muda o dono do vínculo');
    r = await gm.c.from('room_characters').update({ name: 'Hackeado' }).eq('id', rc).select('id');
    check(!r.error && r.data.length === 0, 'mestre não altera o vínculo do jogador');

    // ─── snapshot ───
    r = await pl.c.from('character_snapshots').insert({ room_character_id: rc, data: snap() });
    check(!r.error, 'dono grava o snapshot mínimo');
    r = await pl.c.from('character_snapshots').upsert({ room_character_id: rc, data: snap({ pv: { max: 6, atual: 2 } }) }, { onConflict: 'room_character_id' });
    check(!r.error, 'dono atualiza o snapshot (upsert)');
    r = await pl.c.from('character_snapshots').upsert({ room_character_id: rc, data: snap({ inventario: ['espada'] }) }, { onConflict: 'room_character_id' });
    check(!!r.error, 'snapshot com campo fora da lista (inventário) é recusado');
    r = await pl.c.from('character_snapshots').upsert({ room_character_id: rc, data: snap({ retrato: 'https://exemplo.com/a.png' }) }, { onConflict: 'room_character_id' });
    check(!!r.error, 'retrato que não é imagem embutida é recusado');
    r = await pl.c.from('character_snapshots').upsert({ room_character_id: rc, data: snap({ retrato: 'data:image/webp;base64,' + 'A'.repeat(90000) }) }, { onConflict: 'room_character_id' });
    check(!!r.error, 'retrato grande demais é recusado');
    r = await pl.c.from('character_snapshots').upsert({ room_character_id: rc, data: snap({ retrato: 'data:image/webp;base64,AAAA' }) }, { onConflict: 'room_character_id' });
    check(!r.error, 'retrato pequeno é aceito');
    r = await gm.c.from('character_snapshots').upsert({ room_character_id: rc, data: snap() }, { onConflict: 'room_character_id' });
    check(!!r.error, 'mestre não grava o snapshot do jogador');
    r = await gm.c.from('character_snapshots').select('data').eq('room_character_id', rc).single();
    check(r.data?.data?.retrato === 'data:image/webp;base64,AAAA', 'mestre lê o snapshot (o último gravado)');

    // ─── eventos ───
    r = await pl.c.from('sheet_events').insert({ room_character_id: rc, field: 'pv', before: 0, after: 2, cause: 'recebeu 9 de dano (limiar maior)' }).select('character_name').single();
    check(!r.error && r.data.character_name === 'TESTE Bardo', 'dono registra evento (nome vem do vínculo)');
    r = await pl.c.from('sheet_events').insert({ room_character_id: rc, field: 'inventario', before: 0, after: 1 });
    check(!!r.error, 'evento de campo fora da lista é recusado');
    r = await pl.c.from('sheet_events').insert({ room_character_id: rc, field: 'estresse', before: 0, after: 1, cause: 'x'.repeat(201) });
    check(!!r.error, 'causa longa demais é recusada');
    const futuro = new Date(Date.now() + 86400000 * 3).toISOString();
    r = await pl.c.from('sheet_events').insert({ room_character_id: rc, field: 'estresse', before: 0, after: 1, cause: 'teste', happened_at: futuro }).select('happened_at').single();
    check(!r.error && new Date(r.data.happened_at) <= new Date(Date.now() + 5000), 'horário no futuro é limitado ao agora');
    r = await gm.c.from('sheet_events').insert({ room_character_id: rc, field: 'pv', before: 2, after: 0 });
    check(!!r.error, 'mestre não registra evento no personagem do jogador');
    r = await pl.c.from('sheet_events').delete().eq('room_character_id', rc).select('id');
    check(!r.error && r.data.length === 0, 'jogador não apaga o log');

    // ─── rolagens vindas da ficha ───
    const dados = [{ d: 12, f: 10, k: 'hope' }, { d: 12, f: 3, k: 'fear' }, { d: 6, f: 2, s: 1 }];
    r = await pl.c.from('rolls').insert({ room_id: room, room_character_id: rc, label: 'Ataque', formula: '2d12+1d6', dice: dados, modifier: 1, total: 16, meta: { com: 'com Esperança' } })
      .select('source, character_name, seed').single();
    check(!r.error && r.data.source === 'ficha' && r.data.character_name === 'TESTE Bardo', 'rolagem da ficha entra como "ficha" com o nome do vínculo');
    r = await pl.c.from('rolls').insert({ room_id: room, room_character_id: rc, formula: '2d12', dice: dados.slice(0, 2), modifier: 0, total: 99 });
    check(!!r.error, 'total que não bate com os dados é recusado');
    r = await pl.c.from('rolls').insert({ room_id: room, formula: '2d20kh1', dice: [{ d: 20, f: 15 }, { d: 20, f: 4, x: true }], modifier: 2, total: 17 });
    check(!r.error, 'dado descartado (vantagem) não entra na soma');
    r = await pl.c.from('rolls').insert({ room_id: room, formula: '1d20', dice: [{ d: 20, f: 15, x: true }], modifier: 0, total: 0 });
    check(!!r.error, 'rolagem só com dados descartados é recusada');
    r = await pl.c.from('rolls').insert({ room_id: room, formula: '1d7', dice: [{ d: 7, f: 3 }], modifier: 0, total: 3 });
    check(!!r.error, 'dado inexistente (d7) é recusado');
    const antiga = new Date(Date.now() - 86400000 * 5).toISOString();
    r = await pl.c.from('rolls').insert({ room_id: room, formula: '1d6', dice: [{ d: 6, f: 4 }], modifier: 0, total: 4, rolled_at: antiga }).select('rolled_at').single();
    check(!r.error && new Date(r.data.rolled_at) >= new Date(Date.now() - 86400000 - 60000), 'horário original muito antigo é limitado a 1 dia');
    const offline = new Date(Date.now() - 600000).toISOString();
    r = await pl.c.from('rolls').insert({ room_id: room, formula: '1d6', dice: [{ d: 6, f: 4 }], modifier: 0, total: 4, rolled_at: offline }).select('rolled_at').single();
    check(!r.error && Math.abs(new Date(r.data.rolled_at) - new Date(offline)) < 2000, 'rolagem enviada depois (fila) guarda o horário original');
    outra = (await gm.c.rpc('create_room', { room_name: 'Teste Etapa 5 (outra)' })).data;
    await pl.c.rpc('join_room', { code: (await gm.c.rpc('room_invite', { r: outra })).data });
    r = await pl.c.from('rolls').insert({ room_id: outra, room_character_id: rc, formula: '1d6', dice: [{ d: 6, f: 4 }], modifier: 0, total: 4 });
    check(!!r.error, 'rolagem com vínculo de outra sala é recusada');

    // ─── visibilidade ───
    await ix.c.rpc('join_room', { code: convite });
    r = await ix.c.from('character_snapshots').select('data').eq('room_character_id', rc);
    check(r.data?.length === 1, 'personagem público: outro jogador vê o snapshot');
    r = await pl.c.from('room_characters').update({ visibility: 'private' }).eq('id', rc).select('visibility').single();
    check(r.data?.visibility === 'private', 'dono torna o personagem privado');
    r = await ix.c.from('room_characters').select('id').eq('id', rc);
    check(!r.error && r.data.length === 0, 'privado: outro jogador não vê o vínculo');
    r = await ix.c.from('character_snapshots').select('data').eq('room_character_id', rc);
    check(!r.error && r.data.length === 0, 'privado: outro jogador não vê o snapshot');
    r = await ix.c.from('sheet_events').select('id').eq('room_character_id', rc);
    check(!r.error && r.data.length === 0, 'privado: outro jogador não vê o log');
    r = await gm.c.from('sheet_events').select('id').eq('room_character_id', rc);
    check(r.data?.length >= 2, 'privado: mestre continua vendo o log');
    r = await pl.c.from('rolls').insert({ room_id: room, room_character_id: rc, formula: '1d6', dice: [{ d: 6, f: 5 }], modifier: 0, total: 5, private: false }).select('id, private').single();
    check(r.data?.private === true, 'privado: rolagem do personagem vira privada no servidor');
    const rolPriv = r.data?.id;
    r = await ix.c.from('rolls').select('id').eq('id', rolPriv);
    check(!r.error && r.data.length === 0, 'privado: outro jogador não vê a rolagem');
    r = await gm.c.from('rolls').select('id').eq('id', rolPriv);
    check(r.data?.length === 1, 'privado: mestre vê a rolagem');

    // tempo real: o outro jogador não recebe o snapshot privado
    const recebidos = [];
    const ch = ix.c.channel(`sala:${room}`, { config: { private: true } });
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'character_snapshots', filter: `room_id=eq.${room}` }, (p) => recebidos.push(p));
    await new Promise((res) => ch.subscribe((s) => s === 'SUBSCRIBED' && res()));
    await sleep(1500);
    await pl.c.from('character_snapshots').upsert({ room_character_id: rc, data: snap({ pv: { max: 6, atual: 4 } }) }, { onConflict: 'room_character_id' });
    await sleep(2500);
    check(recebidos.length === 0, 'privado: snapshot não chega ao vivo para outro jogador');
    await ix.c.removeAllChannels();

    // desvincular
    r = await ix.c.from('room_characters').delete().eq('id', rc).select('id');
    check(!r.error && r.data.length === 0, 'outro jogador não desvincula o personagem');
    r = await gm.c.from('room_characters').delete().eq('id', rc).select('id');
    check(r.data?.length === 1, 'mestre desvincula o personagem');
    r = await gm.c.from('character_snapshots').select('room_character_id').eq('room_character_id', rc);
    check(!r.error && r.data.length === 0, 'ao desvincular, o snapshot sai junto');
    r = await gm.c.from('rolls').select('id, room_character_id').eq('id', rolPriv).single();
    check(r.data && r.data.room_character_id === null, 'ao desvincular, as rolagens ficam no histórico sem o vínculo');
  } catch (e) {
    console.error(e);
    results.push(false);
  } finally {
    for (const id of [room, outra].filter(Boolean)) {
      const d = await gm.c.from('rooms').delete().eq('id', id);
      check(!d.error, 'limpeza: mestre apaga a sala de teste');
    }
    const ok = results.filter(Boolean).length;
    console.log(`\nEtapa 5 / conector: ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
