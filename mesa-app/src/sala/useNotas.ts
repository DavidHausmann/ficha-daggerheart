import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, supabase } from '../supabase';
import type { Canal } from './canal';

/** 'mestre' (todos os mestres/ADMs), 'privada' (só o autor), 'todos', 'pessoa' (autor + um participante) */
export type VisNota = 'mestre' | 'privada' | 'todos' | 'pessoa';

export interface Nota {
  id: string;
  room_id: string;
  /** fixada no mapa (x, y em px do mapa); null = nota solta da sala */
  map_id: string | null;
  x: number | null;
  y: number | null;
  author: string;
  title: string;
  body: string;
  visibility: VisNota;
  target: string | null;
  created_at: string;
  updated_at: string;
}

export type NotaCampos = Pick<Nota, 'map_id' | 'x' | 'y' | 'title' | 'body' | 'visibility' | 'target'>;

export const VIS_NOTA: { id: VisNota; nome: string; mestre?: boolean }[] = [
  { id: 'mestre', nome: 'Do mestre (só mestres/ADMs)', mestre: true },
  { id: 'privada', nome: 'Privada (só eu)' },
  { id: 'todos', nome: 'Todos' },
  { id: 'pessoa', nome: 'Para uma pessoa' },
];

const COLS = 'id, room_id, map_id, x, y, author, title, body, visibility, target, created_at, updated_at';

function upsert(l: Nota[], n: Nota): Nota[] {
  const i = l.findIndex((x) => x.id === n.id);
  if (i < 0) return [n, ...l];
  const c = l.slice();
  c[i] = n;
  return c;
}

/**
 * Notas da sala que eu posso ler (a RLS decide: autor, mestre, pessoa ou todos — notas "todos" fixadas em
 * outro mapa só aparecem para o jogador quando o mapa fica ativo). Tempo real por postgres_changes.
 * `mapaAtivo`: relê quando o mapa ativo muda (muda o que o jogador vê).
 */
export function useNotas(roomId: string, canal: Canal, mapaAtivo: string | null, onErro: (m: string) => void) {
  const [notas, setNotas] = useState<Nota[]>([]);
  const erro = useRef(onErro);
  erro.current = onErro;

  const recarregar = useCallback(async () => {
    const { data, error } = await supabase.from('notes').select(COLS).eq('room_id', roomId).order('updated_at', { ascending: false });
    if (error) { erro.current(errorText(error)); return; }
    setNotas(data as Nota[]);
  }, [roomId]);

  useEffect(() => { recarregar(); }, [recarregar, mapaAtivo]);

  useEffect(() => {
    const offs = [
      canal.on('pg:notes', (p) => {
        if (p.eventType === 'DELETE') { setNotas((l) => l.filter((n) => n.id !== p.old.id)); return; }
        const row = p.new as Nota;
        if (row.room_id === roomId) setNotas((l) => upsert(l, row));
      }),
      canal.on('bc:notas-recarregar', () => { recarregar(); }),
    ];
    return () => offs.forEach((f) => f());
  }, [canal, roomId, recarregar]);

  const criar = useCallback(async (c: NotaCampos): Promise<string | null> => {
    const id = crypto.randomUUID();
    const { data, error } = await supabase.from('notes').insert({ id, room_id: roomId, ...c }).select(COLS).single();
    if (error) { erro.current(errorText(error)); return null; }
    setNotas((l) => upsert(l, data as Nota));
    return id;
  }, [roomId]);

  const salvar = useCallback(async (antes: Nota, c: NotaCampos): Promise<boolean> => {
    const { data, error } = await supabase.from('notes').update(c).eq('id', antes.id).select(COLS).single();
    if (error) { erro.current(errorText(error)); return false; }
    setNotas((l) => upsert(l, data as Nota));
    // quem deixou de poder ler não recebe o UPDATE: pede a todos que releiam
    if (antes.visibility !== c.visibility || antes.target !== c.target || antes.map_id !== c.map_id) canal.send('notas-recarregar', {});
    return true;
  }, [canal]);

  const apagar = useCallback(async (id: string): Promise<boolean> => {
    const { data, error } = await supabase.from('notes').delete().eq('id', id).select('id');
    if (error) { erro.current(errorText(error)); return false; }
    // a RLS não dá erro: só não apaga
    if (!data?.length) { erro.current('Sem permissão para apagar esta nota.'); return false; }
    setNotas((l) => l.filter((n) => n.id !== id));
    return true;
  }, []);

  return { notas, recarregar, criar, salvar, apagar };
}

export type Notas = ReturnType<typeof useNotas>;
