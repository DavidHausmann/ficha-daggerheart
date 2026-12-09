import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Snapshot } from '../conector/regras';
import type { Canal } from '../sala/canal';
import { gridOf, snap, tokenDiameter, type Light, type MapRow, type Token } from './tipos';
import { useTokenImages } from './tiles';
import { Alcances, BotoesPortas, CamadaTiles, Escuridao, Grade, Luzes, Paredes, PortasLinha, TokenView, useEstavel, useTilesVersao } from './camadas';
import { distPointSeg, segments, stopPoint, type Door, type P, type Wall } from './geo';
import { FERRAMENTAS, useDesenho, type Ferramenta, type NovaParede } from './desenho';
import { BarraNevoa, usePincelNevoa, type OpcoesNevoa } from './ferramentaNevoa';
import { ESCALA } from './nevoa';
import type { Nevoa } from './useNevoa';
import type { Visao } from './useVisao';

export type Sel = { kind: 'token' | 'wall' | 'door' | 'light'; id: string } | null;

interface Props {
  map: MapRow;
  tokens: Token[];
  walls: Wall[];
  doors: Door[];
  /** luzes do mapa (só o mestre recebe) */
  lights: Light[];
  userId: string;
  isGm: boolean;
  sel: Sel;
  onSelect: (sel: Sel) => void;
  /** grava a posição (servidor valida) e devolve a posição aplicada */
  onMove: (id: string, x: number, y: number) => Promise<{ x: number; y: number } | null>;
  onWall: (w: NovaParede) => void;
  onDoor: (pts: [P, P]) => void;
  onToggleDoor: (d: Door) => void;
  onDeleteSel: () => void;
  canal: Canal;
  nevoa: Nevoa;
  visao: Visao;
  onLight: (x: number, y: number) => void;
  onMoveLight: (id: string, x: number, y: number) => void;
  /** snapshot visível de cada personagem vinculado (id do vínculo → snapshot), para as barras nos tokens */
  snaps?: Map<string, Snapshot>;
  /** centro da tela em coordenadas do mapa (onde novos tokens aparecem) */
  centerRef: React.MutableRefObject<{ x: number; y: number }>;
}

type View = { x: number; y: number; s: number };
type Remoto = { x: number; y: number; fim?: number };
const ESCALA_MAX = 6;
const capturar = (el: Element, id: number) => { try { el.setPointerCapture(id); } catch { /* ponteiro já liberado */ } };

export function Mesa(props: Props) {
  const { map, tokens, walls, doors, lights, userId, isGm, sel, onSelect, onMove, canal, centerRef, visao } = props;
  const vpRef = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState({ w: 0, h: 0 });
  // `view` = última câmera confirmada no React (escala, faixa de tiles, rótulo de zoom);
  // `viewRef` = câmera ao vivo (pan/zoom em andamento) — é ela que vale para toWorld e para o transform do mundo.
  const [view, setView] = useState<View>({ x: 0, y: 0, s: 1 });
  const viewRef = useRef<View>(view);
  const mundoRef = useRef<HTMLDivElement>(null);
  const { tiles, versao: versaoTiles } = useTilesVersao(map);
  const grid = gridOf(map);
  const images = useTokenImages(tokens.flatMap((t) => (t.image_path ? [t.image_path] : [])));
  const [tool, setTool] = useState<Ferramenta>('selecionar');
  const ferramenta = isGm ? tool : 'selecionar';
  const desenho = useDesenho({ map, walls, doors, tool: ferramenta, escala: view.s, onWall: props.onWall, onDoor: props.onDoor });
  const nevoa = props.nevoa;
  const [opNevoa, setOpNevoa] = useState<OpcoesNevoa>({ revelar: true, forma: 'pincel', raio: gridOf(map).size * 1.5, dureza: 0.5 });
  const pincel = usePincelNevoa(nevoa, opNevoa, view.s);
  const emNevoa = ferramenta === 'nevoa';

  // máscara do mestre sobre o mapa (escurece o que os jogadores não veem)
  const camadaNevoa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = camadaNevoa.current, c = nevoa.mascara?.canvas;
    if (!el || !c) return;
    el.appendChild(c);
    return () => { if (c.parentNode === el) el.removeChild(c); };
  }, [nevoa.mascara]);

  // jogador: a névoa mudou → pede de novo a lista de tiles liberados
  const versaoVista = useRef(nevoa.versao);
  useEffect(() => {
    if (versaoVista.current === nevoa.versao) return;
    versaoVista.current = nevoa.versao;
    if (!isGm) tiles?.renovar();
  }, [nevoa.versao, isGm, tiles]);

  // jogador no escuro: a visão mudou → tiles da borda são recortados de novo no servidor
  const chaveVisao = `${visao.escuro}/${visao.versao}`;
  const visaoVista = useRef(chaveVisao);
  useEffect(() => {
    if (visaoVista.current === chaveVisao) return;
    visaoVista.current = chaveVisao;
    if (!isGm) tiles?.renovar();
  }, [chaveVisao, isGm, tiles]);
  // no escuro, a posição durante o arrasto não é transmitida (o servidor decide quem vê o token)
  const transmiteArrasto = (x: number, y: number) => !map.darkness && nevoa.revelado(x, y);
  const espaco = useRef(false);

  // tamanho da área visível
  useLayoutEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setVp({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const vpDim = useRef(vp);
  vpDim.current = vp;

  // ───────────── câmera: transform direto no DOM, estado do React só ao confirmar ─────────────
  const quadro = useRef(0);
  const querCommit = useRef(false);
  const timerPan = useRef(0);
  const atualizaCentro = useCallback(() => {
    const v = viewRef.current, d = vpDim.current;
    centerRef.current = { x: (d.w / 2 - v.x) / v.s, y: (d.h / 2 - v.y) / v.s };
  }, [centerRef]);
  const aplicar = useCallback(() => {
    const v = viewRef.current;
    if (mundoRef.current) mundoRef.current.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`;
    atualizaCentro();
  }, [atualizaCentro]);
  /** confirma a câmera ao vivo no estado do React (só re-renderiza se algo mudou) */
  const confirmar = useCallback(() => {
    setView((o) => { const v = viewRef.current; return o.x === v.x && o.y === v.y && o.s === v.s ? o : v; });
  }, []);
  /** nova câmera: o transform vai no próximo quadro; `commitar` também confirma no estado nesse quadro (zoom) */
  const definirView = useCallback((v: View, commitar: boolean) => {
    viewRef.current = v;
    atualizaCentro();
    if (commitar) querCommit.current = true;
    if (quadro.current) return;
    quadro.current = requestAnimationFrame(() => {
      quadro.current = 0;
      aplicar();
      if (querCommit.current) {
        querCommit.current = false;
        if (timerPan.current) { clearTimeout(timerPan.current); timerPan.current = 0; }
        confirmar();
      }
    });
  }, [aplicar, atualizaCentro, confirmar]);
  /** pan: não re-renderiza por movimento; confirma no máximo a cada ~150 ms (para os tiles novos aparecerem) e ao soltar */
  const confirmarPan = useCallback((agora: boolean) => {
    if (agora) {
      if (timerPan.current) { clearTimeout(timerPan.current); timerPan.current = 0; }
      confirmar();
    } else if (!timerPan.current) {
      timerPan.current = window.setTimeout(() => { timerPan.current = 0; confirmar(); }, 150);
    }
  }, [confirmar]);
  useEffect(() => () => { cancelAnimationFrame(quadro.current); clearTimeout(timerPan.current); }, []);
  // todo render reaplica a câmera ao vivo (o transform não vai no style do React, para um render no meio do pan não o desfazer)
  useLayoutEffect(() => { aplicar(); });

  const escalaMin = vp.w && vp.h ? Math.min(vp.w / map.width, vp.h / map.height) * 0.25 : 0.01;
  const fit = useCallback(() => {
    if (!vp.w || !vp.h) return; // sem altura (página oculta ao montar) a escala daria 0
    const s = Math.min(vp.w / map.width, vp.h / map.height) * 0.95;
    definirView({ s, x: (vp.w - map.width * s) / 2, y: (vp.h - map.height * s) / 2 }, true);
  }, [vp.w, vp.h, map.width, map.height, definirView]);

  const enquadrado = useRef<string | null>(null);
  useEffect(() => {
    if (!vp.w || !vp.h || enquadrado.current === map.id) return;
    enquadrado.current = map.id;
    fit();
  }, [map.id, vp.w, vp.h, fit]);

  const toWorld = useCallback((cx: number, cy: number): P => {
    const r = vpRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [(cx - r.left - v.x) / v.s, (cy - r.top - v.y) / v.s];
  }, []);

  atualizaCentro();

  const zoomAt = useCallback((sx: number, sy: number, factor: number) => {
    const v = viewRef.current;
    const s = Math.min(ESCALA_MAX, Math.max(escalaMin, v.s * factor));
    definirView({ s, x: sx - (sx - v.x) * (s / v.s), y: sy - (sy - v.y) * (s / v.s) }, true);
  }, [escalaMin, definirView]);

  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // ───────────── fundo: desenhar, selecionar, arrastar e pinça ─────────────
  const ponteiros = useRef(new Map<number, { x: number; y: number }>());
  const pan = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const pinca = useRef<{ d: number; mx: number; my: number } | null>(null);
  const desenhoPtr = useRef<number | null>(null);

  function selecionarEm(p: P) {
    if (!isGm) { onSelect(null); return; }
    const tol = 8 / viewRef.current.s;
    const porta = doors.find((d) => distPointSeg(p, d.points[0], d.points[1]) <= tol);
    if (porta) { onSelect({ kind: 'door', id: porta.id }); return; }
    const parede = walls.find((w) => segments(w).some(([a, b]) => distPointSeg(p, a, b) <= tol));
    onSelect(parede ? { kind: 'wall', id: parede.id } : null);
  }

  function fundoDown(e: React.PointerEvent) {
    vpRef.current!.focus({ preventScroll: true });
    if (e.button === 0 && ferramenta === 'luz' && !espaco.current && ponteiros.current.size === 0) {
      const [x, y] = toWorld(e.clientX, e.clientY);
      const c = snap(map, 1, x, y, e.shiftKey);
      props.onLight(c.x, c.y);
      return;
    }
    if (e.button === 0 && ferramenta !== 'selecionar' && ferramenta !== 'luz' && !espaco.current && ponteiros.current.size === 0) {
      capturar(vpRef.current!, e.pointerId);
      desenhoPtr.current = e.pointerId;
      if (emNevoa) pincel.down(toWorld(e.clientX, e.clientY), e); else desenho.down(toWorld(e.clientX, e.clientY), e);
      return;
    }
    if (e.button !== 0 && e.button !== 1) return;
    capturar(vpRef.current!, e.pointerId);
    ponteiros.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ponteiros.current.size === 2) {
      const [a, b] = [...ponteiros.current.values()];
      pinca.current = { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      pan.current = null;
    } else {
      pan.current = { x: e.clientX, y: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y, moved: false };
    }
  }
  function fundoMove(e: React.PointerEvent) {
    if (ferramenta !== 'selecionar' && ferramenta !== 'luz' && !ponteiros.current.has(e.pointerId)) {
      if (emNevoa) pincel.move(toWorld(e.clientX, e.clientY)); else desenho.move(toWorld(e.clientX, e.clientY), e);
      return;
    }
    if (!ponteiros.current.has(e.pointerId)) return;
    ponteiros.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinca.current && ponteiros.current.size >= 2) {
      const [a, b] = [...ponteiros.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const r = vpRef.current!.getBoundingClientRect();
      const p = pinca.current;
      const v = viewRef.current;
      definirView({ ...v, x: v.x + mx - p.mx, y: v.y + my - p.my }, true);
      zoomAt(mx - r.left, my - r.top, d / p.d);
      pinca.current = { d, mx, my };
      return;
    }
    const p = pan.current;
    if (!p) return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 3) return;
    p.moved = true;
    // sem setView por movimento: só o transform (próximo quadro); o estado é confirmado de tempos em tempos e ao soltar
    definirView({ ...viewRef.current, x: p.vx + e.clientX - p.x, y: p.vy + e.clientY - p.y }, false);
    confirmarPan(false);
  }
  function fundoUp(e: React.PointerEvent) {
    if (desenhoPtr.current === e.pointerId) {
      desenhoPtr.current = null;
      if (emNevoa) pincel.up(toWorld(e.clientX, e.clientY)); else desenho.up(toWorld(e.clientX, e.clientY), e);
      return;
    }
    const tinha = ponteiros.current.delete(e.pointerId);
    if (ponteiros.current.size < 2) pinca.current = null;
    if (tinha && pan.current && !pan.current.moved && ferramenta === 'selecionar') selecionarEm(toWorld(e.clientX, e.clientY));
    if (pan.current?.moved) confirmarPan(true);
    pan.current = null;
  }

  // ───────────── tokens: arrasto local e de outros participantes ─────────────
  const [local, setLocal] = useState<{ id: string; x: number; y: number; ox: number; oy: number } | null>(null);
  const [remotos, setRemotos] = useState<Record<string, Remoto>>({});
  const drag = useRef<{ id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean; last: number } | null>(null);
  const canMove = (t: Token) => isGm || (t.controlled_by === userId && !t.hidden);
  const raio = (t: Token) => tokenDiameter(map, t) / 2;

  useEffect(() => {
    const off1 = canal.on('bc:arrasto', (p: { id: string; x: number; y: number }) =>
      setRemotos((r) => ({ ...r, [p.id]: { x: p.x, y: p.y } })));
    const off2 = canal.on('bc:arrasto-fim', (p: { id: string; x: number; y: number }) =>
      setRemotos((r) => ({ ...r, [p.id]: { x: p.x, y: p.y, fim: Date.now() + 3000 } })));
    return () => { off1(); off2(); };
  }, [canal]);

  useEffect(() => {
    setRemotos((r) => {
      let mudou = false;
      const n = { ...r };
      for (const [id, p] of Object.entries(r)) {
        const t = tokens.find((x) => x.id === id);
        if (!t || (p.fim && ((Math.abs(t.x - p.x) < 0.01 && Math.abs(t.y - p.y) < 0.01) || Date.now() > p.fim))) { delete n[id]; mudou = true; }
      }
      return mudou ? n : r;
    });
  }, [tokens]);
  useEffect(() => {
    if (!Object.values(remotos).some((p) => p.fim)) return;
    const t = setTimeout(() => setRemotos((r) => Object.fromEntries(Object.entries(r).filter(([, p]) => !p.fim || Date.now() < p.fim))), 3100);
    return () => clearTimeout(t);
  }, [remotos]);

  /** destino final: encaixa na grade; jogador para antes de paredes (o servidor confirma) */
  function destino(t: Token, alvo: P, livre: boolean): P {
    const s = snap(map, t.size, alvo[0], alvo[1], livre);
    const alvoEnc: P = [s.x, s.y];
    if (isGm) return alvoEnc;
    const ini: P = [t.x, t.y];
    const r = stopPoint(ini, alvoEnc, walls, doors, raio(t));
    if (!r.blocked) return alvoEnc;
    // tenta a célula do ponto de parada; se ela também cruzar, fica no ponto exato
    const c = snap(map, t.size, r.p[0], r.p[1], livre);
    return stopPoint(ini, [c.x, c.y], walls, doors, raio(t)).blocked ? r.p : [c.x, c.y];
  }

  async function mover(t: Token, p: P) {
    const final = await onMove(t.id, p[0], p[1]);
    if (final && !t.hidden && transmiteArrasto(final.x, final.y)) canal.send('arrasto-fim', { id: t.id, ...final });
  }

  function tokenDown(e: React.PointerEvent, t: Token) {
    if (e.button !== 0 || ferramenta !== 'selecionar') return;
    e.stopPropagation();
    onSelect({ kind: 'token', id: t.id });
    if (!canMove(t)) return;
    capturar(e.currentTarget as HTMLElement, e.pointerId);
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    drag.current = { id: t.id, dx: t.x - wx, dy: t.y - wy, sx: e.clientX, sy: e.clientY, moved: false, last: 0 };
  }
  function tokenMove(e: React.PointerEvent, t: Token) {
    const d = drag.current;
    if (!d || d.id !== t.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
    d.moved = true;
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    const pos = { id: t.id, x: wx + d.dx, y: wy + d.dy };
    setLocal({ ...pos, ox: t.x, oy: t.y });
    const now = performance.now();
    // posição em área coberta pela névoa não é transmitida (os outros jogadores não podem vê-la)
    if (!t.hidden && transmiteArrasto(pos.x, pos.y) && now - d.last > 50) { d.last = now; canal.send('arrasto', pos); }
  }
  function tokenUp(e: React.PointerEvent, t: Token) {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== t.id || !d.moved) return;
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    const p = destino(t, [wx + d.dx, wy + d.dy], e.shiftKey);
    setLocal(null);
    mover(t, p);
  }

  // ───────────── luzes (só o mestre): arrastar o ícone move, clicar seleciona ─────────────
  const [luzLocal, setLuzLocal] = useState<{ id: string; x: number; y: number } | null>(null);
  const luzDrag = useRef<{ id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean } | null>(null);
  function luzDown(e: React.PointerEvent, l: Light) {
    if (e.button !== 0 || ferramenta !== 'selecionar') return;
    e.stopPropagation();
    onSelect({ kind: 'light', id: l.id });
    capturar(e.currentTarget as HTMLElement, e.pointerId);
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    luzDrag.current = { id: l.id, dx: l.x - wx, dy: l.y - wy, sx: e.clientX, sy: e.clientY, moved: false };
  }
  function luzMove(e: React.PointerEvent, l: Light) {
    const d = luzDrag.current;
    if (!d || d.id !== l.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
    d.moved = true;
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    setLuzLocal({ id: l.id, x: wx + d.dx, y: wy + d.dy });
  }
  function luzUp(e: React.PointerEvent, l: Light) {
    const d = luzDrag.current;
    luzDrag.current = null;
    if (!d || d.id !== l.id || !d.moved) return;
    const [wx, wy] = toWorld(e.clientX, e.clientY);
    const c = snap(map, 1, wx + d.dx, wy + d.dy, e.shiftKey);
    setLuzLocal(null);
    props.onMoveLight(l.id, c.x, c.y);
  }

  // handlers com identidade estável: os componentes memoizados (tokens, luzes, portas) não re-renderizam à toa
  const tokenDownE = useEstavel(tokenDown), tokenMoveE = useEstavel(tokenMove), tokenUpE = useEstavel(tokenUp);
  const tokenCancelE = useCallback(() => { drag.current = null; setLocal(null); }, []);
  const luzDownE = useEstavel(luzDown), luzMoveE = useEstavel(luzMove), luzUpE = useEstavel(luzUp);
  const luzCancelE = useCallback(() => { luzDrag.current = null; setLuzLocal(null); }, []);
  const alternarPortaE = useEstavel((d: Door) => props.onToggleDoor(d));

  // teclado
  function onKey(e: React.KeyboardEvent) {
    if (e.key === ' ') { espaco.current = true; e.preventDefault(); return; }
    if (emNevoa ? pincel.key(e) : desenho.key(e)) { e.preventDefault(); return; }
    const selTok = sel?.kind === 'token' ? tokens.find((t) => t.id === sel.id) : undefined;
    const passo: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const atalho = isGm && !e.ctrlKey && !e.metaKey ? FERRAMENTAS.find((f) => f.tecla === e.key.toLowerCase()) : undefined;
    if (e.key === '+' || e.key === '=') zoomAt(vp.w / 2, vp.h / 2, 1.25);
    else if (e.key === '-') zoomAt(vp.w / 2, vp.h / 2, 0.8);
    else if (e.key === '0') fit();
    else if (atalho) setTool(atalho.id);
    else if (e.key === 'Escape') { onSelect(null); setTool('selecionar'); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && isGm && (sel?.kind === 'wall' || sel?.kind === 'door' || sel?.kind === 'light')) props.onDeleteSel();
    else if (passo[e.key] && selTok && canMove(selTok)) {
      const [dx, dy] = passo[e.key];
      mover(selTok, destino(selTok, [selTok.x + dx * grid.size, selTok.y + dy * grid.size], grid.type !== 'square'));
    } else return;
    e.preventDefault();
  }

  // ───────────── tiles visíveis ─────────────
  // faixa em unidades de tile (já é grosseira: só muda ao cruzar a borda de um tile) e sobra quantizada em potência de 2
  // (≥ 1 px de tela), para pan/zoom pequenos não invalidarem a camada de tiles
  const topo = map.levels - 1;
  const nivel = Math.min(topo, Math.max(0, Math.floor(Math.log2(1 / view.s))));
  const sobra = 2 ** Math.ceil(Math.log2(1 / view.s));
  const Tn = map.tile_size * 2 ** nivel;
  const faixa = {
    x0: Math.max(0, Math.floor(-view.x / view.s / Tn)),
    y0: Math.max(0, Math.floor(-view.y / view.s / Tn)),
    x1: Math.min(Math.ceil(map.width / Tn) - 1, Math.floor((vp.w - view.x) / view.s / Tn)),
    y1: Math.min(Math.ceil(map.height / Tn) - 1, Math.floor((vp.h - view.y) / view.s / Tn)),
  };

  // prévia do caminho do token arrastado (vermelho = parede no caminho)
  let caminho: React.ReactNode = null;
  if (local && !isGm) {
    const t = tokens.find((x) => x.id === local.id);
    if (t) {
      const r = stopPoint([local.ox, local.oy], [local.x, local.y], walls, doors, raio(t));
      caminho = (
        <g className={r.blocked ? 'caminho bloqueado' : 'caminho'}>
          <line x1={local.ox} y1={local.oy} x2={local.x} y2={local.y} strokeWidth={3 / view.s} strokeDasharray={`${8 / view.s} ${6 / view.s}`} />
          {r.blocked && <circle cx={r.p[0]} cy={r.p[1]} r={raio(t)} strokeWidth={2 / view.s} />}
        </g>
      );
    }
  }

  const w1 = 1 / view.s;
  const pct = Math.round(view.s * 100);
  const dica = FERRAMENTAS.find((f) => f.id === ferramenta);
  return (
    <div className="mesa">
      <div ref={vpRef} className={`mesa-area ferramenta-${ferramenta}`} tabIndex={0} role="application"
        aria-label={`Mapa ${map.name}. Arraste para mover, use a roda ou + e − para zoom, 0 para enquadrar; setas movem o token selecionado.`}
        onPointerDown={fundoDown} onPointerMove={fundoMove} onPointerUp={fundoUp} onPointerCancel={fundoUp} onPointerLeave={() => pincel.sair()}
        onKeyDown={onKey} onKeyUp={(e) => { if (e.key === ' ') espaco.current = false; }}
        onDoubleClick={(e) => e.preventDefault()} onContextMenu={(e) => { if (desenho.desenhando) { e.preventDefault(); desenho.key({ key: 'Enter' }); } }}>
        <div ref={mundoRef} className="mesa-mundo" style={{ width: map.width, height: map.height }}>
          {tiles && <CamadaTiles tiles={tiles} versao={versaoTiles} largura={map.width} altura={map.height} tamTile={map.tile_size} level={topo} todos
            x0={0} y0={0} x1={0} y1={0} sobra={sobra} />}
          {tiles && nivel < topo && <CamadaTiles tiles={tiles} versao={versaoTiles} largura={map.width} altura={map.height} tamTile={map.tile_size} level={nivel} todos={false}
            x0={faixa.x0} y0={faixa.y0} x1={faixa.x1} y1={faixa.y1} sobra={sobra} />}
          {grid.type === 'square' && grid.size >= 4 && (
            <Grade mapId={map.id} largura={map.width} altura={map.height} tam={grid.size} offsetX={grid.offsetX} offsetY={grid.offsetY}
              cor={grid.color} opacidade={grid.opacity} traco={Math.max(w1, grid.size / 200)} />
          )}
          {!isGm && visao.escuro && <Escuridao largura={map.width} altura={map.height} atual={visao.atual} />}
          {isGm && <Alcances largura={map.width} altura={map.height} lights={lights} tokens={tokens} luzLocal={luzLocal} celula={grid.size} escuro={map.darkness} w1={w1} />}
          {isGm && nevoa.mascara && (
            <div ref={camadaNevoa} className="nevoa-mestre" style={{ width: nevoa.mascara.w * ESCALA, height: nevoa.mascara.h * ESCALA }} />
          )}
          <svg className="camada-paredes" width={map.width} height={map.height} aria-hidden="true">
            {isGm && <Paredes walls={walls} selId={sel?.kind === 'wall' ? sel.id : null} w1={w1} />}
            <PortasLinha doors={doors} selId={sel?.kind === 'door' ? sel.id : null} w1={w1} />
            {caminho}
            {emNevoa ? pincel.previa : desenho.previa}
          </svg>
          <BotoesPortas doors={doors} isGm={isGm} desabilitado={!isGm || ferramenta !== 'selecionar'} esc={view.s} onToggle={alternarPortaE} />
          {isGm && <Luzes lights={lights} luzLocal={luzLocal} selId={sel?.kind === 'light' ? sel.id : null} esc={view.s}
            onDown={luzDownE} onMove={luzMoveE} onUp={luzUpE} onCancel={luzCancelE} />}
          {tokens.map((t) => {
            const pos = local?.id === t.id ? local : remotos[t.id] ?? t;
            const img = t.image_path ? images[t.image_path] : undefined;
            const snapT = t.room_character_id ? props.snaps?.get(t.room_character_id) : undefined;
            return (
              <TokenView key={t.id} t={t} x={pos.x} y={pos.y} d={tokenDiameter(map, t)} img={img} meu={t.controlled_by === userId}
                selecionado={sel?.kind === 'token' && sel.id === t.id} movel={canMove(t)} arrastando={local?.id === t.id} esc={view.s}
                pvMax={snapT?.pv.max} pvAtual={snapT?.pv.atual} estMax={snapT?.estresse.max} estAtual={snapT?.estresse.atual}
                onDown={tokenDownE} onMove={tokenMoveE} onUp={tokenUpE} onCancel={tokenCancelE} />
            );
          })}
        </div>
        {!tiles && <p className="mesa-aviso">Mapa ainda em processamento…</p>}
      </div>

      {isGm && (
        <div className="ferramentas-mesa" role="toolbar" aria-label="Ferramentas do mapa" aria-orientation="vertical">
          {FERRAMENTAS.map((f) => (
            <button key={f.id} type="button" className="btn btn-mini" aria-pressed={tool === f.id}
              title={`${f.nome} (${f.tecla.toUpperCase()})`}
              onClick={() => { desenho.cancelar(); pincel.cancelar(); setTool(f.id); vpRef.current?.focus(); }}>
              {f.nome} <kbd>{f.tecla.toUpperCase()}</kbd>
            </button>
          ))}
        </div>
      )}
      {isGm && emNevoa && <BarraNevoa nevoa={nevoa} op={opNevoa} setOp={setOpNevoa} unidade={grid.size} />}
      {isGm && dica && ferramenta !== 'selecionar' && (!emNevoa || nevoa.ligada) && (
        <p className="dica-ferramenta" role="status">
          {dica.dica} {ferramenta === 'luz' ? (map.darkness ? '' : 'A luz só vale com a escuridão ligada (painel Mapas).') : emNevoa ? 'A névoa não mexe em paredes nem portas.' : grid.type === 'square' ? 'Encaixa na grade (Shift desliga).' : 'Sem grade: ímã nas pontas existentes.'} Espaço + arrastar move o mapa.
        </p>
      )}
      <div className="zoom" role="toolbar" aria-label="Zoom">
        <button type="button" className="btn btn-mini" onClick={() => zoomAt(vp.w / 2, vp.h / 2, 0.8)} aria-label="Diminuir zoom">−</button>
        <output aria-live="off">{pct}%</output>
        <button type="button" className="btn btn-mini" onClick={() => zoomAt(vp.w / 2, vp.h / 2, 1.25)} aria-label="Aumentar zoom">+</button>
        <button type="button" className="btn btn-mini" onClick={fit}>Enquadrar</button>
      </div>
    </div>
  );
}
