import { memo, useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { TileStore } from './tiles';
import { iniciais as iniciaisDe, setorSvg, type Light, type MapRow, type Token } from './tipos';
import type { Door, Wall } from './geo';

/**
 * Camadas do mapa em componentes memoizados: só recalculam quando as PRÓPRIAS props mudam,
 * então arrastar um token (local ou de outro participante) ou mover a câmera não refaz
 * tiles, grade, paredes, escuridão nem luzes. Props são primitivos ou listas estáveis.
 */

/** Função de identidade estável que sempre chama a versão mais recente (mantém o memo dos filhos efetivo). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useEstavel<A extends any[], R>(fn: (...a: A) => R): (...a: A) => R {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback((...a: A) => ref.current(...a), []);
}

/**
 * Igual a `useTiles`, mas devolve também um contador que sobe a cada tile novo/renovado,
 * para a camada de tiles (memoizada) saber quando precisa reler o `TileStore` mutável.
 */
export function useTilesVersao(map: MapRow | null): { tiles: TileStore | null; versao: number } {
  const [versao, force] = useReducer((x: number) => x + 1, 0);
  const id = map?.ready ? map.id : null;
  const [store, setStore] = useState<TileStore | null>(null);
  // criado dentro do efeito: a limpeza descarta exatamente a instância que ele criou
  useEffect(() => {
    if (!map || !id) { setStore(null); return; }
    const s = new TileStore(map, force);
    setStore(s);
    return () => s.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return { tiles: store, versao };
}

// ───────────── tiles ─────────────

interface PropsTiles {
  tiles: TileStore;
  /** muda quando o TileStore recebe tile novo */
  versao: number;
  largura: number;
  altura: number;
  tamTile: number;
  level: number;
  /** faixa de tiles (inclusiva); `todos` ignora a faixa e usa o nível inteiro */
  todos: boolean;
  x0: number; y0: number; x1: number; y1: number;
  /** sobra de 1px de tela entre tiles (esconde a costura) */
  sobra: number;
}

export const CamadaTiles = memo(function CamadaTiles({ tiles, largura, altura, tamTile, level, todos, x0, y0, x1, y1, sobra }: PropsTiles) {
  const T = tamTile * 2 ** level;
  const cols = Math.ceil(largura / T), rows = Math.ceil(altura / T);
  if (todos) { x0 = 0; y0 = 0; x1 = cols - 1; y1 = rows - 1; }
  const out = [];
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
    const src = tiles.get(level, tx, ty);
    if (!src) continue;
    out.push(<img key={`${level}/${tx}_${ty}`} src={src} alt="" draggable={false} className="tile"
      style={{ left: tx * T, top: ty * T, width: Math.min(T, largura - tx * T) + sobra, height: Math.min(T, altura - ty * T) + sobra }} />);
  }
  return <>{out}</>;
});

// ───────────── grade ─────────────

interface PropsGrade {
  mapId: string; largura: number; altura: number;
  tam: number; offsetX: number; offsetY: number; cor: string; opacidade: number;
  /** espessura do traço já calculada (max(1/escala, tam/200)) */
  traco: number;
}

export const Grade = memo(function Grade({ mapId, largura, altura, tam, offsetX, offsetY, cor, opacidade, traco }: PropsGrade) {
  return (
    <svg className="grade" width={largura} height={altura} aria-hidden="true">
      <defs>
        <pattern id={`g-${mapId}`} width={tam} height={tam} patternUnits="userSpaceOnUse" x={offsetX} y={offsetY}>
          <path d={`M ${tam} 0 L 0 0 0 ${tam}`} fill="none" stroke={cor} strokeOpacity={opacidade} strokeWidth={traco} />
        </pattern>
      </defs>
      <rect width={largura} height={altura} fill={`url(#g-${mapId})`} />
    </svg>
  );
});

// ───────────── escuridão (jogador) ─────────────

export const Escuridao = memo(function Escuridao({ largura, altura, atual }: { largura: number; altura: number; atual: string }) {
  return (
    // escuro: fora da visão atual o mapa (já recortado no servidor ao que foi explorado) fica apagado
    <svg className="escuridao" width={largura} height={altura} aria-hidden="true">
      <path d={`M0 0H${largura}V${altura}H0Z${atual}`} fillRule="evenodd" />
    </svg>
  );
});

// ───────────── alcance das luzes (mestre) ─────────────

interface PropsAlcances {
  largura: number; altura: number;
  lights: Light[]; tokens: Token[];
  luzLocal: { id: string; x: number; y: number } | null;
  celula: number; escuro: boolean;
  /** 1 / escala */
  w1: number;
}

export const Alcances = memo(function Alcances({ largura, altura, lights, tokens, luzLocal, celula, escuro, w1 }: PropsAlcances) {
  if (!(escuro || lights.length > 0 || tokens.some((t) => t.light > 0))) return null;
  return (
    <svg className="alcances" width={largura} height={altura} aria-hidden="true">
      {lights.map((l) => {
        const p = luzLocal?.id === l.id ? luzLocal : l;
        return <path key={l.id} className={l.enabled ? 'alcance-luz' : 'alcance-luz apagada'} d={setorSvg(p.x, p.y, l.radius * celula, l.angle, l.direction)}
          style={{ '--cor': l.color } as React.CSSProperties} strokeWidth={2 * w1} strokeDasharray={`${8 * w1} ${6 * w1}`} />;
      })}
      {tokens.filter((t) => t.light > 0).map((t) => (
        <path key={t.id} className="alcance-luz" d={setorSvg(t.x, t.y, t.light * celula, t.light_angle, t.light_dir)}
          style={{ '--cor': '#ffd27a' } as React.CSSProperties} strokeWidth={2 * w1} strokeDasharray={`${8 * w1} ${6 * w1}`} />
      ))}
    </svg>
  );
});

// ───────────── paredes e portas (conteúdo do svg.camada-paredes) ─────────────

export const Paredes = memo(function Paredes({ walls, selId, w1 }: { walls: Wall[]; selId: string | null; w1: number }) {
  return (
    <>
      {walls.map((w) => {
        const cls = ['parede', !w.blocks_move && 'sem-mov', !w.blocks_light && 'sem-luz', selId === w.id && 'sel'].filter(Boolean).join(' ');
        const pts = w.points.map((q) => q.join(',')).join(' ');
        const linha = w.closed
          ? <polygon className={`${cls}${w.filled ? ' cheia' : ''}`} points={pts} strokeWidth={3 * w1} />
          : <polyline className={cls} points={pts} fill="none" strokeWidth={3 * w1} />;
        // parede visível para os jogadores: um fio claro por cima marca isso para o mestre
        return (
          <g key={w.id}>
            {linha}
            {w.visible && (w.closed
              ? <polygon className="parede-marca-visivel" points={pts} fill="none" strokeWidth={1 * w1} />
              : <polyline className="parede-marca-visivel" points={pts} fill="none" strokeWidth={1 * w1} />)}
          </g>
        );
      })}
    </>
  );
});

/** Jogador: só as paredes que o mestre marcou como visíveis (linha fina, sem as cores de edição). */
export const ParedesVisiveis = memo(function ParedesVisiveis({ walls, w1 }: { walls: Wall[]; w1: number }) {
  return (
    <>
      {walls.filter((w) => w.visible).map((w) => {
        const pts = w.points.map((q) => q.join(',')).join(' ');
        return w.closed
          ? <polygon key={w.id} className={`parede-jogador${w.filled ? ' cheia' : ''}`} points={pts} strokeWidth={2 * w1} />
          : <polyline key={w.id} className="parede-jogador" points={pts} fill="none" strokeWidth={2 * w1} />;
      })}
    </>
  );
});

export const PortasLinha = memo(function PortasLinha({ doors, selId, w1 }: { doors: Door[]; selId: string | null; w1: number }) {
  return (
    <>
      {doors.map((d) => (
        <line key={d.id} className={`porta ${d.open ? 'aberta' : 'fechada'}${selId === d.id ? ' sel' : ''}`}
          x1={d.points[0][0]} y1={d.points[0][1]} x2={d.points[1][0]} y2={d.points[1][1]}
          strokeWidth={(d.open ? 3 : 6) * w1} strokeDasharray={d.open ? `${6 * w1} ${5 * w1}` : undefined} />
      ))}
    </>
  );
});

interface PropsBotoesPortas {
  doors: Door[]; isGm: boolean; desabilitado: boolean; esc: number;
  onToggle: (d: Door) => void;
}

export const BotoesPortas = memo(function BotoesPortas({ doors, isGm, desabilitado, esc, onToggle }: PropsBotoesPortas) {
  return (
    <>
      {doors.map((d) => {
        const mx = (d.points[0][0] + d.points[1][0]) / 2, my = (d.points[0][1] + d.points[1][1]) / 2;
        const tam = 22 / esc;
        return (
          <button key={d.id} type="button" className={`porta-botao ${d.open ? 'aberta' : 'fechada'}`} disabled={desabilitado}
            aria-label={`Porta ${d.open ? 'aberta' : 'fechada'}${isGm ? ' — clique para ' + (d.open ? 'fechar' : 'abrir') : ''}`}
            style={{ left: mx - tam / 2, top: my - tam / 2, width: tam, height: tam, fontSize: tam * 0.6 }}
            data-porta={d.id}
            // botão direito passa adiante (menu de contexto da porta)
            onPointerDown={(e) => { if (e.button === 0) e.stopPropagation(); }}
            onClick={(e) => { e.stopPropagation(); if (isGm) onToggle(d); }}>
            {d.open ? '◫' : '▮'}
          </button>
        );
      })}
    </>
  );
});

// ───────────── ícones das luzes (mestre) ─────────────

interface PropsLuzes {
  lights: Light[];
  luzLocal: { id: string; x: number; y: number } | null;
  selId: string | null;
  esc: number;
  onDown: (e: React.PointerEvent, l: Light) => void;
  onMove: (e: React.PointerEvent, l: Light) => void;
  onUp: (e: React.PointerEvent, l: Light) => void;
  onCancel: () => void;
}

export const Luzes = memo(function Luzes({ lights, luzLocal, selId, esc, onDown, onMove, onUp, onCancel }: PropsLuzes) {
  return (
    <>
      {lights.map((l) => {
        const p = luzLocal?.id === l.id ? luzLocal : l;
        const tam = 26 / esc;
        const s = selId === l.id;
        return (
          <div key={l.id} data-luz={l.id} role="button" tabIndex={-1} className={`luz-icone${l.enabled ? '' : ' apagada'}${s ? ' sel' : ''}`}
            aria-label={`Luz ${l.angle >= 360 ? 'radial' : 'focal'} de ${l.radius} células${l.enabled ? '' : ' (apagada)'}`}
            style={{ left: p.x - tam / 2, top: p.y - tam / 2, width: tam, height: tam, fontSize: tam * 0.62, '--cor': l.color } as React.CSSProperties}
            onPointerDown={(e) => onDown(e, l)} onPointerMove={(e) => onMove(e, l)} onPointerUp={(e) => onUp(e, l)}
            onPointerCancel={onCancel}>
            ✹
          </div>
        );
      })}
    </>
  );
});

// ───────────── token ─────────────

interface PropsToken {
  t: Token;
  /** posição exibida (arrasto local/remoto ou a gravada) */
  x: number; y: number;
  /** diâmetro em px do mapa */
  d: number;
  img?: string;
  meu: boolean;
  selecionado: boolean;
  movel: boolean;
  arrastando: boolean;
  /** escala da câmera (bordas, nome e barras ficam do mesmo tamanho na tela) */
  esc: number;
  /** montado sobre uma montaria (desenhado em cima dela, um pouco menor) */
  montado: boolean;
  /** URLs das imagens dos anexos, na ordem de `t.anexos`, separadas por \n (texto: mantém o memo) */
  anexosUrls?: string;
  /** barras do HUD (só quando o token está ligado a um personagem visível) */
  pvMax?: number; pvAtual?: number; estMax?: number; estAtual?: number;
  onDown: (e: React.PointerEvent, t: Token) => void;
  onMove: (e: React.PointerEvent, t: Token) => void;
  onUp: (e: React.PointerEvent, t: Token) => void;
  onCancel: () => void;
}

/** Token: re-renderiza só quando algo dele muda (todos os campos de Token são primitivos → comparação rasa). */
export const TokenView = memo(function TokenView({ t, x, y, d, img, meu, selecionado, movel, arrastando, esc, montado, anexosUrls, pvMax, pvAtual, estMax, estAtual, onDown, onMove, onUp, onCancel }: PropsToken) {
  const kind = t.kind ?? 'personagem';
  const cls = ['token', `token-${kind}`, t.hidden && 'oculto', selecionado && 'selecionado', meu && 'meu', movel && !t.pinned && 'movel', arrastando && 'arrastando',
    t.pinned && 'fixado', montado && 'montado'].filter(Boolean).join(' ');
  // rotação só na arte (nome, barras e anel continuam retos)
  const giro = t.rotation ? { transform: `rotate(${t.rotation}deg)` } : undefined;
  const anexos = t.anexos ?? [];
  const equip = anexos.length ? `; equipamentos: ${anexos.map((a) => a.nome).join(', ')}` : '';
  return (
    <div className={cls} role="button" aria-pressed={selecionado} data-token={t.id}
      aria-label={`${t.name}${kind === 'prop' ? ' (objeto)' : kind === 'montaria' ? ' (montaria)' : ''}${t.pinned ? ' (fixado)' : ''}${montado ? ' (montado)' : ''}${t.hidden ? ' (oculto)' : ''}${meu ? ' (seu)' : ''}${equip}`}
      style={{ left: x - d / 2, top: y - d / 2, width: d, height: d, '--cor': t.color, '--borda': `${Math.max(2 / esc, d * 0.05)}px` } as React.CSSProperties}
      onPointerDown={(e) => onDown(e, t)} onPointerMove={(e) => onMove(e, t)}
      onPointerUp={(e) => onUp(e, t)} onPointerCancel={onCancel}>
      {img ? <img src={img} alt="" draggable={false} style={giro} /> : <span style={{ fontSize: d * 0.36, ...giro }}>{iniciaisDe(t.name)}</span>}
      {t.pinned && (
        <span className="token-pino" style={{ width: 16 / esc, height: 16 / esc }} title="Fixado: não se move">
          <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 3h6l-1 6 3 3H7l3-3z" /><path d="M12 12v9" />
          </svg>
        </span>
      )}
      {anexos.length > 0 && <Anexos anexos={anexos} urls={anexosUrls} d={d} esc={esc} />}
      <span className="token-nome" style={{ fontSize: 12 / esc, top: d + 3 / esc }}>{t.name}</span>
      {pvMax !== undefined && <BarrasToken pvMax={pvMax} pvAtual={pvAtual!} estMax={estMax!} estAtual={estAtual!} d={d} esc={esc} />}
    </div>
  );
}, (a, b) => {
  for (const k of Object.keys(a) as (keyof PropsToken)[]) {
    if (k === 't') { if (a.t !== b.t && !mesmoToken(a.t, b.t)) return false; }
    else if (a[k] !== b[k]) return false;
  }
  return true;
});

function mesmoToken(a: Token, b: Token) {
  for (const k of Object.keys(a) as (keyof Token)[]) {
    if (a[k] === b[k]) continue;
    // anexos é uma lista (jsonb): cada recarga traz um array novo com o mesmo conteúdo
    if (k === 'anexos' && JSON.stringify(a.anexos) === JSON.stringify(b.anexos)) continue;
    return false;
  }
  return true;
}

/** Equipamentos anexados: ícones pequenos em arco no lado esquerdo do token (imagem ou a inicial). */
function Anexos({ anexos, urls, d, esc }: { anexos: Token['anexos']; urls?: string; d: number; esc: number }) {
  const lista = urls ? urls.split('\n') : [];
  const tam = Math.max(10 / esc, Math.min(20 / esc, d * 0.3));
  const r = d / 2;
  const passo = 24;
  const ini = 180 - ((anexos.length - 1) * passo) / 2;
  return (
    <>
      {anexos.map((a, i) => {
        const ang = ((ini + i * passo) * Math.PI) / 180;
        const url = lista[i] || undefined;
        return (
          <span key={i} className="token-anexo" title={a.nome} aria-hidden="true"
            style={{ width: tam, height: tam, left: r + r * Math.cos(ang) - tam / 2, top: r + r * Math.sin(ang) - tam / 2, fontSize: tam * 0.55 }}>
            {url ? <img src={url} alt="" draggable={false} /> : (a.nome.trim()[0] ?? '?').toUpperCase()}
          </span>
        );
      })}
    </>
  );
}

// ───────────── notas fixadas no mapa ─────────────

export interface NotaPino { id: string; x: number; y: number; title: string; visibility: string }

interface PropsNotas {
  notas: NotaPino[];
  esc: number;
  onAbrir: (id: string) => void;
}

/** Alfinetes das notas fixadas no mapa (clique abre a nota no painel Notas). */
export const NotasMapa = memo(function NotasMapa({ notas, esc, onAbrir }: PropsNotas) {
  const tam = 24 / esc;
  return (
    <>
      {notas.map((n) => (
        <button key={n.id} type="button" data-nota={n.id} className={`nota-pino vis-${n.visibility}`}
          aria-label={`Nota: ${n.title}`} title={n.title}
          style={{ left: n.x - tam / 2, top: n.y - tam, width: tam, height: tam, fontSize: tam * 0.6 }}
          onPointerDown={(e) => { if (e.button === 0) e.stopPropagation(); }}
          onClick={(e) => { e.stopPropagation(); onAbrir(n.id); }}>
          <svg viewBox="0 0 24 24" width="100%" height="100%" fill="currentColor" stroke="#1a1622" strokeWidth="1.5" aria-hidden="true">
            <path d="M5 3h14v14l-4 4H5z" /><path d="M15 21v-4h4" fill="none" />
          </svg>
        </button>
      ))}
    </>
  );
});

/** PV restantes e Estresse marcado, finos, acima do token ligado a um personagem. */
function BarrasToken({ pvMax, pvAtual, estMax, estAtual, d, esc }: { pvMax: number; pvAtual: number; estMax: number; estAtual: number; d: number; esc: number }) {
  const pvRest = Math.max(0, pvMax - pvAtual);
  const h = Math.max(3 / esc, d * 0.06);
  const fr = (a: number, b: number) => `${b > 0 ? Math.min(100, Math.max(0, (a / b) * 100)) : 0}%`;
  return (
    <span className="token-barras" style={{ top: -h * 2.6, height: h * 2 + 1 / esc, gap: 1 / esc }}
      aria-label={`PV ${pvRest} de ${pvMax}; Estresse ${estAtual} de ${estMax}`} role="img">
      <span className="barra barra-pv"><span style={{ width: fr(pvRest, pvMax) }} /></span>
      <span className="barra barra-estresse"><span style={{ width: fr(estAtual, estMax) }} /></span>
    </span>
  );
}
