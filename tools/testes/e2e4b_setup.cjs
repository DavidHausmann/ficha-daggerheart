// Prepara uma sala para o teste visual da Etapa 4b (mestre + jogador nas abas do navegador).
// Uso: node tools/testes/e2e4b_setup.cjs          → cria e imprime o id da sala
//      node tools/testes/e2e4b_setup.cjs apagar ID → apaga a sala e os arquivos
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const { createClient } = require(require.resolve('@supabase/supabase-js', { paths: [path.join(ROOT, 'mesa-app')] }));
const jpeg = require(require.resolve('jpeg-js', { paths: [path.join(ROOT, 'local', 'testdeps')] }));
const env = Object.fromEntries(fs.readFileSync(process.env.MESA_ENV_FILE || path.join(ROOT, 'mesa-app', '.env.local'), 'utf8')
  .split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const contas = JSON.parse(fs.readFileSync(process.env.MESA_CONTAS || path.join(ROOT, 'local', 'contas-teste.json'), 'utf8'));
async function login(role) {
  const c = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: contas[role].email, password: contas[role].senha });
  if (error) throw error;
  return { c, id: data.user.id };
}
// tile xadrez colorido com número, para distinguir recorte e cor no navegador
function jpg(rgb, k) {
  const w = 512, h = 512, data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, xadrez = ((x >> 6) + (y >> 6)) % 2 ? 1 : 0.75;
    data[i] = rgb[0] * xadrez; data[i + 1] = rgb[1] * xadrez; data[i + 2] = rgb[2] * xadrez; data[i + 3] = 255;
  }
  return jpeg.encode({ data, width: w, height: h }, 90).data;
}
const COR = { '0_0': [200, 60, 60], '1_0': [60, 200, 60], '0_1': [60, 60, 200], '1_1': [200, 200, 60] };
(async () => {
  const gm = await login('mestre');
  if (process.argv[2] === 'apagar') {
    const room = process.argv[3];
    const { data: ms } = await gm.c.from('maps').select('id').eq('room_id', room);
    for (const m of ms ?? []) for (const pre of [`${room}/${m.id}/t/0`, `${room}/${m.id}/j/0`, `${room}/${m.id}/nevoa`]) {
      const { data: fs_ } = await gm.c.storage.from('mapas').list(pre, { limit: 1000 });
      if (fs_?.length) await gm.c.storage.from('mapas').remove(fs_.map((f) => `${pre}/${f.name}`));
    }
    const r = await gm.c.from('rooms').delete().eq('id', room);
    console.log(r.error ? 'erro: ' + r.error.message : 'apagada');
    return;
  }
  const pl = await login('jogador');
  const room = (await gm.c.rpc('create_room', { room_name: 'E2E Etapa 4b' })).data;
  await pl.c.rpc('join_room', { code: (await gm.c.rpc('room_invite', { r: room })).data });
  const grid = { type: 'square', size: 100, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, unit: 'm', cell: 1.5 };
  const map = (await gm.c.from('maps').insert({ room_id: room, name: 'Escuro', width: 1000, height: 1000, levels: 1, grid }).select('id').single()).data.id;
  for (const [k, rgb] of Object.entries(COR)) {
    const r = await gm.c.storage.from('mapas').upload(`${room}/${map}/t/0/${k}.jpg`, new Blob([jpg(rgb, k)], { type: 'image/jpeg' }), { contentType: 'image/jpeg', upsert: true });
    if (r.error) throw r.error;
  }
  await gm.c.from('maps').update({ ready: true }).eq('id', map);
  await gm.c.from('rooms').update({ active_map: map }).eq('id', room);
  await gm.c.from('walls').insert({ room_id: room, map_id: map, kind: 'segmento', points: [[500, 0], [500, 1000]] });
  await gm.c.from('walls').insert({ room_id: room, map_id: map, kind: 'segmento', points: [[700, 900], [900, 900]] });
  await gm.c.from('doors').insert({ room_id: room, map_id: map, points: [[500, 400], [500, 500]] });
  const T = (f) => gm.c.from('tokens').insert({ room_id: room, map_id: map, ...f });
  await T({ name: 'Herói', x: 250, y: 450, controlled_by: pl.id, vision: 2, color: '#d9b45a' });
  await T({ name: 'Lobo', x: 350, y: 550, color: '#c0504d' });
  await T({ name: 'Ogro', x: 750, y: 450, color: '#8064a2' });
  await T({ name: 'Rato', x: 250, y: 850, color: '#4bacc6' });
  console.log(JSON.stringify({ room, map }));
})().catch((e) => { console.error(e); process.exit(1); });
