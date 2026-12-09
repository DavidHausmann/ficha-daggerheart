import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText, supabase } from '../supabase';
import type { MapRow } from './tipos';

/** GeoJSON vindo de my_vision() (Polygon, MultiPolygon ou GeometryCollection vazia). */
type Geo = { type: string; coordinates?: unknown; geometries?: Geo[] } | null | undefined;

export interface Visao {
  /** o mapa está no escuro (só faz diferença para jogadores) */
  escuro: boolean;
  versao: number;
  /** caminho SVG (regra evenodd) do que o jogador enxerga agora */
  atual: string;
  erro: string;
  recarregar: () => void;
}

function aneis(g: Geo, out: number[][][]) {
  if (!g) return;
  if (g.type === 'Polygon') for (const r of g.coordinates as number[][][]) out.push(r);
  else if (g.type === 'MultiPolygon') for (const p of g.coordinates as number[][][][]) for (const r of p) out.push(r);
  else if (g.type === 'GeometryCollection') for (const x of g.geometries ?? []) aneis(x, out);
}

export function caminhoSvg(g: Geo): string {
  const rs: number[][][] = [];
  aneis(g, rs);
  return rs.map((r) => 'M' + r.map(([x, y]) => `${x} ${y}`).join('L') + 'Z').join('');
}

/**
 * Visão do jogador no escuro. O servidor calcula (linha de visão contra paredes e portas fechadas, luzes,
 * visão no escuro de cada token dele) e só entrega a região dele; aqui ela vira uma camada escura por cima do mapa.
 */
export function useVisao(map: MapRow | null, isGm: boolean): Visao {
  const [estado, setEstado] = useState({ escuro: false, versao: 0, atual: '' });
  const [erro, setErro] = useState('');
  const mapRef = useRef(map);
  mapRef.current = map;
  const pedido = useRef(0);
  // jogador: acompanha a versão também sem escuridão (a luz pode abrir a névoa e mudar os tiles liberados)
  const ativo = !!map?.ready && !isGm;

  const recarregar = useCallback(async () => {
    const m = mapRef.current;
    const n = ++pedido.current;
    if (!m || !m.ready || isGm) { setEstado({ escuro: false, versao: 0, atual: '' }); return; }
    const { data, error } = await supabase.rpc('my_vision', { m: m.id });
    if (n !== pedido.current) return;          // chegou uma resposta mais nova
    if (error) { setErro(errorText(error)); return; }
    const v = data as { dark: boolean; version?: number; current?: Geo };
    setErro('');
    setEstado({ escuro: v.dark, versao: v.version ?? 0, atual: v.dark ? caminhoSvg(v.current) : '' });
  }, [isGm]);

  useEffect(() => { recarregar(); }, [map?.id, ativo, recarregar]);

  return { ...estado, erro, recarregar };
}
