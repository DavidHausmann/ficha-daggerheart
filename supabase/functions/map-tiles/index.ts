// PoC Etapa 0 — entrega protegida do mapa.
// O cliente pede tiles; a função só assina URLs (curta duração) da versão "jogador" dos tiles que tocam a região
// liberada. A versão "gm" (original) nunca é assinada aqui. Na versão final, a região virá do banco por jogador
// (névoa ∩ visão calculada no servidor) e a função verificará o login e a sala do usuário.
import { createClient } from 'npm:@supabase/supabase-js@2';

const BUCKET = 'mapas-teste';
const TTL = 30; // segundos
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

type Rect = { x: number; y: number; w: number; h: number };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { mapId, tiles } = await req.json();
    if (typeof mapId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(mapId) || !Array.isArray(tiles) || tiles.length > 400) {
      return Response.json({ error: 'pedido inválido' }, { status: 400, headers: cors });
    }
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const meta = await admin.storage.from(BUCKET).download(`${mapId}/revelado.json`);
    if (meta.error) return Response.json({ error: 'mapa não encontrado' }, { status: 404, headers: cors });
    const { tile, width, height, revealed } = JSON.parse(await meta.data.text()) as { tile: number; width: number; height: number; revealed: Rect[] };

    const touches = (tx: number, ty: number) => revealed.some((r) =>
      r.x < (tx + 1) * tile && r.x + r.w > tx * tile && r.y < (ty + 1) * tile && r.y + r.h > ty * tile);

    const granted: { tile: [number, number]; url: string }[] = [];
    const denied: { tile: [number, number] }[] = [];
    for (const t of tiles) {
      const [tx, ty] = t;
      const valid = Number.isInteger(tx) && Number.isInteger(ty) && tx >= 0 && ty >= 0 && tx * tile < width && ty * tile < height;
      if (!valid || !touches(tx, ty)) { denied.push({ tile: [tx, ty] }); continue; }
      const signed = await admin.storage.from(BUCKET).createSignedUrl(`${mapId}/jogador/${tx}_${ty}.png`, TTL);
      if (signed.error) { denied.push({ tile: [tx, ty] }); continue; }
      granted.push({ tile: [tx, ty], url: signed.data.signedUrl });
    }
    return Response.json({ granted, denied, ttl: TTL }, { headers: cors });
  } catch {
    return Response.json({ error: 'falha ao processar' }, { status: 500, headers: cors });
  }
});
