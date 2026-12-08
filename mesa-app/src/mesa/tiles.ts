import { useEffect, useReducer, useState } from 'react';
import { supabase } from '../supabase';
import type { MapRow } from './tipos';

export const TILE = 512;
const MAX_LADO = 8192;           // lado máximo guardado (imagens maiores são reduzidas)
const MAX_ARQUIVO = 40 * 1024 * 1024;
const NIVEL_TOPO = 1024;         // o nível mais grosso cabe em ~1024 px
export const PARALELO = 6;

export interface Progresso { feitos: number; total: number }

export function tileCanvas(w: number, h: number) {
  if ('OffscreenCanvas' in window) return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export async function toBlob(c: OffscreenCanvas | HTMLCanvasElement, type = 'image/webp', quality = 0.85): Promise<Blob> {
  if (c instanceof HTMLCanvasElement) {
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('falha ao gerar imagem'))), type, quality));
  }
  return c.convertToBlob({ type, quality });
}

export async function emParalelo<T>(itens: T[], n: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, itens.length) }, async () => {
    while (i < itens.length) await fn(itens[i++]);
  }));
}

/**
 * O navegador do mestre corta o mapa em tiles (vários níveis de zoom) e envia ao bucket privado.
 * Nada do mapa fica público: jogadores recebem tiles só por URL assinada da função `mapa-tiles`.
 */
export async function enviarMapa(file: File, roomId: string, name: string, onProgress: (p: Progresso) => void): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem (JPG, PNG ou WebP).');
  if (file.size > MAX_ARQUIVO) throw new Error('A imagem passa de 40 MB.');
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('Não foi possível ler esta imagem.'); }
  const k = Math.min(1, MAX_LADO / Math.max(bmp.width, bmp.height));
  const width = Math.round(bmp.width * k), height = Math.round(bmp.height * k);
  const levels = Math.min(8, Math.max(1, Math.ceil(Math.log2(Math.max(width, height) / NIVEL_TOPO)) + 1));

  const jobs: { level: number; tx: number; ty: number }[] = [];
  for (let level = 0; level < levels; level++) {
    const f = 2 ** level;
    const lw = Math.ceil(width / f), lh = Math.ceil(height / f);
    for (let ty = 0; ty * TILE < lh; ty++) for (let tx = 0; tx * TILE < lw; tx++) jobs.push({ level, tx, ty });
  }

  const id = crypto.randomUUID();
  const { error } = await supabase.from('maps').insert({ id, room_id: roomId, name, width, height, tile_size: TILE, levels });
  if (error) { bmp.close(); throw error; }

  let feitos = 0;
  onProgress({ feitos, total: jobs.length });
  try {
    await emParalelo(jobs, PARALELO, async ({ level, tx, ty }) => {
      const f = 2 ** level;
      const lw = Math.ceil(width / f), lh = Math.ceil(height / f);
      const tw = Math.min(TILE, lw - tx * TILE), th = Math.min(TILE, lh - ty * TILE);
      const c = tileCanvas(tw, th);
      const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      // recorte da imagem original correspondente a este tile (escala do nível e redução inicial k)
      const s = f / k;
      ctx.drawImage(bmp, tx * TILE * s, ty * TILE * s, tw * s, th * s, 0, 0, tw, th);
      // JPEG: o servidor consegue abrir para recortar tiles na borda da escuridão (Etapa 4b)
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#0b0a0f';
      ctx.fillRect(0, 0, tw, th);
      const blob = await toBlob(c, 'image/jpeg', 0.85);
      const up = await supabase.storage.from('mapas').upload(`${roomId}/${id}/t/${level}/${tx}_${ty}.jpg`, blob, { contentType: 'image/jpeg', upsert: true });
      if (up.error) throw up.error;
      onProgress({ feitos: ++feitos, total: jobs.length });
    });
    const done = await supabase.from('maps').update({ ready: true }).eq('id', id);
    if (done.error) throw done.error;
    return id;
  } catch (e) {
    await apagarArquivosDoMapa(roomId, id, levels);
    await supabase.from('maps').delete().eq('id', id);
    throw e;
  } finally {
    bmp.close();
  }
}

/** Apaga do Storage os tiles originais, os recortados pela névoa e as máscaras do mapa. */
export async function apagarArquivosDoMapa(roomId: string, mapId: string, levels: number) {
  const dirs = [`${roomId}/${mapId}/nevoa`];
  for (let level = 0; level < levels; level++) dirs.push(`${roomId}/${mapId}/t/${level}`, `${roomId}/${mapId}/j/${level}`);
  for (const dir of dirs) {
    for (;;) {
      const { data } = await supabase.storage.from('mapas').list(dir, { limit: 1000 });
      if (!data?.length) break;
      const { error } = await supabase.storage.from('mapas').remove(data.map((f) => `${dir}/${f.name}`));
      if (error) break;
    }
  }
}

/** Reduz a imagem do token a 256 px (quadrado, recorte central) em WebP. */
export async function imagemDeToken(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Escolha um arquivo de imagem.');
  const bmp = await createImageBitmap(file);
  const lado = Math.min(bmp.width, bmp.height);
  const c = tileCanvas(256, 256);
  const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, (bmp.width - lado) / 2, (bmp.height - lado) / 2, lado, lado, 0, 0, 256, 256);
  bmp.close();
  return toBlob(c, 'image/webp', 0.9);
}

// ───────────────────────── carregamento dos tiles ─────────────────────────

type Lista = { urls: Map<string, string>; expira: number };
const CORTE = '#corte';

/**
 * Pede as URLs assinadas por nível, baixa cada tile uma vez e guarda como blob local
 * (a URL assinada pode expirar depois sem afetar o que já foi carregado).
 */
export class TileStore {
  private blobs = new Map<string, string>();
  /** tiles da versão anterior da névoa: continuam na tela até o novo chegar (ou até se saber que ficou oculto) */
  private antigos = new Map<string, string>();
  private geracao = 0;
  private carregando = new Set<string>();
  private falhas = new Set<string>();
  private listas = new Map<number, Promise<Lista>>();
  private aviso = 0;
  private fim = false;

  constructor(readonly map: MapRow, private changed: () => void) {}

  get(level: number, tx: number, ty: number): string | undefined {
    const key = `${level}/${tx}_${ty}`;
    const url = this.blobs.get(key);
    if (url) return url;
    if (this.falhas.has(key)) return undefined;
    if (!this.carregando.has(key)) {
      this.carregando.add(key);
      this.baixar(level, key, true, this.geracao).finally(() => this.carregando.delete(key));
    }
    return this.antigos.get(key);
  }

  /** a névoa mudou: pede as listas de novo (tiles podem ter sido liberados, recortados de outro jeito ou ocultados) */
  renovar() {
    this.geracao++;
    this.listas.clear();
    this.falhas.clear();
    this.carregando.clear();
    for (const [k, u] of this.blobs) { const a = this.antigos.get(k); if (a) URL.revokeObjectURL(a); this.antigos.set(k, u); }
    this.blobs.clear();
    this.avisar();
  }

  private descartarAntigo(key: string) {
    const a = this.antigos.get(key);
    if (a) { URL.revokeObjectURL(a); this.antigos.delete(key); }
  }

  private lista(level: number): Promise<Lista> {
    let p = this.listas.get(level);
    if (!p) {
      p = supabase.functions.invoke('mapa-tiles', { body: { mapId: this.map.id, level } }).then(({ data, error }) => {
        if (error) throw error;
        const urls = new Map<string, string>();
        // `corte`: tile na borda da região explorada no escuro — o servidor recorta na hora (mapa-tile-cut)
        for (const t of data.tiles as { tx: number; ty: number; url?: string; corte?: boolean }[]) {
          urls.set(`${level}/${t.tx}_${t.ty}`, t.corte ? CORTE : t.url!);
        }
        return { urls, expira: Date.now() + (data.ttl - 60) * 1000 };
      });
      this.listas.set(level, p);
      p.catch(() => this.listas.delete(level));
    }
    return p;
  }

  private async baixar(level: number, key: string, tentarDeNovo: boolean, geracao: number): Promise<void> {
    try {
      let l = await this.lista(level);
      if (Date.now() > l.expira) { this.listas.delete(level); l = await this.lista(level); }
      if (geracao !== this.geracao) return;
      const url = l.urls.get(key);
      if (!url) { this.falhas.add(key); this.descartarAntigo(key); this.avisar(); return; }
      if (url === CORTE) {
        const [, xy] = key.split('/');
        const [tx, ty] = xy.split('_').map(Number);
        const { data, error } = await supabase.functions.invoke('mapa-tile-cut', { body: { mapId: this.map.id, level, tx, ty } });
        if (this.fim || geracao !== this.geracao) return;
        if (error || !(data instanceof Blob)) { this.falhas.add(key); this.descartarAntigo(key); this.avisar(); return; }
        this.blobs.set(key, URL.createObjectURL(data));
        this.descartarAntigo(key);
        this.avisar();
        return;
      }
      const res = await fetch(url);
      if (!res.ok) {
        if (tentarDeNovo && geracao === this.geracao) { this.listas.delete(level); return this.baixar(level, key, false, geracao); }
        if (geracao === this.geracao) { this.falhas.add(key); this.descartarAntigo(key); this.avisar(); }
        return;
      }
      const blob = await res.blob();
      if (this.fim || geracao !== this.geracao) return;
      this.blobs.set(key, URL.createObjectURL(blob));
      this.descartarAntigo(key);
      this.avisar();
    } catch {
      // erro de rede: tenta de novo na próxima vez que o tile for pedido
    }
  }

  private avisar() {
    if (this.aviso) return;
    this.aviso = requestAnimationFrame(() => { this.aviso = 0; if (!this.fim) this.changed(); });
  }

  dispose() {
    this.fim = true;
    cancelAnimationFrame(this.aviso);
    for (const u of this.blobs.values()) URL.revokeObjectURL(u);
    for (const u of this.antigos.values()) URL.revokeObjectURL(u);
    this.blobs.clear();
    this.antigos.clear();
  }
}

export function useTiles(map: MapRow | null): TileStore | null {
  const [, force] = useReducer((x: number) => x + 1, 0);
  const id = map?.ready ? map.id : null;
  const [store, setStore] = useState<TileStore | null>(null);
  // criado dentro do efeito: a limpeza descarta exatamente a instância que ele criou
  useEffect(() => {
    if (!map || !id) { setStore(null); return; }
    const s = new TileStore(map, force);
    setStore(s);
    return () => s.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return store;
}

// ───────────────────────── imagens dos tokens ─────────────────────────

/** URLs assinadas (1 h) das imagens de token; membros da sala podem ler o bucket `tokens`. */
export function useTokenImages(paths: string[]): Record<string, string> {
  const [urls, setUrls] = useReducer((a: Record<string, string>, b: Record<string, string>) => ({ ...a, ...b }), {});
  const key = [...new Set(paths)].sort().join('|');
  useEffect(() => {
    const falta = key ? key.split('|').filter((p) => !urls[p]) : [];
    if (!falta.length) return;
    let vivo = true;
    supabase.storage.from('tokens').createSignedUrls(falta, 3600).then(({ data }) => {
      if (!vivo || !data) return;
      const novo: Record<string, string> = {};
      for (const d of data) if (d.signedUrl && d.path) novo[d.path] = d.signedUrl;
      setUrls(novo);
    });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return urls;
}
