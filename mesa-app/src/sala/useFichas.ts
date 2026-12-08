import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, supabase } from '../supabase';
import type { Snapshot } from '../conector/regras';
import type { Canal } from './canal';

export interface Personagem {
  id: string;
  room_id: string;
  user_id: string;
  name: string;
  visibility: 'public' | 'private';
  updated_at: string;
}
export interface Evento {
  id: string;
  room_character_id: string;
  character_name: string;
  field: 'pv' | 'estresse' | 'esperanca' | 'armadura' | 'condicoes' | 'forma' | 'nivel';
  before: unknown;
  after: unknown;
  cause: string | null;
  happened_at: string;
}
export interface Ficha extends Personagem { snap: Snapshot | null; snapEm: string | null }

const RC_COLS = 'id, room_id, user_id, name, visibility, updated_at';
const EV_COLS = 'id, room_character_id, character_name, field, before, after, cause, happened_at';
const LIMITE_LOG = 200;

const porHorario = (a: Evento, b: Evento) => a.happened_at.localeCompare(b.happened_at) || a.id.localeCompare(b.id);

/**
 * HUD: personagens vinculados à sala, o snapshot de cada um e o log de mudanças.
 * Só chega o que a RLS deixa (personagem privado: dono e mestre). Quando a visibilidade muda,
 * o banco avisa a sala ('personagens-alterados') e cada um relê o que pode ver.
 */
export function useFichas(roomId: string, canal: Canal) {
  const [fichas, setFichas] = useState<Map<string, Ficha>>(() => new Map());
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [erro, setErro] = useState('');
  const geracao = useRef(0);

  const recarregar = useCallback(async () => {
    const g = ++geracao.current;
    const [rc, sn, ev] = await Promise.all([
      supabase.from('room_characters').select(RC_COLS).eq('room_id', roomId).order('created_at'),
      supabase.from('character_snapshots').select('room_character_id, data, updated_at').eq('room_id', roomId),
      supabase.from('sheet_events').select(EV_COLS).eq('room_id', roomId).order('happened_at', { ascending: false }).limit(LIMITE_LOG),
    ]);
    if (g !== geracao.current) return;
    const e = rc.error ?? sn.error ?? ev.error;
    if (e) { setErro(errorText(e)); return; }
    setErro('');
    const snaps = new Map((sn.data ?? []).map((s) => [s.room_character_id as string, s]));
    setFichas(new Map((rc.data as Personagem[]).map((p) => {
      const s = snaps.get(p.id);
      return [p.id, { ...p, snap: (s?.data as Snapshot) ?? null, snapEm: (s?.updated_at as string) ?? null }];
    })));
    setEventos((ev.data as Evento[]).slice().sort(porHorario));
  }, [roomId]);

  useEffect(() => { void recarregar(); }, [recarregar]);

  useEffect(() => {
    const offs = [
      canal.on('bc:personagens-alterados', () => void recarregar()),
      canal.on('pg:room_characters', (p) => {
        if (p.eventType === 'DELETE') {
          setFichas((m) => { if (!m.has(p.old.id)) return m; const n = new Map(m); n.delete(p.old.id); return n; });
          setEventos((l) => l.filter((x) => x.room_character_id !== p.old.id));
          return;
        }
        const row = p.new as Personagem;
        setFichas((m) => {
          const n = new Map(m);
          const cur = m.get(row.id);
          n.set(row.id, { ...row, snap: cur?.snap ?? null, snapEm: cur?.snapEm ?? null });
          return n;
        });
      }),
      canal.on('pg:character_snapshots', (p) => {
        if (p.eventType === 'DELETE') {
          const id = p.old.room_character_id as string;
          setFichas((m) => { const cur = m.get(id); if (!cur) return m; const n = new Map(m); n.set(id, { ...cur, snap: null, snapEm: null }); return n; });
          return;
        }
        const id = p.new.room_character_id as string;
        setFichas((m) => {
          const cur = m.get(id);
          // snapshot de um vínculo que ainda não chegou: relê tudo
          if (!cur) { void recarregar(); return m; }
          const n = new Map(m);
          n.set(id, { ...cur, snap: p.new.data as Snapshot, snapEm: p.new.updated_at as string });
          return n;
        });
      }),
      canal.on('pg:sheet_events', (p) => {
        if (p.eventType === 'DELETE') { setEventos((l) => l.filter((x) => x.id !== p.old.id)); return; }
        if (p.eventType !== 'INSERT') return;
        const row = p.new as Evento;
        setEventos((l) => (l.some((x) => x.id === row.id) ? l : [...l, row].sort(porHorario).slice(-LIMITE_LOG)));
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [canal, recarregar]);

  async function apagarEvento(id: string) {
    setEventos((l) => l.filter((x) => x.id !== id));
    const { error } = await supabase.from('sheet_events').delete().eq('id', id);
    if (error) { setErro(errorText(error)); void recarregar(); }
  }

  return { fichas, eventos, erro, recarregar, apagarEvento };
}
export type Fichas = ReturnType<typeof useFichas>;

const NOMES: Record<Evento['field'], string> = {
  pv: 'PV', estresse: 'Estresse', esperanca: 'Esperança', armadura: 'Armadura', condicoes: 'Condições', forma: 'Forma', nivel: 'Nível',
};
const valor = (v: unknown) => (Array.isArray(v) ? (v.length ? v.join(', ') : 'nenhuma') : v === null || v === undefined || v === '' ? '—' : String(v));

/** "PV 1 → 3" (PV e Estresse são marcados; Esperança é a disponível) */
export function textoEvento(e: Evento): string {
  return `${NOMES[e.field] ?? e.field} ${valor(e.before)} → ${valor(e.after)}`;
}
