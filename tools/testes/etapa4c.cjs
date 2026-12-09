// Testes da Etapa 4c (chat, sussurros, rolagens, presença) no projeto mesa-teste, com contas fictícias.
// Uso: node tools/testes/etapa4c.cjs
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

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room;
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Etapa 4c' })).data;
    const convite = (await gm.c.rpc('room_invite', { r: room })).data;
    await pl.c.rpc('join_room', { code: convite });

    // ─── chat ───
    let r = await gm.c.from('messages').insert({ room_id: room, body: 'Bem-vindos à mesa' }).select('id, user_id').single();
    check(!r.error && r.data.user_id === gm.id, 'mestre escreve no chat (autor gravado pelo servidor)');
    const msgMestre = r.data?.id;
    r = await pl.c.from('messages').select('body').eq('room_id', room);
    check(r.data?.some((m) => m.body === 'Bem-vindos à mesa'), 'jogador lê a mensagem');
    r = await ix.c.from('messages').select('id').eq('room_id', room);
    check(!r.error && r.data.length === 0, 'intruso não lê o chat');
    r = await ix.c.from('messages').insert({ room_id: room, body: 'oi' });
    check(!!r.error, 'intruso não escreve no chat');
    r = await pl.c.from('messages').insert({ room_id: room, body: 'finge ser o mestre', user_id: gm.id });
    check(!!r.error, 'jogador não escolhe o autor da mensagem');
    r = await pl.c.from('messages').insert({ room_id: room, body: '   ' });
    check(!!r.error, 'mensagem vazia é recusada');
    r = await pl.c.from('messages').insert({ room_id: room, body: 'x'.repeat(2001) });
    check(!!r.error, 'mensagem longa demais é recusada');
    r = await pl.c.from('messages').insert({ room_id: room, body: 'sussurro', to_user: ix.id });
    check(!!r.error, 'sussurro para quem não está na sala é recusado');

    // segundo jogador (o "intruso" entra) para testar sussurros
    await ix.c.rpc('join_room', { code: convite });
    r = await gm.c.from('messages').insert({ room_id: room, body: 'só para você', to_user: pl.id }).select('id').single();
    check(!r.error, 'mestre sussurra para o jogador');
    r = await pl.c.from('messages').select('body').eq('room_id', room);
    check(r.data?.some((m) => m.body === 'só para você'), 'destinatário lê o sussurro');
    r = await ix.c.from('messages').select('body').eq('room_id', room);
    check(r.data?.some((m) => m.body === 'Bem-vindos à mesa') && !r.data.some((m) => m.body === 'só para você'), 'outro jogador lê o público, mas não o sussurro');

    // tempo real: o outro jogador recebe a mensagem pública e não recebe o sussurro alheio
    const recebidas = [];
    const ch = ix.c.channel(`sala:${room}`, { config: { private: true, presence: { key: ix.id } } });
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `room_id=eq.${room}` }, (p) => recebidas.push(p.new.body));
    ch.on('presence', { event: 'sync' }, () => {});
    await new Promise((res) => ch.subscribe((s) => s === 'SUBSCRIBED' && res()));
    await sleep(1500);
    await gm.c.from('messages').insert({ room_id: room, body: 'público ao vivo' });
    await gm.c.from('messages').insert({ room_id: room, body: 'sussurro ao vivo', to_user: pl.id });
    await sleep(2500);
    check(recebidas.includes('público ao vivo'), 'mensagem pública chega ao vivo');
    check(!recebidas.includes('sussurro ao vivo'), 'sussurro alheio não chega ao vivo');

    // apagar
    r = await pl.c.from('messages').delete().eq('id', msgMestre).select('id');
    check(!r.error && r.data.length === 0, 'jogador não apaga mensagem do mestre');
    const minha = (await pl.c.from('messages').insert({ room_id: room, body: 'apagar' }).select('id').single()).data.id;
    r = await gm.c.from('messages').delete().eq('id', minha).select('id');
    check(r.data?.length === 1, 'mestre apaga mensagem de jogador');

    // limite de envio
    let recusada = null;
    for (let i = 0; i < 22 && !recusada; i++) {
      const x = await pl.c.from('messages').insert({ room_id: room, body: `rajada ${i}` });
      if (x.error) recusada = i;
    }
    check(recusada !== null && recusada <= 20, `rajada de mensagens é barrada (na ${recusada === null ? '—' : recusada + 1}ª)`);

    // ─── rolagens na mesa (servidor sorteia) ───
    r = await gm.c.rpc('roll_dice', { r: room, formula: '2d6 + 3', label: 'Teste' });
    const soma = (d) => d.reduce((a, x) => a + x.s * x.f, 0);
    check(!r.error && r.data.source === 'mesa' && r.data.dice.length === 2 && r.data.dice.every((x) => x.d === 6 && x.f >= 1 && x.f <= 6)
      && r.data.total === soma(r.data.dice) + 3 && r.data.modifier === 3, `"2d6+3" rolada no servidor (total ${r.data?.total})`);
    check(r.data?.seed > 0, 'rolagem tem semente para a animação');
    r = await pl.c.rpc('roll_dice', { r: room, formula: '1d2+2d3-1' });
    check(!r.error && r.data.dice.length === 3 && r.data.dice[0].d === 2 && r.data.dice[1].d === 3 && r.data.total === soma(r.data.dice) - 1,
      'fórmula livre com D2 e D3');
    r = await pl.c.rpc('roll_dice', { r: room, formula: 'd20-d4' });
    check(!r.error && r.data.dice[1].s === -1 && r.data.total === r.data.dice[0].f - r.data.dice[1].f, 'dado subtraído (d20-d4)');
    for (const ruim of ['2d7', 'abc', '61d6', '5', '', '2d6+', 'd0']) {
      r = await pl.c.rpc('roll_dice', { r: room, formula: ruim });
      check(!!r.error, `fórmula "${ruim}" é recusada`);
    }
    r = await gm.c.rpc('roll_dice', { r: room, formula: '60d6' });
    const faces = new Set(r.data?.dice.map((x) => x.f));
    check(!r.error && r.data.dice.every((x) => x.f >= 1 && x.f <= 6) && faces.size >= 5, `60d6: faces no intervalo e variadas (${faces.size} valores)`);
    r = await ix.c.rpc('roll_dice', { r: '00000000-0000-0000-0000-000000000000', formula: '1d6' });
    check(!!r.error, 'não rola em sala que não existe');

    // privadas
    r = await pl.c.rpc('roll_dice', { r: room, formula: '1d20', label: 'segredo do jogador', priv: true });
    const privJog = r.data?.id;
    r = await gm.c.rpc('roll_dice', { r: room, formula: '1d20', label: 'segredo do mestre', priv: true });
    const privMestre = r.data?.id;
    const ver = async (who) => ((await who.c.from('rolls').select('id').eq('room_id', room)).data ?? []).map((x) => x.id);
    let v = await ver(gm);
    check(v.includes(privJog) && v.includes(privMestre), 'mestre vê as rolagens privadas');
    v = await ver(pl);
    check(v.includes(privJog) && !v.includes(privMestre), 'jogador vê a própria privada, não a do mestre');
    v = await ver(ix);
    check(!v.includes(privJog) && !v.includes(privMestre) && v.length > 0, 'outro jogador não vê privadas alheias');

    // rolagens vindas da ficha (Etapa 5): a ficha calcula, o banco confere a coerência
    const ficha = { room_id: room, character_name: 'Aria', label: 'Ataque', formula: '2d12+2', dice: [{ d: 12, f: 9, s: 1, k: 'hope' }, { d: 12, f: 4, s: 1, k: 'fear' }], modifier: 2, total: 15, meta: { com: 'Esperança' } };
    r = await pl.c.from('rolls').insert(ficha).select('source, user_id, seed').single();
    check(!r.error && r.data.source === 'ficha' && r.data.user_id === pl.id && r.data.seed > 0, 'rolagem da ficha é registrada (origem "ficha")');
    r = await pl.c.from('rolls').insert({ ...ficha, total: 99 });
    check(!!r.error, 'total que não confere é recusado');
    r = await pl.c.from('rolls').insert({ ...ficha, dice: [{ d: 12, f: 13, s: 1 }], total: 15 });
    check(!!r.error, 'face fora do dado é recusada');
    r = await pl.c.from('rolls').insert({ ...ficha, dice: [{ d: 7, f: 3 }], modifier: 0, total: 3 });
    check(!!r.error, 'dado inexistente é recusado');
    r = await pl.c.from('rolls').insert({ ...ficha, source: 'mesa' });
    check(!!r.error, 'jogador não marca rolagem como sorteada pela mesa');
    r = await pl.c.from('rolls').insert({ ...ficha, seed: 42 });
    check(!!r.error, 'jogador não escolhe a semente');
    r = await ix.c.from('rolls').insert({ ...ficha, room_id: '00000000-0000-0000-0000-000000000000' });
    check(!!r.error, 'não registra rolagem em outra sala');

    // apagar
    r = await pl.c.from('rolls').delete().eq('room_id', room).select('id');
    check(!r.error && r.data.length === 0, 'jogador não apaga o log de rolagens');
    r = await gm.c.from('rolls').delete().eq('id', privJog).select('id');
    check(r.data?.length === 1, 'mestre apaga uma rolagem');

    // ─── presença ───
    const chg = gm.c.channel(`sala:${room}`, { config: { private: true, presence: { key: gm.id } } });
    chg.on('presence', { event: 'sync' }, () => {});
    await new Promise((res) => chg.subscribe((s) => s === 'SUBSCRIBED' && res()));
    await ch.track({ user_id: ix.id });
    const tPres = Date.now();
    for (let i = 0; i < 16 && !Object.keys(chg.presenceState()).includes(ix.id); i++) await sleep(500);
    check(Object.keys(chg.presenceState()).includes(ix.id), `mestre vê o jogador online (presença, ${Date.now() - tPres} ms)`);
    await ch.untrack();
    for (let i = 0; i < 12 && Object.keys(chg.presenceState()).includes(ix.id); i++) await sleep(500);
    check(!Object.keys(chg.presenceState()).includes(ix.id), 'ao sair, some da presença');
    const fora = ix.c.channel(`sala:${'00000000-0000-0000-0000-000000000000'}`, { config: { private: true } });
    const st = await new Promise((res) => { fora.subscribe((s) => { if (s !== 'SUBSCRIBED' || s) res(s); }); setTimeout(() => res('timeout'), 5000); });
    check(st !== 'SUBSCRIBED', `canal de sala alheia é recusado (${st})`);
    await gm.c.removeAllChannels(); await ix.c.removeAllChannels();
  } catch (e) {
    console.error(e);
    results.push(false);
  } finally {
    if (room) {
      const d = await gm.c.from('rooms').delete().eq('id', room);
      check(!d.error, 'limpeza: mestre apaga a sala de teste');
    }
    const ok = results.filter(Boolean).length;
    console.log(`\nEtapa 4c / chat e rolagens: ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
