import { memo, useEffect, useRef, useState } from 'react';
import type { Canal } from '../sala/canal';
import { dist, type P } from './geo';
import { corDe, snap, textoDistancia, type MapRow } from './tipos';

/**
 * Sinais efêmeros (só pelo canal da sala, nada no banco): régua, ping e cursor.
 * Os de outras pessoas ficam num componente próprio, com estado próprio: chegam ~15 vezes por segundo
 * e não devem re-renderizar a mesa inteira.
 */

const INTERVALO = 66; // ~15 Hz
const FADE_REGUA = 2000;
const DURACAO_PING = 1500;
const CURSOR_SOME = 4000;

export interface MsgRegua { map_id: string; user: string; nome: string; pts: P[]; fim?: boolean }
export interface MsgPing { map_id: string; user: string; nome: string; x: number; y: number }
export interface MsgCursor { map_id: string; user: string; nome: string; x: number; y: number; fim?: boolean }

interface Escala { celPx: number; celM: number; unidade: string; w1: number }

// ───────────── desenho da régua ─────────────

interface PropsRegua extends Escala {
  pts: P[];
  cor: string;
  nome?: string;
  saindo: boolean;
}

/** Régua: trechos, distância de cada trecho (se houver mais de um) e o total na ponta. */
export const ReguaView = memo(function ReguaView({ pts, cor, nome, saindo, celPx, celM, unidade, w1 }: PropsRegua) {
  if (pts.length < 2) return null;
  const g = { size: celPx, cell: celM, unit: unidade };
  let total = 0;
  const trechos = pts.slice(1).map((q, i) => { const d = dist(pts[i], q); total += d; return { a: pts[i], b: q, d }; });
  const fim = pts[pts.length - 1];
  return (
    <g className={`regua${saindo ? ' saindo' : ''}`} style={{ '--cor': cor } as React.CSSProperties}>
      <polyline points={pts.map((q) => q.join(',')).join(' ')} fill="none" strokeWidth={3 * w1} strokeDasharray={`${10 * w1} ${6 * w1}`} />
      {pts.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={(i === 0 || i === pts.length - 1 ? 4 : 5) * w1} />)}
      {trechos.length > 1 && trechos.map((t, i) => (
        <text key={i} className="regua-trecho" x={(t.a[0] + t.b[0]) / 2} y={(t.a[1] + t.b[1]) / 2 - 6 * w1} fontSize={11 * w1} strokeWidth={3 * w1}>
          {textoDistancia(t.d, g)}
        </text>
      ))}
      <text className="regua-total" x={fim[0] + 10 * w1} y={fim[1] - 10 * w1} fontSize={15 * w1} strokeWidth={4 * w1}>
        {nome ? `${nome}: ` : ''}{textoDistancia(total, g)}
      </text>
    </g>
  );
});

// ───────────── régua local ─────────────

/** Régua do próprio usuário: aperta para começar, botão direito marca ponto de passagem, solta para terminar. */
export function useRegua(map: MapRow, canal: Canal, userId: string, nome: string) {
  const [r, setR] = useState<{ fixos: P[]; cursor: P; fim: boolean } | null>(null);
  const ultimo = useRef(0);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const encaixe = (p: P, ctrl: boolean): P => { const s = snap(map, 1, p[0], p[1], ctrl); return [s.x, s.y]; };
  const enviar = (pts: P[], fim: boolean, forcar: boolean) => {
    const agora = performance.now();
    if (!forcar && agora - ultimo.current < INTERVALO) return;
    ultimo.current = agora;
    canal.send('regua', { map_id: map.id, user: userId, nome, pts, fim } satisfies MsgRegua);
  };

  function down(p: P, e: { ctrlKey: boolean }) {
    clearTimeout(timer.current);
    const sp = encaixe(p, e.ctrlKey);
    setR({ fixos: [sp], cursor: sp, fim: false });
  }
  function move(p: P, e: { ctrlKey: boolean }) {
    if (!r || r.fim) return;
    const cursor = encaixe(p, e.ctrlKey);
    if (cursor[0] === r.cursor[0] && cursor[1] === r.cursor[1]) return;
    setR({ ...r, cursor });
    enviar([...r.fixos, cursor], false, false);
  }
  /** ponto de passagem no cursor atual */
  function ponto() {
    if (!r || r.fim) return;
    const ult = r.fixos[r.fixos.length - 1];
    if (dist(ult, r.cursor) < 0.5) return;
    const fixos = [...r.fixos, r.cursor];
    setR({ ...r, fixos });
    enviar([...fixos, r.cursor], false, true);
  }
  function up(p: P, e: { ctrlKey: boolean }) {
    if (!r || r.fim) return;
    const cursor = encaixe(p, e.ctrlKey);
    setR({ ...r, cursor, fim: true });
    enviar([...r.fixos, cursor], true, true);
    timer.current = window.setTimeout(() => setR(null), FADE_REGUA);
  }
  function cancelar() {
    if (r && !r.fim) enviar([], true, true);
    clearTimeout(timer.current);
    setR(null);
  }

  const pts = r ? [...r.fixos, r.cursor] : null;
  return { down, move, up, ponto, cancelar, pts, saindo: !!r?.fim, medindo: !!r && !r.fim };
}

// ───────────── sinais dos outros ─────────────

interface PropsSinais extends Escala {
  canal: Canal;
  mapId: string;
  /** ping feito por mim (mostrado aqui também); `k` muda a cada ping */
  pingLocal: { k: number; x: number; y: number } | null;
  meuNome: string;
  meuId: string;
}

type ReguaRemota = { nome: string; cor: string; pts: P[]; ate?: number };
type Ping = { k: string; x: number; y: number; nome: string; cor: string };
type Cursor = { x: number; y: number; nome: string; cor: string; ate: number };

export const Sinais = memo(function Sinais({ canal, mapId, pingLocal, meuNome, meuId, celPx, celM, unidade, w1 }: PropsSinais) {
  const [reguas, setReguas] = useState<Record<string, ReguaRemota>>({});
  const [pings, setPings] = useState<Ping[]>([]);
  const [cursores, setCursores] = useState<Record<string, Cursor>>({});
  const seq = useRef(0);

  const addPing = (x: number, y: number, nome: string, cor: string) => {
    const k = `${++seq.current}`;
    setPings((l) => [...l, { k, x, y, nome, cor }]);
    setTimeout(() => setPings((l) => l.filter((p) => p.k !== k)), DURACAO_PING + 100);
  };

  useEffect(() => {
    const offs = [
      canal.on('bc:regua', (m: MsgRegua) => {
        if (m.map_id !== mapId) return;
        setReguas((r) => {
          if (m.fim && m.pts.length < 2) { const n = { ...r }; delete n[m.user]; return n; }
          return { ...r, [m.user]: { nome: m.nome, cor: corDe(m.user), pts: m.pts, ate: m.fim ? Date.now() + FADE_REGUA : undefined } };
        });
      }),
      canal.on('bc:ping', (m: MsgPing) => { if (m.map_id === mapId) addPing(m.x, m.y, m.nome, corDe(m.user)); }),
      canal.on('bc:cursor', (m: MsgCursor) => {
        if (m.map_id !== mapId) return;
        setCursores((c) => {
          if (m.fim) { if (!c[m.user]) return c; const n = { ...c }; delete n[m.user]; return n; }
          return { ...c, [m.user]: { x: m.x, y: m.y, nome: m.nome, cor: corDe(m.user), ate: Date.now() + CURSOR_SOME } };
        });
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [canal, mapId]);

  useEffect(() => { if (pingLocal) addPing(pingLocal.x, pingLocal.y, meuNome, corDe(meuId)); }, [pingLocal]); // eslint-disable-line react-hooks/exhaustive-deps

  // réguas terminadas somem depois do fade; cursores sem notícia somem sozinhos
  const temPrazo = Object.values(reguas).some((r) => r.ate) || Object.keys(cursores).length > 0;
  useEffect(() => {
    if (!temPrazo) return;
    const t = setInterval(() => {
      const agora = Date.now();
      setReguas((r) => (Object.values(r).some((x) => x.ate && x.ate < agora) ? Object.fromEntries(Object.entries(r).filter(([, x]) => !x.ate || x.ate >= agora)) : r));
      setCursores((c) => (Object.values(c).some((x) => x.ate < agora) ? Object.fromEntries(Object.entries(c).filter(([, x]) => x.ate >= agora)) : c));
    }, 400);
    return () => clearInterval(t);
  }, [temPrazo]);

  const esc = { celPx, celM, unidade, w1 };
  const listaReguas = Object.entries(reguas);
  return (
    <>
      {listaReguas.length > 0 && (
        <svg className="camada-sinais" width={1} height={1} aria-hidden="true">
          {listaReguas.map(([id, r]) => <ReguaView key={id} pts={r.pts} cor={r.cor} nome={r.nome} saindo={!!r.ate} {...esc} />)}
        </svg>
      )}
      {pings.map((p) => (
        <div key={p.k} className="ping" style={{ left: p.x, top: p.y, '--cor': p.cor, '--t': `${70 * w1}px`, fontSize: 12 * w1 } as React.CSSProperties}
          role="img" aria-label={`Ping de ${p.nome}`}>
          <span className="ping-anel" /><span className="ping-anel atraso" />
          <span className="ping-nome">{p.nome}</span>
        </div>
      ))}
      {Object.entries(cursores).map(([id, c]) => (
        <div key={id} className="cursor-remoto" style={{ left: c.x, top: c.y, '--cor': c.cor, fontSize: 12 * w1 } as React.CSSProperties} aria-hidden="true">
          <svg width={18 * w1} height={18 * w1} viewBox="0 0 18 18"><path d="M1 1L16 7L9 9L7 16Z" /></svg>
          <span>{c.nome}</span>
        </div>
      ))}
    </>
  );
});
