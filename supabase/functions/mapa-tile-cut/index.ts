// Etapa 4b — recorte de um tile na borda da região explorada (escuridão).
// O banco (com o login do jogador) diz se o tile pode ser recortado, de qual arquivo e qual parte fica visível.
// A função baixa esse arquivo com a chave de serviço, pinta de "escuro" tudo fora da parte visível e devolve os bytes.
// O jogador nunca recebe a URL do arquivo, só a imagem já recortada.
import { createClient } from 'npm:@supabase/supabase-js@2';
import jpeg from 'npm:jpeg-js@0.4.4';

const BUCKET = 'mapas';
const ESCURO = [11, 10, 15];
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Ring = [number, number][];

/** anéis de um GeoJSON (Polygon/MultiPolygon/GeometryCollection) */
function aneis(g: any, out: Ring[] = []): Ring[] {
  if (!g) return out;
  if (g.type === 'Polygon') out.push(...g.coordinates);
  else if (g.type === 'MultiPolygon') for (const p of g.coordinates) out.push(...p);
  else if (g.type === 'GeometryCollection') for (const x of g.geometries) aneis(x, out);
  return out;
}

/** máscara por varredura (par-ímpar): 1 = visível */
function rasterizar(rs: Ring[], w: number, h: number): Uint8Array {
  const m = new Uint8Array(w * h);
  const xs: number[] = [];
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (const r of rs) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [x1, y1] = r[j], [x2, y2] = r[i];
      if ((y1 > cy) !== (y2 > cy)) xs.push(x1 + ((cy - y1) * (x2 - x1)) / (y2 - y1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = a; x <= b; x++) m[y * w + x] = 1;
    }
  }
  return m;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'método não suportado' }, 405);
  const auth = req.headers.get('Authorization');
  if (!auth) return json({ error: 'login necessário' }, 401);
  try {
    const { mapId, level, tx, ty } = await req.json();
    if (typeof mapId !== 'string' || !UUID.test(mapId) || ![level, tx, ty].every((n) => Number.isInteger(n) && n >= 0 && n < 10000)) {
      return json({ error: 'pedido inválido' }, 400);
    }
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data, error } = await asUser.rpc('player_tile_cut', { m: mapId, lvl: level, tx, ty });
    if (error || !data) return json({ error: 'tile não liberado' }, 403);
    const fonte: string = data.fonte;
    if (fonte !== 'f' && !/^[0-9a-f]{16}$/.test(fonte)) return json({ error: 'tile não liberado' }, 403);
    const base = `${data.room}/${mapId}`;
    const path = fonte === 'f' ? `${base}/t/${level}/${tx}_${ty}.jpg` : `${base}/j/${level}/${tx}_${ty}-${fonte}.jpg`;

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const dl = await admin.storage.from(BUCKET).download(path);
    if (dl.error) return json({ error: 'tile não encontrado' }, 404);
    const img = jpeg.decode(new Uint8Array(await dl.data.arrayBuffer()), { useTArray: true, formatAsRGBA: true });
    const vis = rasterizar(aneis(data.parte), img.width, img.height);
    const px = img.data;
    for (let i = 0; i < vis.length; i++) {
      if (vis[i]) continue;
      px[i * 4] = ESCURO[0]; px[i * 4 + 1] = ESCURO[1]; px[i * 4 + 2] = ESCURO[2];
    }
    const out = jpeg.encode({ data: px, width: img.width, height: img.height }, 85).data;
    return new Response(out, { headers: { ...cors, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
  } catch {
    return json({ error: 'falha ao processar' }, 500);
  }
});
