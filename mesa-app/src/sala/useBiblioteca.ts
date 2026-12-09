import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, supabase } from '../supabase';
import { MAX_LADO, tileCanvas, toBlob } from '../mesa/tiles';

/**
 * Biblioteca pessoal (entrega C): mapas do mestre (nunca compartilhados) e arte de personagens, props,
 * montarias e objetos. Cada um vê os próprios itens e os que outros participantes compartilharam com esta sala.
 * Arquivos em `biblioteca/<dono>/<id>.webp`.
 */

export type TipoItem = 'mapa' | 'personagem' | 'prop' | 'montaria' | 'objeto';

export interface ItemBiblioteca {
  id: string;
  owner: string;
  kind: TipoItem;
  name: string;
  path: string;
  width: number;
  height: number;
  shared_rooms: string[];
  created_at: string;
}

export const TIPOS_ITEM: { id: TipoItem; nome: string; plural: string }[] = [
  { id: 'mapa', nome: 'Mapa', plural: 'Mapas' },
  { id: 'personagem', nome: 'Personagem', plural: 'Personagens' },
  { id: 'prop', nome: 'Prop', plural: 'Props' },
  { id: 'montaria', nome: 'Montaria', plural: 'Montarias' },
  { id: 'objeto', nome: 'Objeto', plural: 'Objetos' },
];
export const nomeTipo = (k: TipoItem) => TIPOS_ITEM.find((t) => t.id === k)?.nome ?? k;

const COLS = 'id, owner, kind, name, path, width, height, shared_rooms, created_at';
const BUCKET = 'biblioteca';
/** arte (personagens, props, montarias, objetos): lado máximo guardado */
const LADO_ARTE = 512;
const MAX_ARQUIVO = 40 * 1024 * 1024;
const TTL = 3600;
/** miniatura dos mapas (o arquivo do mapa pode ter 8192 px; a grade da biblioteca usa esta) */
const LADO_MINI = 320;
/** mapas nunca são compartilhados: a miniatura fica numa subpasta do dono (só ele lê) */
export const caminhoMini = (item: Pick<ItemBiblioteca, 'owner' | 'id'>) => `${item.owner}/mini/${item.id}.webp`;

export interface ProgressoEnvio { feitos: number; total: number; atual: string }

/** Prepara a imagem: mapa até `MAX_LADO`; arte até 512 px (proporção e transparência mantidas). WebP. */
async function prepararImagem(fonte: ImageBitmapSource, kind: TipoItem): Promise<{ blob: Blob; width: number; height: number; mini: Blob | null }> {
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(fonte); } catch { throw new Error('Não foi possível ler esta imagem.'); }
  try {
    const max = kind === 'mapa' ? MAX_LADO : LADO_ARTE;
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const width = Math.max(1, Math.round(bmp.width * k)), height = Math.max(1, Math.round(bmp.height * k));
    const c = tileCanvas(width, height);
    const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, width, height);
    let mini: Blob | null = null;
    if (kind === 'mapa') {
      const km = Math.min(1, LADO_MINI / Math.max(width, height));
      const m = tileCanvas(Math.max(1, Math.round(width * km)), Math.max(1, Math.round(height * km)));
      const mctx = m.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
      mctx.imageSmoothingQuality = 'high';
      mctx.drawImage(bmp, 0, 0, m.width, m.height);
      mini = await toBlob(m, 'image/webp', 0.8);
    }
    return { blob: await toBlob(c, 'image/webp', 0.9), width, height, mini };
  } finally {
    bmp.close();
  }
}

// ───────────── URLs assinadas das miniaturas (cache do módulo, 1 h, pedidas em lote) ─────────────

const cacheUrls = new Map<string, { url: string; expira: number }>();
let fila = new Map<string, ((u: string | null) => void)[]>();
let agendado = 0;

function esvaziarFila() {
  agendado = 0;
  const lote = fila;
  fila = new Map();
  const paths = [...lote.keys()];
  supabase.storage.from(BUCKET).createSignedUrls(paths, TTL).then(({ data }) => {
    const achou = new Map<string, string>();
    for (const d of data ?? []) if (d.signedUrl && d.path) achou.set(d.path, d.signedUrl);
    for (const [p, fns] of lote) {
      const u = achou.get(p) ?? null;
      if (u) cacheUrls.set(p, { url: u, expira: Date.now() + (TTL - 300) * 1000 });
      fns.forEach((f) => f(u));
    }
  }, () => { for (const fns of lote.values()) fns.forEach((f) => f(null)); });
}

/** URL assinada de um arquivo da biblioteca (cache de ~55 min; pedidos próximos saem num lote só). */
export function urlBiblioteca(path: string): Promise<string | null> {
  const c = cacheUrls.get(path);
  if (c && c.expira > Date.now()) return Promise.resolve(c.url);
  return new Promise((res) => {
    const l = fila.get(path);
    if (l) l.push(res); else fila.set(path, [res]);
    if (!agendado) agendado = window.setTimeout(esvaziarFila, 30);
  });
}

/** Baixa o arquivo inteiro (para compor cenas): blob, sem “sujar” o canvas. */
export async function baixarItem(item: ItemBiblioteca): Promise<ImageBitmap> {
  const url = await urlBiblioteca(item.path);
  if (!url) throw new Error(`Sem acesso à imagem “${item.name}”.`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Não foi possível baixar “${item.name}”.`);
  return createImageBitmap(await res.blob());
}

// ───────────── hook ─────────────

export interface Biblioteca {
  /** sala atual (compartilhar = pôr esta sala em `shared_rooms`) */
  roomId: string;
  itens: ItemBiblioteca[];
  carregando: boolean;
  erro: string;
  recarregar: () => Promise<void>;
  /** envia vários arquivos de um tipo; devolve quantos deram certo */
  enviar: (files: File[], kind: TipoItem, onProgress?: (p: ProgressoEnvio) => void) => Promise<number>;
  /** guarda uma imagem já pronta (ex.: cena juntada dos tiles) */
  enviarImagem: (fonte: ImageBitmapSource, kind: TipoItem, name: string) => Promise<ItemBiblioteca>;
  renomear: (id: string, name: string) => Promise<boolean>;
  mudarTipo: (id: string, kind: TipoItem) => Promise<boolean>;
  compartilhar: (id: string, on: boolean) => Promise<boolean>;
  apagar: (item: ItemBiblioteca) => Promise<boolean>;
}

export function useBiblioteca(roomId: string, userId: string): Biblioteca {
  const [itens, setItens] = useState<ItemBiblioteca[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const atual = useRef(itens);
  atual.current = itens;

  const recarregar = useCallback(async () => {
    setCarregando(true);
    // a RLS devolve os meus e os compartilhados com qualquer sala minha; aqui ficam só os desta sala
    const { data, error } = await supabase.from('library_items').select(COLS).order('created_at', { ascending: false });
    setCarregando(false);
    if (error) { setErro(errorText(error)); return; }
    setErro('');
    setItens((data as ItemBiblioteca[]).filter((i) => i.owner === userId || i.shared_rooms.includes(roomId)));
  }, [roomId, userId]);

  useEffect(() => { recarregar(); }, [recarregar]);

  const enviarImagem = useCallback(async (fonte: ImageBitmapSource, kind: TipoItem, name: string) => {
    const { blob, width, height, mini } = await prepararImagem(fonte, kind);
    const id = crypto.randomUUID();
    const path = `${userId}/${id}.webp`;
    const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/webp' });
    if (up.error) throw up.error;
    // miniatura é só conforto: se falhar, a grade usa o arquivo inteiro
    if (mini) await supabase.storage.from(BUCKET).upload(caminhoMini({ owner: userId, id }), mini, { contentType: 'image/webp', upsert: true });
    const nome = name.trim().slice(0, 80) || 'Sem nome';
    const { data, error } = await supabase.from('library_items').insert({ id, kind, name: nome, path, width, height }).select(COLS).single();
    if (error) { await supabase.storage.from(BUCKET).remove([path, caminhoMini({ owner: userId, id })]); throw error; }
    const item = data as ItemBiblioteca;
    setItens((l) => [item, ...l]);
    return item;
  }, [userId]);

  const enviar = useCallback(async (files: File[], kind: TipoItem, onProgress?: (p: ProgressoEnvio) => void) => {
    let ok = 0;
    const erros: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      onProgress?.({ feitos: i, total: files.length, atual: f.name });
      try {
        if (!f.type.startsWith('image/')) throw new Error('não é imagem');
        if (f.size > MAX_ARQUIVO) throw new Error('passa de 40 MB');
        await enviarImagem(f, kind, f.name.replace(/\.[^.]+$/, ''));
        ok++;
      } catch (e) {
        erros.push(`${f.name}: ${errorText(e)}`);
      }
    }
    onProgress?.({ feitos: files.length, total: files.length, atual: '' });
    setErro(erros.join(' · '));
    return ok;
  }, [enviarImagem]);

  /** altera e já reflete na lista; volta atrás se o banco recusar */
  const alterar = useCallback(async (id: string, patch: Partial<Pick<ItemBiblioteca, 'name' | 'kind' | 'shared_rooms'>>) => {
    const antes = atual.current.find((i) => i.id === id);
    if (!antes) return false;
    setItens((l) => l.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    const { error } = await supabase.from('library_items').update(patch).eq('id', id);
    if (error) { setErro(errorText(error)); setItens((l) => l.map((i) => (i.id === id ? antes : i))); return false; }
    setErro('');
    return true;
  }, []);

  const renomear = useCallback((id: string, name: string) => {
    const n = name.trim().slice(0, 80);
    return n ? alterar(id, { name: n }) : Promise.resolve(false);
  }, [alterar]);

  const mudarTipo = useCallback((id: string, kind: TipoItem) => {
    const i = atual.current.find((x) => x.id === id);
    if (!i || i.kind === kind) return Promise.resolve(false);
    // mapa nunca é compartilhado (o banco recusa): ao virar mapa, sai das salas
    return alterar(id, kind === 'mapa' ? { kind, shared_rooms: [] } : { kind });
  }, [alterar]);

  const compartilhar = useCallback((id: string, on: boolean) => {
    const i = atual.current.find((x) => x.id === id);
    if (!i || i.kind === 'mapa') return Promise.resolve(false);
    const outras = i.shared_rooms.filter((r) => r !== roomId);
    return alterar(id, { shared_rooms: on ? [...outras, roomId] : outras });
  }, [alterar, roomId]);

  const apagar = useCallback(async (item: ItemBiblioteca) => {
    const { error } = await supabase.from('library_items').delete().eq('id', item.id);
    if (error) { setErro(errorText(error)); return false; }
    setItens((l) => l.filter((i) => i.id !== item.id));
    const rm = await supabase.storage.from(BUCKET).remove(item.kind === 'mapa' ? [item.path, caminhoMini(item)] : [item.path]);
    if (rm.error) setErro(errorText(rm.error));
    cacheUrls.delete(item.path);
    return true;
  }, []);

  return { roomId, itens, carregando, erro, recarregar, enviar, enviarImagem, renomear, mudarTipo, compartilhar, apagar };
}
