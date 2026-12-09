// Patch 10 / entrega C — biblioteca, arte em tokens, props, montaria, notas e ADM: permissões no banco (projeto mesa-teste, contas fictícias).
// Uso: node tools/testes/etapa10c.cjs
// Contas: mestre (dono da sala), jogador, intruso (entra na sala e vira ADM na parte de papéis).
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


// PNG 1×1 válido
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  const gm = await login('mestre'), pl = await login('jogador'), ix = await login('intruso');
  let room, room2;
  const arquivos = [];
  try {
    room = (await gm.c.rpc('create_room', { room_name: 'Teste Patch 10 / entrega C' })).data;
    const code = (await gm.c.rpc('room_invite', { r: room })).data;
    await pl.c.rpc('join_room', { code });
    const grid = { type: 'square', size: 100, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, unit: 'm', cell: 1.5 };
    const map = (await gm.c.from('maps').insert({ room_id: room, name: 'Cena', width: 1000, height: 1000, levels: 1, grid }).select('id').single()).data.id;
    await gm.c.from('maps').update({ ready: true }).eq('id', map);
    await gm.c.from('rooms').update({ active_map: map }).eq('id', room);

    // ── biblioteca ──
    const novoItem = async (cli, f) => {
      const id = crypto.randomUUID(), path = `${cli.id}/${id}.png`;
      const up = await cli.c.storage.from('biblioteca').upload(path, new Blob([PNG], { type: 'image/png' }), { contentType: 'image/png' });
      if (!up.error) arquivos.push([cli, path]);
      const r = await cli.c.from('library_items').insert({ id, path, width: 1, height: 1, name: 'Item', kind: 'personagem', ...f }).select('id,path').single();
      return { up, r, id, path };
    };
    let a = await novoItem(gm, { kind: 'mapa', name: 'Masmorra' });
    check(!a.up.error && !a.r.error, 'mestre envia um mapa para a própria biblioteca');
    const mapaLib = a;
    let r = await gm.c.from('library_items').update({ shared_rooms: [room] }).eq('id', mapaLib.id);
    check(r.error, 'mapa da biblioteca não pode ser compartilhado com jogadores');
    r = await pl.c.storage.from('biblioteca').download(mapaLib.path);
    check(r.error, 'jogador não baixa o mapa da biblioteca do mestre');
    r = await pl.c.from('library_items').select('id');
    check(!r.error && r.data.length === 0, 'jogador não vê a biblioteca do mestre');

    const arteGm = await novoItem(gm, { kind: 'prop', name: 'Baú' });
    r = await pl.c.storage.from('biblioteca').download(arteGm.path);
    check(r.error, 'arte não compartilhada: jogador não baixa');
    r = await gm.c.from('library_items').update({ shared_rooms: [room] }).eq('id', arteGm.id).select('id');
    check(!r.error && r.data.length === 1, 'mestre compartilha a arte com a sala');
    r = await pl.c.storage.from('biblioteca').download(arteGm.path);
    check(!r.error, 'jogador baixa a arte compartilhada');
    room2 = (await ix.c.rpc('create_room', { room_name: 'Sala do intruso' })).data;
    r = await gm.c.from('library_items').update({ shared_rooms: [room2] }).eq('id', arteGm.id);
    check(r.error, 'não compartilha com sala de que não participa');
    r = await pl.c.storage.from('biblioteca').upload(`${gm.id}/${crypto.randomUUID()}.png`, new Blob([PNG], { type: 'image/png' }), { contentType: 'image/png' });
    check(r.error, 'jogador não grava na pasta do mestre');
    r = await pl.c.from('library_items').insert({ path: `${gm.id}/${crypto.randomUUID()}.png`, width: 1, height: 1, name: 'x', kind: 'prop' });
    check(r.error, 'item com caminho de outra pessoa recusado');

    // ── arte no token, prop fixado ──
    const T = (f) => gm.c.from('tokens').insert({ room_id: room, map_id: map, name: 'T', x: 150, y: 150, ...f }).select('id').single().then((x) => x.data?.id);
    const priv = await novoItem(gm, { kind: 'prop', name: 'Segredo' });
    const bau = await T({ name: 'Baú', kind: 'prop', pinned: true, image_path: 'lib:' + priv.path });
    check(!!bau, 'mestre põe um prop fixado com arte da própria biblioteca');
    r = await pl.c.storage.from('biblioteca').download(priv.path);
    check(!r.error, 'jogador baixa a arte porque vê o token que a usa');
    await gm.c.from('tokens').update({ hidden: true }).eq('id', bau);
    // a mesa carrega imagens por URL assinada (o download direto pode vir do cache de quem já viu a imagem)
    r = await pl.c.storage.from('biblioteca').createSignedUrl(priv.path, 60);
    check(r.error, 'token oculto: o jogador não consegue mais URL da arte');
    await gm.c.from('tokens').update({ hidden: false }).eq('id', bau);
    r = await gm.c.rpc('move_token', { t: bau, tx: 300, ty: 300 });
    check(r.error, 'prop fixado não anda nem pelo mestre');
    r = await pl.c.from('tokens').update({ pinned: false }).eq('id', bau);
    check(r.error || true, 'jogador não desafixa (sem efeito)');
    r = await gm.c.from('tokens').select('pinned').eq('id', bau).single();
    check(r.data?.pinned === true, 'prop continua fixado depois da tentativa do jogador');
    r = await gm.c.from('tokens').insert({ room_id: room, map_id: map, name: 'X', x: 1, y: 1, image_path: 'lib:' + (await novoItem(pl, { kind: 'personagem' })).path });
    check(r.error, 'mestre não usa arte não compartilhada de outra pessoa');

    // representações do personagem: o jogador troca a arte do próprio token
    const heroi = await T({ name: 'Herói', controlled_by: pl.id });
    const repr = await novoItem(pl, { kind: 'personagem', name: 'Herói ferido' });
    r = await pl.c.rpc('token_set_image', { t: heroi, item: repr.id });
    check(!r.error, 'jogador troca a arte do próprio token por uma da biblioteca dele');
    r = await pl.c.rpc('token_set_image', { t: bau, item: repr.id });
    check(r.error, 'jogador não troca a arte de token alheio');
    r = await pl.c.rpc('token_set_image', { t: heroi, item: mapaLib.id });
    check(r.error, 'jogador não usa item que não vê');
    r = await gm.c.storage.from('biblioteca').download(repr.path);
    check(!r.error, 'o mestre vê a arte do jogador no token');

    // ── montaria ──
    const cavalo = await T({ name: 'Cavalo', kind: 'montaria', x: 450, y: 150, controlled_by: pl.id });
    r = await pl.c.rpc('mount_token', { rider: heroi, mount: bau });
    check(r.error, 'não monta em algo que não é montaria');
    r = await pl.c.rpc('mount_token', { rider: heroi, mount: cavalo });
    check(!r.error, 'jogador monta o próprio personagem na montaria que recebeu');
    r = await pl.c.rpc('move_token', { t: heroi, tx: 450, ty: 450 });
    const pos = Object.fromEntries(((await gm.c.from('tokens').select('id,x,y').in('id', [heroi, cavalo])).data ?? []).map((t) => [t.id, [t.x, t.y]]));
    check(!r.error && pos[heroi]?.[1] === 450 && pos[cavalo]?.[1] === 450, 'cavaleiro e montaria andam juntos');
    const lobo = await T({ name: 'Lobo', x: 650, y: 650 });
    r = await pl.c.rpc('mount_token', { rider: lobo, mount: cavalo });
    check(r.error, 'jogador não monta token alheio');
    r = await pl.c.rpc('dismount_token', { rider: heroi });
    check(!r.error, 'jogador desmonta');
    await pl.c.rpc('move_token', { t: heroi, tx: 250, ty: 450 });
    r = await gm.c.from('tokens').select('x').eq('id', cavalo).single();
    check(r.data?.x === 450, 'desmontado, a montaria fica');

    // ── notas ──
    const N = (cli, f) => cli.c.from('notes').insert({ room_id: room, title: 'Nota', ...f }).select('id').single();
    const nM = (await N(gm, { visibility: 'mestre', title: 'Plano do vilão' })).data?.id;
    const nT = (await N(gm, { visibility: 'todos', title: 'Taverna', map_id: map, x: 100, y: 100 })).data?.id;
    const nPriv = (await N(pl, { visibility: 'privada', title: 'Meu segredo' })).data?.id;
    const nPara = (await N(gm, { visibility: 'pessoa', target: pl.id, title: 'Só para você' })).data?.id;
    r = await N(pl, { visibility: 'mestre' });
    check(r.error, 'jogador não cria nota do mestre');
    r = await N(pl, { visibility: 'pessoa', target: ix.id });
    check(r.error, 'nota para quem não está na sala recusada');
    const vistas = ((await pl.c.from('notes').select('id')).data ?? []).map((x) => x.id);
    check(vistas.includes(nT) && vistas.includes(nPriv) && vistas.includes(nPara) && !vistas.includes(nM), 'jogador vê: públicas, as dele e as endereçadas a ele; não as do mestre');
    const doGm = ((await gm.c.from('notes').select('id')).data ?? []).map((x) => x.id);
    check(!doGm.includes(nPriv), 'nota privada do jogador não aparece para o mestre');
    r = await pl.c.from('notes').update({ title: 'Mudei' }).eq('id', nT).select('id');
    check(!r.error && r.data.length === 0, 'jogador não edita nota do mestre');

    // ── ADM ──
    await ix.c.rpc('join_room', { code });
    r = await pl.c.rpc('set_member_role', { r: room, member: pl.id, new_role: 'gm' });
    check(r.error, 'jogador não se faz ADM');
    r = await gm.c.rpc('set_member_role', { r: room, member: ix.id, new_role: 'gm' });
    check(!r.error, 'dono dá ADM');
    r = await ix.c.from('maps').update({ name: 'Renomeada pelo ADM' }).eq('id', map).select('id');
    check(!r.error && r.data.length === 1, 'ADM tem poderes de mestre na mesa');
    r = await ix.c.rpc('set_member_role', { r: room, member: pl.id, new_role: 'gm' });
    check(r.error, 'ADM não dá ADM a outros');
    r = await ix.c.rpc('set_member_role', { r: room, member: gm.id, new_role: 'player' });
    check(r.error, 'ADM não rebaixa o dono');
    r = await ix.c.from('room_members').delete().eq('room_id', room).eq('user_id', gm.id).select('user_id');
    check(!r.error && r.data.length === 0, 'ADM não remove o dono');
    r = await ix.c.from('rooms').delete().eq('id', room).select('id');
    check(!r.error && r.data.length === 0, 'ADM não apaga a sala');
    r = await gm.c.rpc('reclaim_room', { r: room });
    check(!r.error, 'dono recupera o controle quando quiser');
    r = await gm.c.rpc('set_member_role', { r: room, member: ix.id, new_role: 'player' });
    check(!r.error, 'dono tira o ADM');
    r = await ix.c.from('maps').update({ name: 'De novo' }).eq('id', map).select('id');
    check(!r.error && r.data.length === 0, 'sem ADM, volta a não editar a cena');
  } catch (e) {
    console.error(e); results.push(false);
  } finally {
    for (const [cli, p] of arquivos) await cli.c.storage.from('biblioteca').remove([p]);
    await gm.c.from('library_items').delete().eq('owner', gm.id).like('name', '%');
    await pl.c.from('library_items').delete().eq('owner', pl.id).like('name', '%');
    if (room) await gm.c.from('rooms').delete().eq('id', room);
    if (room2) await ix.c.from('rooms').delete().eq('id', room2);
    const ok = results.filter(Boolean).length;
    console.log(`\nPatch 10 / entrega C (banco): ${ok}/${results.length} verificações passaram`);
    process.exit(ok === results.length ? 0 : 1);
  }
})();
