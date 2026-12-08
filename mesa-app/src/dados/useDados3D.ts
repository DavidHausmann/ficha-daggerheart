import { useCallback, useEffect, useRef, useState } from 'react';
import type { Canal } from '../sala/canal';
import type { Palco } from './palco';

const PREF = 'mesa:dados3d';
const menosMovimento = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Dados 3D sobre o mapa. Anima cada rolagem nova que chega pelo Realtime (da mesa ou da ficha), com o `seed`
 * gravado no servidor; as faces são as do log. O Three.js só é baixado na primeira rolagem.
 * Desligável; começa desligado para quem pediu menos movimento ao sistema.
 */
export function useDados3D(canal: Canal) {
  const [ligado, setLigado] = useState(() => {
    const p = localStorage.getItem(PREF);
    return p === null ? !menosMovimento() : p === '1';
  });
  const host = useRef<HTMLDivElement | null>(null);
  const palco = useRef<Palco | null>(null);
  const carregando = useRef<Promise<Palco | null> | null>(null);
  const ligadoRef = useRef(ligado);
  ligadoRef.current = ligado;

  const obterPalco = useCallback(() => {
    if (palco.current) return Promise.resolve(palco.current);
    if (!carregando.current) {
      carregando.current = import('./palco').then(({ Palco }) => {
        if (!host.current) return null;
        palco.current = new Palco(host.current);
        return palco.current;
      }).catch((e) => { console.warn('[dados 3D] não carregou', e); carregando.current = null; return null; });
    }
    return carregando.current;
  }, []);

  useEffect(() => canal.on('pg:rolls', (p) => {
    if (p.eventType !== 'INSERT' || !ligadoRef.current || document.hidden) return;
    const row = p.new as { dice: { d: number; f: number; k?: string; x?: boolean }[]; seed: number | string };
    void Promise.all([obterPalco(), import('./motor')]).then(([pl, { pedidosDe }]) => {
      if (pl) pl.rolar(pedidosDe(row.dice), Number(row.seed) >>> 0);
    });
  }), [canal, obterPalco]);

  useEffect(() => () => { palco.current?.destruir(); palco.current = null; carregando.current = null; }, []);

  function alternar(v: boolean) {
    setLigado(v);
    localStorage.setItem(PREF, v ? '1' : '0');
    if (!v) { palco.current?.destruir(); palco.current = null; carregando.current = null; }
  }

  return { ligado, alternar, host };
}
