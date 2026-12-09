import { memo, useState } from 'react';
import { dist, type P } from './geo';
import { gridOf, setorSvg, snap, textoDistancia, type Grid, type MapRow, type Template, type TipoModelo } from './tipos';
import { SeletorCor } from './anotacoes';

/** Modelos de área (esfera, cone, linha, quadrado): geometria, camada, criação e barra de opções. */

export const TIPOS_MODELO: { id: TipoModelo; nome: string }[] = [
  { id: 'esfera', nome: 'Esfera' }, { id: 'cone', nome: 'Cone' }, { id: 'linha', nome: 'Linha' }, { id: 'quadrado', nome: 'Quadrado' },
];
export const NOME_MODELO: Record<TipoModelo, string> = { esfera: 'Esfera', cone: 'Cone', linha: 'Linha', quadrado: 'Quadrado' };
export const TAM_MAX_MODELO = 60;

export type FormaModelo = Pick<Template, 'kind' | 'x' | 'y' | 'size' | 'direction'>;
export interface NovoModelo { kind: TipoModelo; x: number; y: number; size: number; direction: number; color: string }

const rad = (g: number) => (g * Math.PI) / 180;
const arred = (v: number) => Math.round(v * 100) / 100;

/** tamanho em células, arredondado a 0,5 (mínimo 0,5, máximo 60) */
export function tamanhoCelulas(px: number, celPx: number): number {
  return Math.min(TAM_MAX_MODELO, Math.max(0.5, Math.round((px / (celPx || 1)) * 2) / 2));
}

/** origem do modelo: na grade quadrada, esfera e cone partem do vértice; linha e quadrado, do centro da célula */
export function origemModelo(map: MapRow, kind: TipoModelo, p: P, livre: boolean): P {
  const s = snap(map, kind === 'esfera' || kind === 'cone' ? 2 : 1, p[0], p[1], livre);
  return [s.x, s.y];
}

/** tamanho e direção a partir da origem e do ponteiro */
export function medidaModelo(kind: TipoModelo, o: P, p: P, celPx: number): { size: number; direction: number } {
  const dx = p[0] - o[0], dy = p[1] - o[1];
  const px = kind === 'quadrado' ? 2 * Math.max(Math.abs(dx), Math.abs(dy)) : Math.hypot(dx, dy);
  return { size: tamanhoCelulas(px, celPx), direction: Math.round((Math.atan2(dy, dx) * 180) / Math.PI) };
}

/** contorno SVG e posição do rótulo */
export function formaSvg(m: FormaModelo, celPx: number): { d: string; rotulo: P } {
  const L = m.size * celPx;
  const u: P = [Math.cos(rad(m.direction)), Math.sin(rad(m.direction))];
  switch (m.kind) {
    case 'esfera':
      return { d: setorSvg(m.x, m.y, L, 360, 0), rotulo: [m.x, m.y] };
    case 'cone':
      return { d: setorSvg(m.x, m.y, L, 90, m.direction), rotulo: [m.x + u[0] * L * 0.6, m.y + u[1] * L * 0.6] };
    case 'linha': {
      const h = celPx / 2, n: P = [-u[1], u[0]];
      const pts: P[] = [
        [m.x + n[0] * h, m.y + n[1] * h], [m.x + u[0] * L + n[0] * h, m.y + u[1] * L + n[1] * h],
        [m.x + u[0] * L - n[0] * h, m.y + u[1] * L - n[1] * h], [m.x - n[0] * h, m.y - n[1] * h],
      ];
      return { d: `M${pts.map((q) => `${arred(q[0])} ${arred(q[1])}`).join('L')}Z`, rotulo: [m.x + u[0] * L / 2, m.y + u[1] * L / 2] };
    }
    case 'quadrado': {
      const h = L / 2;
      return { d: `M${m.x - h} ${m.y - h}H${m.x + h}V${m.y + h}H${m.x - h}Z`, rotulo: [m.x, m.y] };
    }
  }
}

/** o ponto está dentro do modelo? */
export function dentroModelo(m: FormaModelo, p: P, celPx: number): boolean {
  const L = m.size * celPx, dx = p[0] - m.x, dy = p[1] - m.y;
  const u: P = [Math.cos(rad(m.direction)), Math.sin(rad(m.direction))];
  switch (m.kind) {
    case 'esfera': return Math.hypot(dx, dy) <= L;
    case 'quadrado': return Math.abs(dx) <= L / 2 && Math.abs(dy) <= L / 2;
    case 'cone': {
      const r = Math.hypot(dx, dy);
      if (r > L) return false;
      if (r < 1) return true;
      const cos = (dx * u[0] + dy * u[1]) / r;
      return cos >= Math.cos(rad(45)) - 1e-9;
    }
    case 'linha': {
      const t = dx * u[0] + dy * u[1], n = -dx * u[1] + dy * u[0];
      return t >= 0 && t <= L && Math.abs(n) <= celPx / 2;
    }
  }
}

/** texto do tamanho (esfera: raio; cone e linha: alcance; quadrado: lado) */
export function textoModelo(m: Pick<Template, 'size'>, g: Grid): string {
  return textoDistancia(m.size * g.size, g);
}

// ───────────── camada ─────────────

interface PropsModelos {
  largura: number; altura: number;
  templates: Template[];
  /** modelo sendo arrastado/redimensionado (prévia local) */
  local: (FormaModelo & { id: string }) | null;
  /** modelo em criação */
  novo: (FormaModelo & { color: string }) | null;
  selId: string | null;
  celPx: number; celM: number; unidade: string;
  w1: number;
}

export const Modelos = memo(function Modelos({ largura, altura, templates, local, novo, selId, celPx, celM, unidade, w1 }: PropsModelos) {
  if (!templates.length && !novo) return null;
  const g = { size: celPx, cell: celM, unit: unidade };
  const um = (m: FormaModelo & { color: string }, key: string, cls: string) => {
    const f = formaSvg(m, celPx);
    return (
      <g key={key} className={cls} style={{ '--cor': m.color } as React.CSSProperties}>
        <path d={f.d} strokeWidth={2 * w1} />
        <text x={f.rotulo[0]} y={f.rotulo[1]} fontSize={13 * w1} strokeWidth={3 * w1}>{textoDistancia(m.size * celPx, g)}</text>
      </g>
    );
  };
  return (
    <svg className="camada-modelos" width={largura} height={altura} aria-hidden="true">
      {templates.map((t) => {
        const m = local?.id === t.id ? { ...t, ...local } : t;
        return um(m, t.id, `modelo${t.publico ? '' : ' oculto'}${selId === t.id ? ' sel' : ''}`);
      })}
      {novo && um(novo, '__novo', 'modelo novo')}
    </svg>
  );
});

// ───────────── criação ─────────────

/** Modelo em criação: aperta na origem, arrasta para o tamanho/direção, solta para gravar. */
export function useModeloNovo(map: MapRow, kind: TipoModelo, cor: string, onCriar: (m: NovoModelo) => void) {
  const [rasc, setRasc] = useState<{ o: P; p: P } | null>(null);
  const g = gridOf(map);

  function down(p: P, e: { ctrlKey: boolean }) {
    const o = origemModelo(map, kind, p, e.ctrlKey || g.type !== 'square');
    setRasc({ o, p: o });
  }
  function move(p: P) { if (rasc) setRasc({ ...rasc, p }); }
  function up(p: P) {
    if (!rasc) return;
    setRasc(null);
    // clique sem arrastar (menos de 1/4 de célula) não cria nada
    if (dist(rasc.o, p) < g.size / 4) return;
    const m = medidaModelo(kind, rasc.o, p, g.size);
    onCriar({ kind, x: arred(rasc.o[0]), y: arred(rasc.o[1]), color: cor, ...m });
  }

  const novo = rasc ? { kind, x: rasc.o[0], y: rasc.o[1], color: cor, ...medidaModelo(kind, rasc.o, rasc.p, g.size) } : null;
  return { down, move, up, novo, criando: !!rasc, cancelar: () => setRasc(null) };
}

// ───────────── barras ─────────────

export function BarraModelo({ cor, onCor }: { cor: string; onCor: (c: string) => void }) {
  return (
    <div className="barra-nevoa barra-mesa" role="group" aria-label="Opções do modelo">
      <span>Cor</span>
      <SeletorCor cor={cor} onCor={onCor} />
    </div>
  );
}

/** opções do modelo selecionado (com Selecionar) */
export function BarraModeloSel({ t, grid, isGm, onOculto, onCor, onApagar }: {
  t: Template; grid: Grid; isGm: boolean;
  onOculto: (oculto: boolean) => void; onCor: (c: string) => void; onApagar: () => void;
}) {
  return (
    <div className="barra-nevoa barra-mesa" role="group" aria-label="Modelo selecionado">
      <strong>{NOME_MODELO[t.kind]} · {textoModelo(t, grid)}</strong>
      <SeletorCor cor={t.color} onCor={onCor} />
      {isGm && (
        <label className="check-barra">
          <input type="checkbox" checked={!t.publico} onChange={(e) => onOculto(e.target.checked)} /> Oculto
        </label>
      )}
      <button type="button" className="btn btn-mini btn-perigo" onClick={onApagar}>Excluir</button>
      <span className="estado-nevoa">Arraste para mover; Shift + arrastar muda o tamanho.</span>
    </div>
  );
}
