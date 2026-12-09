import { useEffect, useMemo, useRef } from 'react';

/**
 * Agrupa chamadas em rajada: a função roda uma vez ao fim de `ms` sem novos pedidos,
 * mas nunca espera mais que `maxMs` desde o primeiro pedido (para a tela não ficar parada numa sequência longa).
 * Usado nos avisos do banco (névoa, visão, tokens), que chegam em rajadas quando o mestre pinta ou move.
 */
export function useAgrupado(fn: () => void, ms = 150, maxMs = 600): () => void {
  const ref = useRef(fn);
  ref.current = fn;
  const estado = useRef<{ t: number; primeiro: number }>({ t: 0, primeiro: 0 });
  useEffect(() => () => window.clearTimeout(estado.current.t), []);
  return useMemo(() => () => {
    const e = estado.current;
    const agora = performance.now();
    if (!e.t) e.primeiro = agora;
    window.clearTimeout(e.t);
    const espera = Math.max(0, Math.min(ms, maxMs - (agora - e.primeiro)));
    e.t = window.setTimeout(() => { e.t = 0; ref.current(); }, espera);
  }, [ms, maxMs]);
}
