import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, supabase } from '../supabase';
import type { Canal } from './canal';

export interface Mensagem {
  tipo: 'msg';
  id: string;
  user_id: string;
  body: string;
  to_user: string | null;
  created_at: string;
}

export interface Dado { d: number; f: number; s?: number; k?: string }

export interface Rolagem {
  tipo: 'rol';
  id: string;
  user_id: string;
  source: 'mesa' | 'ficha';
  character_name: string | null;
  label: string | null;
  formula: string;
  dice: Dado[];
  modifier: number;
  total: number;
  meta: Record<string, unknown>;
  private: boolean;
  seed: number;
  created_at: string;
}

export type Item = Mensagem | Rolagem;

const MSG_COLS = 'id, user_id, body, to_user, created_at';
const ROL_COLS = 'id, user_id, source, character_name, label, formula, dice, modifier, total, meta, private, seed, created_at';
const PAGINA = 60;

function juntar(lista: Item[], novos: Item[]): Item[] {
  const m = new Map(lista.map((x) => [`${x.tipo}:${x.id}`, x]));
  for (const n of novos) m.set(`${n.tipo}:${n.id}`, n);
  return [...m.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/**
 * Chat e log de rolagens da sala, numa linha do tempo só. O banco filtra o que cada um vê
 * (sussurros, rolagens privadas); aqui só junta, ordena e conta as não lidas.
 */
export function useChat(roomId: string, userId: string, canal: Canal, aberto: boolean) {
  const [itens, setItens] = useState<Item[]>([]);
  const [erro, setErro] = useState('');
  const [naoLidas, setNaoLidas] = useState(0);
  const [temMais, setTemMais] = useState(false);
  const [ultimaRolagem, setUltimaRolagem] = useState<Rolagem | null>(null);
  const abertoRef = useRef(aberto);
  abertoRef.current = aberto;

  const carregar = useCallback(async (antesDe?: string) => {
    let qm = supabase.from('messages').select(MSG_COLS).eq('room_id', roomId).order('created_at', { ascending: false }).limit(PAGINA);
    let qr = supabase.from('rolls').select(ROL_COLS).eq('room_id', roomId).order('created_at', { ascending: false }).limit(PAGINA);
    if (antesDe) { qm = qm.lt('created_at', antesDe); qr = qr.lt('created_at', antesDe); }
    const [m, r] = await Promise.all([qm, qr]);
    if (m.error || r.error) { setErro(errorText(m.error ?? r.error)); return; }
    const novos: Item[] = [
      ...(m.data as Omit<Mensagem, 'tipo'>[]).map((x) => ({ ...x, tipo: 'msg' as const })),
      ...(r.data as Omit<Rolagem, 'tipo'>[]).map((x) => ({ ...x, tipo: 'rol' as const })),
    ];
    setTemMais(m.data.length === PAGINA || r.data.length === PAGINA);
    setItens((l) => (antesDe ? juntar(l, novos) : juntar([], novos)));
  }, [roomId]);

  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { if (aberto) setNaoLidas(0); }, [aberto]);

  useEffect(() => {
    const chegou = (it: Item) => {
      setItens((l) => juntar(l, [it]));
      if (it.user_id !== userId && !abertoRef.current) setNaoLidas((n) => n + 1);
      if (it.tipo === 'rol') setUltimaRolagem(it);
    };
    const offs = [
      canal.on('pg:messages', (p) => {
        if (p.eventType === 'DELETE') { setItens((l) => l.filter((x) => !(x.tipo === 'msg' && x.id === p.old.id))); return; }
        if (p.new?.room_id === roomId) chegou({ ...(p.new as Omit<Mensagem, 'tipo'>), tipo: 'msg' });
      }),
      canal.on('pg:rolls', (p) => {
        if (p.eventType === 'DELETE') { setItens((l) => l.filter((x) => !(x.tipo === 'rol' && x.id === p.old.id))); return; }
        if (p.new?.room_id === roomId) chegou({ ...(p.new as Omit<Rolagem, 'tipo'>), tipo: 'rol' });
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [canal, roomId, userId]);

  async function enviar(body: string, para: string | null): Promise<boolean> {
    const { data, error } = await supabase.from('messages').insert({ room_id: roomId, body, to_user: para }).select(MSG_COLS).single();
    if (error) { setErro(errorText(error)); return false; }
    setErro('');
    setItens((l) => juntar(l, [{ ...(data as Omit<Mensagem, 'tipo'>), tipo: 'msg' }]));
    return true;
  }

  async function rolar(formula: string, label: string | null, privada: boolean): Promise<boolean> {
    const { data, error } = await supabase.rpc('roll_dice', { r: roomId, formula, label, priv: privada });
    if (error) { setErro(errorText(error)); return false; }
    setErro('');
    const it = { ...(data as Omit<Rolagem, 'tipo'>), tipo: 'rol' as const };
    setItens((l) => juntar(l, [it]));
    setUltimaRolagem(it);
    return true;
  }

  async function apagar(it: Item) {
    setItens((l) => l.filter((x) => !(x.tipo === it.tipo && x.id === it.id)));
    const { error } = await supabase.from(it.tipo === 'msg' ? 'messages' : 'rolls').delete().eq('id', it.id);
    if (error) { setErro(errorText(error)); carregar(); }
  }

  return {
    itens, erro, naoLidas, temMais, ultimaRolagem,
    recarregar: () => carregar(),
    maisAntigas: () => carregar(itens[0]?.created_at),
    enviar, rolar, apagar, limparErro: () => setErro(''),
  };
}

export type Chat = ReturnType<typeof useChat>;

/** "2d6+3 → [4, 3] +3" com sinais e rótulos de Esperança/Medo */
export function detalheDados(r: Pick<Rolagem, 'dice' | 'modifier'>): string {
  const nome: Record<string, string> = { hope: 'Esperança', fear: 'Medo' };
  const partes = r.dice.map((x, i) => {
    const sinal = (x.s ?? 1) < 0 ? '−' : i === 0 ? '' : '+';
    return `${sinal}${x.f}${x.k ? ` (${nome[x.k] ?? x.k})` : ''}`;
  });
  const mod = r.modifier ? (r.modifier > 0 ? ` +${r.modifier}` : ` −${-r.modifier}`) : '';
  return `[${partes.join(' ')}]${mod}`;
}
