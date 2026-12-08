// Névoa (Etapa 4a). A máscara é uma imagem em tons de cinza (branco = revelado), 1 px para cada 4 px do mapa,
// editada no navegador do mestre e guardada no bucket privado. Ao salvar, o mestre também manda ao banco:
//  - a classificação de cada tile (todo revelado / borda / oculto) e, para os de borda, uma versão já recortada
//    (j/<nível>/<tx>_<ty>-<hash>.jpg) com a névoa aplicada: o jogador nunca recebe o original desses tiles;
//  - a área revelada em blocos de 32 px (o banco filtra tokens, portas e paredes por ela).
// Ordem do salvamento: recortes novos → máscara → banco → apaga arquivos antigos. O banco nunca aponta para um
// arquivo que ainda não existe, e cada recorte tem no nome o hash da máscara sob ele (não há recorte "velho").
import { supabase } from '../supabase';
import { emParalelo, PARALELO, TILE, tileCanvas, toBlob } from './tiles';
import type { P } from './geo';
import type { MapRow } from './tipos';

export const ESCALA = 4;           // px do mapa por px da máscara
export const BLOCO = 32;           // px do mapa por bloco da área revelada
const COR_NEVOA = [11, 10, 15];    // mesma cor do fundo da mesa

export type Run = [number, number, number];
export interface FogRow {
  map_id: string;
  room_id: string;
  enabled: boolean;
  mask_path: string | null;
  tiles: Record<string, string>;
  runs: Run[];
  block: number;
  version: number;
}
/** o que o jogador recebe: só a forma da área revelada */
export interface FogInfo { enabled: boolean; block?: number; runs?: Run[]; version?: number }
export const FOG_COLS = 'map_id, room_id, enabled, mask_path, tiles, runs, block, version';

/** o ponto está na área revelada? (mesma regra do banco: blocos de 32 px) */
export function criarRevelado(f: FogInfo | null): (x: number, y: number) => boolean {
  if (!f || !f.enabled) return () => true;
  const b = f.block ?? BLOCO;
  const linhas = new Map<number, [number, number][]>();
  for (const [y, x0, x1] of f.runs ?? []) {
    const l = linhas.get(y) ?? [];
    l.push([x0, x1]);
    linhas.set(y, l);
  }
  return (x, y) => {
    const bx = Math.floor(x / b);
    return (linhas.get(Math.floor(y / b)) ?? []).some(([x0, x1]) => bx >= x0 && bx <= x1);
  };
}

export class Mascara {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly w: number;
  readonly h: number;
  /** arquivo de onde veio (ou para onde foi salva por último) */
  path: string | null = null;

  constructor(readonly map: MapRow) {
    this.w = Math.ceil(map.width / ESCALA);
    this.h = Math.ceil(map.height / ESCALA);
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.canvas.className = 'nevoa-mascara';
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
  }

  static async carregar(map: MapRow, path: string): Promise<Mascara> {
    const m = new Mascara(map);
    const { data, error } = await supabase.storage.from('mapas').download(path);
    if (error) throw error;
    const bmp = await createImageBitmap(data);
    m.ctx.imageSmoothingEnabled = false;
    m.ctx.drawImage(bmp, 0, 0, m.w, m.h);
    bmp.close();
    m.path = path;
    return m;
  }

  preencher(revelar: boolean) {
    this.ctx.globalCompositeOperation = 'source-over';
    this.ctx.fillStyle = revelar ? '#fff' : '#000';
    this.ctx.fillRect(0, 0, this.w, this.h);
  }

  /** forma de borda dura (retângulo ou polígono), em px do mapa */
  forma(pts: P[], revelar: boolean) {
    if (pts.length < 3) return;
    const c = this.ctx;
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = revelar ? '#fff' : '#000';
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x / ESCALA, y / ESCALA) : c.moveTo(x / ESCALA, y / ESCALA)));
    c.closePath();
    c.fill();
  }

  /** pincel suave: `dureza` 0–1 é a parte do raio totalmente opaca; o resto vira degradê */
  pincel(de: P, ate: P, raio: number, dureza: number, revelar: boolean) {
    const c = this.ctx;
    const r = Math.max(1, raio / ESCALA);
    const r0 = r * Math.min(0.97, Math.max(0, dureza));
    const cor = revelar ? '255,255,255' : '0,0,0';
    c.globalCompositeOperation = revelar ? 'lighten' : 'darken';
    const [ax, ay] = [de[0] / ESCALA, de[1] / ESCALA], [bx, by] = [ate[0] / ESCALA, ate[1] / ESCALA];
    const passo = Math.max(0.75, r * 0.25);
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / passo));
    for (let i = de === ate ? n : 1; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n, y = ay + ((by - ay) * i) / n;
      const g = c.createRadialGradient(x, y, r0, x, y, r);
      g.addColorStop(0, `rgba(${cor},1)`);
      g.addColorStop(1, `rgba(${cor},0)`);
      c.fillStyle = g;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
  }

  /** valor da máscara num ponto do mapa (0 = coberto, 255 = revelado) */
  valor(x: number, y: number): number {
    const px = Math.min(this.w - 1, Math.max(0, Math.floor(x / ESCALA))), py = Math.min(this.h - 1, Math.max(0, Math.floor(y / ESCALA)));
    return this.ctx.getImageData(px, py, 1, 1).data[0];
  }
}

// ───────────────────────── salvamento ─────────────────────────

interface Regiao { level: number; tx: number; ty: number; tw: number; th: number; mx0: number; my0: number; sw: number; sh: number; rx0: number; ry0: number; rx1: number; ry1: number }

/** tiles de cada nível e a parte da máscara (com 1 px de margem) que define cada um */
function regioes(map: MapRow, m: Mascara): Regiao[] {
  const out: Regiao[] = [];
  for (let level = 0; level < map.levels; level++) {
    const f = 2 ** level;
    const lw = Math.ceil(map.width / f), lh = Math.ceil(map.height / f);
    const M = (TILE * f) / ESCALA;
    for (let ty = 0; ty * TILE < lh; ty++) for (let tx = 0; tx * TILE < lw; tx++) {
      const tw = Math.min(TILE, lw - tx * TILE), th = Math.min(TILE, lh - ty * TILE);
      const mx0 = tx * M, my0 = ty * M, sw = (tw * f) / ESCALA, sh = (th * f) / ESCALA;
      out.push({
        level, tx, ty, tw, th, mx0, my0, sw, sh,
        rx0: Math.max(0, Math.floor(mx0) - 1), ry0: Math.max(0, Math.floor(my0) - 1),
        rx1: Math.min(m.w, Math.ceil(mx0 + sw) + 1), ry1: Math.min(m.h, Math.ceil(my0 + sh) + 1),
      });
    }
  }
  return out;
}

async function hashDe(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(d.slice(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** gera e envia a versão do tile com a névoa aplicada (o original nunca sai do bucket para o jogador) */
async function recortar(map: MapRow, m: Mascara, r: Regiao, hash: string) {
  const base = `${map.room_id}/${map.id}`;
  const { data, error } = await supabase.storage.from('mapas').download(`${base}/t/${r.level}/${r.tx}_${r.ty}.jpg`);
  if (error) throw error;
  const orig = await createImageBitmap(data);
  const c = tileCanvas(r.tw, r.th);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.drawImage(orig, 0, 0, r.tw, r.th);
  orig.close();
  const img = ctx.getImageData(0, 0, r.tw, r.th);

  // só a região que entrou no hash é usada para ampliar a máscara
  const rw = r.rx1 - r.rx0, rh = r.ry1 - r.ry0;
  const recorte = tileCanvas(rw, rh);
  (recorte.getContext('2d') as CanvasRenderingContext2D).putImageData(m.ctx.getImageData(r.rx0, r.ry0, rw, rh), 0, 0);
  const camada = tileCanvas(r.tw, r.th);
  const cc = camada.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  cc.imageSmoothingEnabled = true;
  cc.imageSmoothingQuality = 'high';
  cc.drawImage(recorte as CanvasImageSource, r.mx0 - r.rx0, r.my0 - r.ry0, r.sw, r.sh, 0, 0, r.tw, r.th);
  const g = cc.getImageData(0, 0, r.tw, r.th).data;
  const p = img.data;
  for (let i = 0; i < p.length; i += 4) {
    const a = g[i] / 255;
    p[i] = p[i] * a + COR_NEVOA[0] * (1 - a);
    p[i + 1] = p[i + 1] * a + COR_NEVOA[1] * (1 - a);
    p[i + 2] = p[i + 2] * a + COR_NEVOA[2] * (1 - a);
    p[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const blob = await toBlob(c, 'image/jpeg', 0.85);
  const up = await supabase.storage.from('mapas').upload(`${base}/j/${r.level}/${r.tx}_${r.ty}-${hash}.jpg`, blob, { contentType: 'image/jpeg', upsert: true });
  if (up.error) throw up.error;
}

/** salva a máscara atual: recortes, máscara, banco e limpeza. Devolve a linha nova. */
export async function salvarNevoa(map: MapRow, m: Mascara, atual: FogRow | null, enabled = true): Promise<FogRow> {
  const rgba = m.ctx.getImageData(0, 0, m.w, m.h).data;
  const cinza = new Uint8Array(m.w * m.h);
  for (let i = 0; i < cinza.length; i++) cinza[i] = rgba[i * 4];

  // classificação dos tiles
  const tiles: Record<string, string> = {};
  const fazer: { r: Regiao; hash: string }[] = [];
  for (const r of regioes(map, m)) {
    let min = 255, max = 0;
    for (let y = r.ry0; y < r.ry1 && !(min === 0 && max === 255); y++) {
      const o = y * m.w;
      for (let x = r.rx0; x < r.rx1; x++) { const v = cinza[o + x]; if (v < min) min = v; if (v > max) max = v; }
    }
    const key = `${r.level}/${r.tx}_${r.ty}`;
    if (min === 255) { tiles[key] = 'f'; continue; }
    if (max === 0) continue;
    const rw = r.rx1 - r.rx0;
    const bytes = new Uint8Array(rw * (r.ry1 - r.ry0));
    for (let y = r.ry0; y < r.ry1; y++) bytes.set(cinza.subarray(y * m.w + r.rx0, y * m.w + r.rx1), (y - r.ry0) * rw);
    const hash = await hashDe(bytes);
    tiles[key] = hash;
    if (atual?.tiles[key] !== hash) fazer.push({ r, hash });
  }

  // área revelada em blocos
  const bm = BLOCO / ESCALA;
  const runs: Run[] = [];
  for (let by = 0; by * bm < m.h; by++) {
    let ini = -1;
    const colunas = Math.ceil(m.w / bm);
    for (let bx = 0; bx <= colunas; bx++) {
      let aceso = false;
      if (bx < colunas) {
        for (let y = by * bm; y < Math.min(m.h, (by + 1) * bm) && !aceso; y++) {
          const o = y * m.w;
          for (let x = bx * bm; x < Math.min(m.w, (bx + 1) * bm); x++) if (cinza[o + x] > 0) { aceso = true; break; }
        }
      }
      if (aceso && ini < 0) ini = bx;
      if (!aceso && ini >= 0) { runs.push([by, ini, bx - 1]); ini = -1; }
    }
  }

  await emParalelo(fazer, PARALELO, ({ r, hash }) => recortar(map, m, r, hash));

  const base = `${map.room_id}/${map.id}`;
  const mask_path = `${base}/nevoa/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.png`;
  const png = await toBlob(m.canvas, 'image/png');
  const up = await supabase.storage.from('mapas').upload(mask_path, png, { contentType: 'image/png' });
  if (up.error) throw up.error;
  const anterior = m.path;
  m.path = mask_path;

  const campos = { enabled, mask_path, tiles, runs, block: BLOCO };
  const res = atual
    ? await supabase.from('fog').update(campos).eq('map_id', map.id).select(FOG_COLS).single()
    : await supabase.from('fog').insert({ map_id: map.id, room_id: map.room_id, ...campos }).select(FOG_COLS).single();
  if (res.error) {
    m.path = anterior;
    await supabase.storage.from('mapas').remove([mask_path]);
    throw res.error;
  }

  // limpeza: recortes que deixaram de ser usados e a máscara anterior
  const lixo: string[] = [];
  for (const [k, v] of Object.entries(atual?.tiles ?? {})) {
    if (v === 'f' || tiles[k] === v) continue;
    const [level, xy] = k.split('/');
    lixo.push(`${base}/j/${level}/${xy}-${v}.jpg`);
  }
  if (atual?.mask_path && atual.mask_path !== mask_path) lixo.push(atual.mask_path);
  if (lixo.length) await supabase.storage.from('mapas').remove(lixo);
  return res.data as FogRow;
}
