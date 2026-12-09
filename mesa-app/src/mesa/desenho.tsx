import { useState } from 'react';
import { anchors, dist, gridVertex, magnet, nearestEdge, nearestWallSeg, round2, simplify, type Door, type P, type Wall } from './geo';
import { gridOf, type MapRow } from './tipos';

export type Ferramenta = 'selecionar' | 'parede' | 'retangulo' | 'livre' | 'porta' | 'nevoa' | 'luz' | 'desenho' | 'modelo' | 'regua';

/**
 * Ferramentas da mesa. `mestre`: só o mestre usa. `barra: false`: não tem botão próprio (é um modo de outra ferramenta;
 * Retângulo e Livre são modos da Parede, com as teclas R e F como atalho).
 */
export const FERRAMENTAS: { id: Ferramenta; nome: string; tecla: string; dica: string; mestre: boolean; barra?: false }[] = [
  { id: 'selecionar', nome: 'Selecionar', tecla: 'v', mestre: false, dica: 'Clique numa parede, porta, desenho ou modelo para editar. Arraste um token para mover (Ctrl: sem encaixe; Alt ao soltar: o mestre atravessa paredes); Shift + arrastar redimensiona (token: só o mestre; modelo: autor ou mestre).' },
  { id: 'parede', nome: 'Parede', tecla: 'w', mestre: true, dica: 'Reta: clique para pôr pontos. Enter, duplo clique ou botão direito termina; clique no 1º ponto (ou C) fecha o contorno; Backspace desfaz o último ponto; Esc cancela. W troca o modo.' },
  { id: 'retangulo', nome: 'Retângulo', tecla: 'r', mestre: true, barra: false, dica: 'Retângulo: arraste para desenhar um bloco preenchido. W troca o modo.' },
  { id: 'livre', nome: 'Livre', tecla: 'f', mestre: true, barra: false, dica: 'Livre: arraste para desenhar. Termine perto do início (ou segure C) para fechar o contorno. W troca o modo.' },
  { id: 'porta', nome: 'Porta', tecla: 'd', mestre: true, dica: 'Clique numa aresta para uma porta de uma célula, ou arraste para várias. Sem grade, ela encaixa na parede (mínimo 0,5 m).' },
  { id: 'nevoa', nome: 'Névoa', tecla: 'n', mestre: true, dica: 'Pincel: arraste. Retângulo: arraste. Polígono: clique nos pontos; Enter, duplo clique ou o 1º ponto fecha.' },
  { id: 'luz', nome: 'Luz', tecla: 'l', mestre: true, dica: 'Clique para pôr uma luz (encaixa no centro da célula). Com Selecionar, arraste o ícone para mover ou clique para editar.' },
  { id: 'desenho', nome: 'Desenho', tecla: 'p', mestre: false, dica: 'Arraste para desenhar sobre o mapa (não bloqueia nada). Com Selecionar, clique no traço e aperte Delete para apagar.' },
  { id: 'modelo', nome: 'Modelo', tecla: 't', mestre: false, dica: 'Arraste a partir da origem: a distância dá o tamanho (e a direção, no cone e na linha). T troca a forma. Ctrl: sem encaixe.' },
  { id: 'regua', nome: 'Régua', tecla: 'm', mestre: false, dica: 'Arraste para medir; botão direito (segurando o esquerdo) marca um ponto de passagem. Encaixa no centro das células (Ctrl desliga).' },
];

/** modos da ferramenta Parede (botões que aparecem com ela ativa) */
export const MODOS_PAREDE: { id: Ferramenta; nome: string }[] = [
  { id: 'parede', nome: 'Reta' }, { id: 'retangulo', nome: 'Retângulo' }, { id: 'livre', nome: 'Livre' },
];
export const ehParede = (f: Ferramenta) => f === 'parede' || f === 'retangulo' || f === 'livre';

export interface NovaParede { kind: Wall['kind']; points: P[]; closed: boolean; filled: boolean }

interface Opts {
  map: MapRow;
  walls: Wall[];
  doors: Door[];
  tool: Ferramenta;
  escala: number;               // px de tela por px do mapa
  onWall: (w: NovaParede) => void;
  onDoor: (pts: [P, P]) => void;
}

type Draft =
  | { tipo: 'parede'; pontos: P[]; cursor: P | null }
  | { tipo: 'retangulo'; a: P; b: P }
  | { tipo: 'livre'; pontos: P[]; fechar: boolean }
  | { tipo: 'porta'; a: P; b: P; ax: number; ay: number; shift: boolean }
  | null;

/** Lógica e prévia das ferramentas de parede/porta. Recebe pontos já em coordenadas do mapa. */
export function useDesenho({ map, walls, doors, tool, escala, onWall, onDoor }: Opts) {
  const [draft, setDraft] = useState<Draft>(null);
  const g = gridOf(map);
  const comGrade = g.type === 'square' && g.size >= 4;
  const ima = 10 / escala; // 10 px de tela

  function encaixe(p: P, shift: boolean, extra: P[] = []): P {
    if (comGrade && !shift) return gridVertex(map, p);
    return magnet(p, [...anchors(walls, doors), ...extra], ima);
  }

  function terminarParede(pontos: P[], closed: boolean) {
    const pts = pontos.map(round2);
    if (pts.length >= (closed ? 3 : 2)) onWall({ kind: 'segmento', points: pts, closed, filled: false });
    setDraft(null);
  }

  function portaDe(a: P, b: P, arrastou: boolean, shift: boolean): [P, P] | null {
    if (comGrade && !shift) {
      if (!arrastou) return nearestEdge(map, a);
      const va = gridVertex(map, a), vb = gridVertex(map, b);
      return dist(va, vb) < 1 ? nearestEdge(map, a) : [va, vb];
    }
    const minimo = (0.5 / (g.cell || 1.5)) * g.size;          // 0,5 m em px
    const w = nearestWallSeg(a, walls, ima);
    const pa = w ? w.p : a;
    let dir: P = w ? [w.b[0] - w.a[0], w.b[1] - w.a[1]] : [1, 0];
    let pb: P;
    if (!arrastou) {
      const l = Math.hypot(dir[0], dir[1]) || 1;
      dir = [dir[0] / l, dir[1] / l];
      const meia = Math.max(g.size, minimo) / 2;
      return [round2([pa[0] - dir[0] * meia, pa[1] - dir[1] * meia]), round2([pa[0] + dir[0] * meia, pa[1] + dir[1] * meia])];
    }
    if (w) {
      // b projetado na mesma linha da parede
      const l2 = dir[0] * dir[0] + dir[1] * dir[1] || 1;
      const t = ((b[0] - pa[0]) * dir[0] + (b[1] - pa[1]) * dir[1]) / l2;
      pb = [pa[0] + dir[0] * t, pa[1] + dir[1] * t];
    } else pb = b;
    const len = dist(pa, pb);
    if (len < minimo) {
      const u: P = len ? [(pb[0] - pa[0]) / len, (pb[1] - pa[1]) / len] : (() => { const l = Math.hypot(dir[0], dir[1]) || 1; return [dir[0] / l, dir[1] / l] as P; })();
      pb = [pa[0] + u[0] * minimo, pa[1] + u[1] * minimo];
    }
    return [round2(pa), round2(pb)];
  }

  // ───────────── eventos (pontos do mapa + posição na tela para medir arrasto) ─────────────
  function down(p: P, e: { shiftKey: boolean; clientX: number; clientY: number; detail: number }) {
    if (tool === 'parede') {
      const sp = encaixe(p, e.shiftKey, draft?.tipo === 'parede' ? draft.pontos : []);
      if (!draft || draft.tipo !== 'parede') { setDraft({ tipo: 'parede', pontos: [sp], cursor: sp }); return; }
      const pts = draft.pontos;
      if (pts.length >= 3 && dist(sp, pts[0]) <= ima) return terminarParede(pts, true);
      if (dist(sp, pts[pts.length - 1]) < 0.5 || e.detail >= 2) return terminarParede(pts, false);
      setDraft({ ...draft, pontos: [...pts, sp] });
    } else if (tool === 'retangulo') {
      const sp = encaixe(p, e.shiftKey);
      setDraft({ tipo: 'retangulo', a: sp, b: sp });
    } else if (tool === 'livre') {
      setDraft({ tipo: 'livre', pontos: [magnet(p, anchors(walls, doors), ima)], fechar: false });
    } else if (tool === 'porta') {
      setDraft({ tipo: 'porta', a: p, b: p, ax: e.clientX, ay: e.clientY, shift: e.shiftKey });
    }
  }

  function move(p: P, e: { shiftKey: boolean }) {
    if (!draft) return;
    if (draft.tipo === 'parede') setDraft({ ...draft, cursor: encaixe(p, e.shiftKey, draft.pontos) });
    else if (draft.tipo === 'retangulo') setDraft({ ...draft, b: encaixe(p, e.shiftKey) });
    else if (draft.tipo === 'livre') {
      const ult = draft.pontos[draft.pontos.length - 1];
      if (dist(ult, p) >= 2 / escala) setDraft({ ...draft, pontos: [...draft.pontos, p] });
    } else if (draft.tipo === 'porta') setDraft({ ...draft, b: p, shift: e.shiftKey });
  }

  function up(p: P, e: { shiftKey: boolean; clientX: number; clientY: number }) {
    if (!draft) return;
    if (draft.tipo === 'retangulo') {
      const b = encaixe(p, e.shiftKey);
      const [x0, x1] = [Math.min(draft.a[0], b[0]), Math.max(draft.a[0], b[0])];
      const [y0, y1] = [Math.min(draft.a[1], b[1]), Math.max(draft.a[1], b[1])];
      if (x1 - x0 >= 1 && y1 - y0 >= 1) onWall({ kind: 'retangulo', points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((q) => round2(q as P)), closed: true, filled: true });
      setDraft(null);
    } else if (draft.tipo === 'livre') {
      const bruto = [...draft.pontos, p];
      let pts = simplify(bruto, 1.5 / escala);
      const fim = magnet(pts[pts.length - 1], anchors(walls, doors), ima);
      pts[pts.length - 1] = fim;
      const fechar = pts.length >= 3 && (draft.fechar || dist(pts[0], fim) <= ima);
      if (fechar && dist(pts[0], fim) <= ima) pts = pts.slice(0, -1);
      if (pts.length >= (fechar ? 3 : 2)) onWall({ kind: 'livre', points: pts.map(round2), closed: fechar, filled: false });
      setDraft(null);
    } else if (draft.tipo === 'porta') {
      const arrastou = Math.hypot(e.clientX - draft.ax, e.clientY - draft.ay) >= 4;
      const seg = portaDe(draft.a, p, arrastou, e.shiftKey || draft.shift);
      if (seg && dist(seg[0], seg[1]) >= 2) onDoor(seg);
      setDraft(null);
    }
  }

  /** teclas durante o desenho; devolve true se usou a tecla */
  function key(e: { key: string }): boolean {
    if (!draft) return false;
    if (e.key === 'Escape') { setDraft(null); return true; }
    if (draft.tipo === 'parede') {
      if (e.key === 'Enter') { terminarParede(draft.pontos, false); return true; }
      if (e.key === 'c' || e.key === 'C') { terminarParede(draft.pontos, draft.pontos.length >= 3); return true; }
      if (e.key === 'Backspace') {
        const pts = draft.pontos.slice(0, -1);
        setDraft(pts.length ? { ...draft, pontos: pts } : null);
        return true;
      }
    }
    if (draft.tipo === 'livre' && (e.key === 'c' || e.key === 'C')) { setDraft({ ...draft, fechar: true }); return true; }
    return false;
  }

  // ───────────── prévia ─────────────
  const w = 2 / escala;
  let previa: React.ReactNode = null;
  if (draft?.tipo === 'parede') {
    const pts = draft.cursor ? [...draft.pontos, draft.cursor] : draft.pontos;
    const fecha = draft.cursor && draft.pontos.length >= 3 && dist(draft.cursor, draft.pontos[0]) <= ima;
    previa = (
      <g className="previa">
        <polyline points={pts.map((q) => q.join(',')).join(' ')} fill="none" strokeWidth={w * 2} />
        {draft.pontos.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={(i === 0 && fecha ? 7 : 4) / escala} />)}
      </g>
    );
  } else if (draft?.tipo === 'retangulo') {
    previa = <rect className="previa" x={Math.min(draft.a[0], draft.b[0])} y={Math.min(draft.a[1], draft.b[1])}
      width={Math.abs(draft.b[0] - draft.a[0])} height={Math.abs(draft.b[1] - draft.a[1])} strokeWidth={w * 2} />;
  } else if (draft?.tipo === 'livre') {
    previa = <polyline className="previa" points={draft.pontos.map((q) => q.join(',')).join(' ')} fill="none" strokeWidth={w * 2} />;
  } else if (draft?.tipo === 'porta') {
    const seg = portaDe(draft.a, draft.b, dist(draft.a, draft.b) * escala >= 4, draft.shift);
    if (seg) previa = <line className="previa porta-previa" x1={seg[0][0]} y1={seg[0][1]} x2={seg[1][0]} y2={seg[1][1]} strokeWidth={w * 4} />;
  }

  return { down, move, up, key, previa, desenhando: !!draft, cancelar: () => setDraft(null) };
}
