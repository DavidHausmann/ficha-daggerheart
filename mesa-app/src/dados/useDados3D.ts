import { useCallback, useEffect, useRef, useState } from 'react';
import type { Canal } from '../sala/canal';
import type { Palco } from './palco';

const PREF = 'mesa:dados3d';
/** rolagem recebida com a aba escondida só toca ao voltar se tiver chegado há menos que isto */
const PENDENTE_MAX_MS = 8000;
interface LinhaDados { dice: { d: number; f: number; k?: string; x?: boolean }[]; seed: number | string }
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

  /** Carrega o palco sob demanda. Nunca guarda falha: se o host não existir ainda ou o WebGL falhar, tenta de novo na próxima rolagem. */
  const obterPalco = useCallback(() => {
    if (palco.current) return Promise.resolve(palco.current);
    if (!carregando.current) {
      const p: Promise<Palco | null> = import('./palco').then(({ Palco }) => {
        if (!host.current) return null;
        palco.current = new Palco(host.current);
        return palco.current;
      }).catch((e) => { console.warn('[dados 3D] não carregou', e); return null; })
        .then((r) => { if (carregando.current === p) carregando.current = null; return r; });
      carregando.current = p;
    }
    return carregando.current;
  }, []);

  const tocar = useCallback((dice: LinhaDados['dice'], seed: number | string) => {
    void Promise.all([obterPalco(), import('./motor')]).then(([pl, { pedidosDe }]) => {
      if (pl && !document.hidden) pl.rolar(pedidosDe(dice), Number(seed) >>> 0);
    }).catch((e) => console.warn('[dados 3D]', e));
  }, [obterPalco]);

  // rolagem que chegou com a aba escondida: só a mais recente fica guardada e toca ao voltar, se ainda for recente
  const pendente = useRef<{ row: LinhaDados; em: number } | null>(null);

  useEffect(() => canal.on('pg:rolls', (p) => {
    if (p.eventType !== 'INSERT' || !ligadoRef.current) return;
    const row = p.new as LinhaDados;
    if (document.hidden) { pendente.current = { row, em: Date.now() }; return; }
    pendente.current = null;
    tocar(row.dice, row.seed);
  }), [canal, tocar]);

  useEffect(() => {
    const ao = () => {
      if (document.hidden) return;
      const pe = pendente.current;
      pendente.current = null;
      if (pe && ligadoRef.current && Date.now() - pe.em < PENDENTE_MAX_MS) tocar(pe.row.dice, pe.row.seed);
    };
    document.addEventListener('visibilitychange', ao);
    return () => document.removeEventListener('visibilitychange', ao);
  }, [tocar]);

  useEffect(() => () => { palco.current?.destruir(); palco.current = null; carregando.current = null; }, []);

  function alternar(v: boolean) {
    setLigado(v);
    localStorage.setItem(PREF, v ? '1' : '0');
    if (!v) { palco.current?.destruir(); palco.current = null; carregando.current = null; pendente.current = null; }
  }

  return { ligado, alternar, host };
}
