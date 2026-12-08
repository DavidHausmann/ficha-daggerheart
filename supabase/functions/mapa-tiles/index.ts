// Entrega dos tiles do mapa (Etapas 2, 4a e 4b).
// O pedido chega com o login do usuário; o mapa e a lista de tiles liberados são lidos com esse login, então as regras
// do banco decidem: mestre recebe tudo; jogador só o mapa ativo e, com névoa, só os tiles que tocam a área revelada —
// os de borda vêm da versão já recortada (j/…), nunca do original. Só então a função assina URLs de curta duração.
import { createClient } from 'npm:@supabase/supabase-js@2';

const BUCKET = 'mapas';
const TTL = 600; // segundos
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'método não suportado' }, 405);
  const auth = req.headers.get('Authorization');
  if (!auth) return json({ error: 'login necessário' }, 401);
  try {
    const { mapId, level } = await req.json();
    if (typeof mapId !== 'string' || !UUID.test(mapId) || !Number.isInteger(level) || level < 0 || level > 7) {
      return json({ error: 'pedido inválido' }, 400);
    }
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: map, error } = await asUser.from('maps')
      .select('id, room_id, width, height, tile_size, levels, ready').eq('id', mapId).maybeSingle();
    if (error || !map) return json({ error: 'mapa não encontrado' }, 404);
    if (!map.ready) return json({ error: 'mapa ainda em processamento' }, 409);
    if (level >= map.levels) return json({ error: 'nível inválido' }, 400);

    const f = 2 ** level;
    const w = Math.ceil(map.width / f), h = Math.ceil(map.height / f);
    const cols = Math.ceil(w / map.tile_size), rows = Math.ceil(h / map.tile_size);
    const lib = await asUser.rpc('player_tiles', { m: mapId, lvl: level });
    if (lib.error || !lib.data) return json({ error: 'mapa não encontrado' }, 404);
    const todos = lib.data.todos === true;
    const marcas: Record<string, string> = todos ? {} : lib.data.tiles ?? {};

    const base = `${map.room_id}/${map.id}`;
    const paths: string[] = [], pos: [number, number][] = [];
    const cortes: { tx: number; ty: number; corte: true }[] = [];
    for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
      let v = todos ? 'f' : marcas[`${level}/${tx}_${ty}`];
      if (!v) continue;                                       // oculto (névoa ou escuridão): nem a URL existe
      // borda da região explorada no escuro: o tile é recortado no servidor, sob pedido (mapa-tile-cut)
      if (v.startsWith('m:')) { cortes.push({ tx, ty, corte: true }); continue; }
      if (v !== 'f' && !/^[0-9a-f]{16}$/.test(v)) continue;
      paths.push(v === 'f' ? `${base}/t/${level}/${tx}_${ty}.jpg` : `${base}/j/${level}/${tx}_${ty}-${v}.jpg`);
      pos.push([tx, ty]);
    }
    if (!paths.length) return json({ level, cols, rows, tile: map.tile_size, ttl: TTL, tiles: cortes });

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const signed = await admin.storage.from(BUCKET).createSignedUrls(paths, TTL);
    if (signed.error) return json({ error: 'falha ao assinar' }, 500);
    const tiles: unknown[] = signed.data.flatMap((s, i) => (s.signedUrl ? [{ tx: pos[i][0], ty: pos[i][1], url: s.signedUrl }] : []));
    tiles.push(...cortes);
    return json({ level, cols, rows, tile: map.tile_size, ttl: TTL, tiles });
  } catch {
    return json({ error: 'falha ao processar' }, 500);
  }
});
