import { useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../supabase';

export type Conn = 'conectando' | 'conectado' | 'reconectando' | 'desconectado';

/** Eventos efêmeros (Broadcast). O estado persistente vem do banco (Postgres Changes). */
/** 'nevoa-alterada' e 'paredes-alteradas' são enviados pelo próprio banco (gatilhos), não pelos clientes. */
/** 'regua', 'ping' e 'cursor' são sinais de mesa (~15 Hz no máximo); 'anotacoes-recarregar': o mestre ocultou um modelo. */
/** 'notas-recarregar': uma nota mudou de visibilidade (quem deixou de vê-la não recebe o UPDATE). */
export const BROADCASTS = ['sala-alterada', 'tokens-recarregar', 'arrasto', 'arrasto-fim', 'nevoa-alterada', 'paredes-alteradas', 'visao-alterada', 'personagens-alterados',
  'regua', 'ping', 'cursor', 'anotacoes-recarregar', 'notas-recarregar'] as const;
export type Broadcast = (typeof BROADCASTS)[number];

export interface Canal {
  conn: Conn;
  /** quem está com a sala aberta agora (Presence); informativo, não vale como controle de acesso */
  online: Set<string>;
  /** quem está com a ficha aberta e vinculada a esta sala (o Conector entra no canal com `ficha: true`) */
  fichas: Set<string>;
  send(event: Broadcast, payload: Record<string, unknown>): void;
  /** tipos: `pg:<tabela>` (mudança no banco) ou `bc:<evento>` (broadcast) */
  on(type: string, fn: (detail: any) => void): () => void;
}

/**
 * Um único canal privado por sala (`sala:<id>`): o servidor só deixa membros entrarem.
 * `onResync` roda quando a conexão volta, para recarregar o que pode ter mudado enquanto estava fora.
 */
export function useCanal(roomId: string, userId: string, onResync: () => void): Canal {
  const bus = useMemo(() => new EventTarget(), [roomId]);
  const chRef = useRef<RealtimeChannel | null>(null);
  const resync = useRef(onResync);
  resync.current = onResync;
  const [conn, setConn] = useState<Conn>('conectando');
  const [online, setOnline] = useState<Set<string>>(() => new Set());
  const [fichas, setFichas] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    let ever = false;
    const emit = (type: string, detail: unknown) => bus.dispatchEvent(new CustomEvent(type, { detail }));
    const ch = supabase.channel(`sala:${roomId}`, { config: { private: true, broadcast: { self: false }, presence: { key: userId } } });
    // a presença só é ligada se houver um ouvinte antes de assinar
    ch.on('presence', { event: 'sync' }, () => {
      const st = ch.presenceState<{ ficha?: boolean }>();
      const ids = Object.keys(st);
      // a mesa e a ficha da mesma pessoa entram com a mesma chave; "online" = com a mesa aberta
      setOnline(new Set(ids.filter((k) => st[k].some((m) => !m.ficha))));
      setFichas(new Set(ids.filter((k) => st[k].some((m) => m.ficha))));
    });
    const filter = `room_id=eq.${roomId}`;
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'room_members', filter }, (p) => emit('pg:room_members', p));
    for (const table of ['maps', 'tokens', 'walls', 'doors', 'lights', 'drawings', 'templates', 'notes', 'messages', 'rolls', 'room_characters', 'character_snapshots', 'sheet_events']) {
      ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter }, (p) => emit(`pg:${table}`, p));
      ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter }, (p) => emit(`pg:${table}`, p));
      // DELETE não passa por filtro (só a chave chega); quem não tem o id localmente ignora.
      ch.on('postgres_changes', { event: 'DELETE', schema: 'public', table }, (p) => emit(`pg:${table}`, p));
    }
    for (const ev of BROADCASTS) ch.on('broadcast', { event: ev }, (m) => emit(`bc:${ev}`, m.payload));
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        if (ever) resync.current();
        ever = true;
        setConn('conectado');
        ch.track({ desde: new Date().toISOString() });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setConn('reconectando');
      else if (status === 'CLOSED') { setConn('desconectado'); setOnline(new Set()); setFichas(new Set()); }
    });
    chRef.current = ch;
    const offline = () => setConn('desconectado');
    const online = () => setConn(ch.state === 'joined' ? 'conectado' : 'reconectando');
    addEventListener('offline', offline);
    addEventListener('online', online);
    return () => {
      chRef.current = null;
      removeEventListener('offline', offline);
      removeEventListener('online', online);
      supabase.removeChannel(ch);
    };
  }, [roomId, userId, bus]);

  return useMemo<Canal>(() => ({
    conn,
    online,
    fichas,
    send(event, payload) { chRef.current?.send({ type: 'broadcast', event, payload }); },
    on(type, fn) {
      const h = (e: Event) => fn((e as CustomEvent).detail);
      bus.addEventListener(type, h);
      return () => bus.removeEventListener(type, h);
    },
  }), [conn, online, fichas, bus]);
}
