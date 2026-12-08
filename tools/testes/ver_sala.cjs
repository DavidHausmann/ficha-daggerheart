// Mostra, como mestre, o que a sala recebeu (vínculos, snapshots, rolagens, eventos). Uso: node tools/testes/ver_sala.cjs <sala>
const path = require('path'), fs = require('fs');
const ROOT = path.join(__dirname, '..', '..');
const { createClient } = require(require.resolve('@supabase/supabase-js', { paths: [path.join(ROOT, 'mesa-app')] }));
const env = Object.fromEntries(fs.readFileSync(process.env.MESA_ENV_FILE || path.join(ROOT, 'mesa-app', '.env.local'), 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
const contas = JSON.parse(fs.readFileSync(process.env.MESA_CONTAS || path.join(ROOT, 'local', 'contas-teste.json'), 'utf8'));
(async () => {
  const c = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_KEY, { auth: { persistSession: false } });
  await c.auth.signInWithPassword({ email: contas.mestre.email, password: contas.mestre.senha });
  const room = process.argv[2];
  const rc = (await c.from('room_characters').select('id, name, character_key, visibility').eq('room_id', room)).data;
  console.log('VÍNCULOS', JSON.stringify(rc));
  for (const s of (await c.from('character_snapshots').select('room_character_id, data, updated_at').eq('room_id', room)).data ?? []) {
    const { retrato, ...d } = s.data; console.log('SNAPSHOT', JSON.stringify(d), retrato ? `retrato ${retrato.length} chars` : 'sem retrato');
  }
  for (const r of (await c.from('rolls').select('source, character_name, label, formula, dice, modifier, total, meta, private, rolled_at').eq('room_id', room).order('created_at')).data ?? []) console.log('ROLAGEM', JSON.stringify(r));
  for (const e of (await c.from('sheet_events').select('character_name, field, before, after, cause, happened_at').eq('room_id', room).order('happened_at')).data ?? []) console.log('EVENTO', `${e.character_name} ${e.field} ${JSON.stringify(e.before)} → ${JSON.stringify(e.after)} · ${e.cause}`);
})();
