import { memo, useState } from 'react';
import { dist, distPointSeg, simplify, round2, type P } from './geo';
import type { Drawing } from './tipos';

/** Anotações: traços livres sobre o mapa (qualquer participante), sem efeito em movimento ou luz. */

export const CORES_ANOTACAO = ['#e8c66a', '#ff5c5c', '#6bc7ff', '#7fd18b', '#b07cff', '#ffffff'];
export const ESPESSURAS: { valor: number; nome: string }[] = [{ valor: 3, nome: 'Fino' }, { valor: 6, nome: 'Médio' }, { valor: 12, nome: 'Grosso' }];
const MAX_PONTOS = 4000;

export interface NovoDesenho { points: P[]; color: string; width: number; publico: boolean }

export interface OpcoesAnotacao { cor: string; espessura: number; soMestre: boolean }

/** distância do ponto ao traço (px do mapa) */
export function distTraco(p: P, d: Pick<Drawing, 'points'>): number {
  let m = Infinity;
  for (let i = 1; i < d.points.length; i++) m = Math.min(m, distPointSeg(p, d.points[i - 1], d.points[i]));
  return d.points.length === 1 ? dist(p, d.points[0]) : m;
}

/** Traço em andamento (ferramenta Desenho). */
export function useTraco(op: OpcoesAnotacao, escala: number, onCriar: (d: NovoDesenho) => void) {
  const [pontos, setPontos] = useState<P[] | null>(null);

  function down(p: P) { setPontos([p]); }
  function move(p: P) {
    if (!pontos) return;
    if (dist(pontos[pontos.length - 1], p) >= 2 / escala) setPontos([...pontos, p]);
  }
  function up(p: P) {
    if (!pontos) return;
    const bruto = [...pontos, p];
    let pts = simplify(bruto, 0.8 / escala);
    // traço longo demais: simplifica mais até caber no limite do banco
    for (let eps = 2 / escala; pts.length > MAX_PONTOS; eps *= 2) pts = simplify(bruto, eps);
    // clique sem arrastar vira um ponto (dois pontos quase iguais)
    if (pts.length < 2 || (pts.length === 2 && dist(pts[0], pts[1]) < 0.5)) pts = [pts[0], [pts[0][0] + 0.5, pts[0][1]]];
    onCriar({ points: pts.map(round2), color: op.cor, width: op.espessura, publico: !op.soMestre });
    setPontos(null);
  }

  const previa = pontos && pontos.length > 0 ? (
    <polyline className="anotacao previa-anotacao" points={pontos.map((q) => q.join(',')).join(' ')} fill="none"
      stroke={op.cor} strokeWidth={op.espessura} />
  ) : null;

  return { down, move, up, previa, desenhando: !!pontos, cancelar: () => setPontos(null) };
}

// ───────────── camada ─────────────

interface PropsDesenhos {
  largura: number; altura: number;
  drawings: Drawing[];
  selId: string | null;
  w1: number;
}

/** Camada dos traços (acima dos tiles, abaixo dos tokens); memoizada. O traço em andamento vai numa camada à parte. */
export const Desenhos = memo(function Desenhos({ largura, altura, drawings, selId, w1 }: PropsDesenhos) {
  if (!drawings.length) return null;
  return (
    <svg className="camada-anotacoes" width={largura} height={altura} aria-hidden="true">
      {drawings.map((d) => (
        <polyline key={d.id} className={`anotacao${d.publico ? '' : ' privada'}${selId === d.id ? ' sel' : ''}`}
          points={d.points.map((q) => q.join(',')).join(' ')} fill="none" stroke={d.color} strokeWidth={d.width}
          strokeDasharray={d.publico ? undefined : `${d.width * 2 + 4 * w1} ${d.width * 1.5 + 4 * w1}`} />
      ))}
    </svg>
  );
});

// ───────────── barra de opções ─────────────

interface PropsBarra {
  op: OpcoesAnotacao;
  setOp: (o: OpcoesAnotacao) => void;
  isGm: boolean;
  /** quantos traços o botão de apagar levaria */
  apagaveis: number;
  onApagar: () => void;
}

export function BarraDesenho({ op, setOp, isGm, apagaveis, onApagar }: PropsBarra) {
  return (
    <div className="barra-nevoa barra-mesa" role="group" aria-label="Opções do desenho">
      <SeletorCor cor={op.cor} onCor={(cor) => setOp({ ...op, cor })} />
      <div className="segmentado" role="radiogroup" aria-label="Espessura">
        {ESPESSURAS.map((e) => (
          <button key={e.valor} type="button" className="btn btn-mini" role="radio" aria-checked={op.espessura === e.valor}
            onClick={() => setOp({ ...op, espessura: e.valor })}>{e.nome}</button>
        ))}
      </div>
      {isGm && (
        <label className="check-barra">
          <input type="checkbox" checked={op.soMestre} onChange={(e) => setOp({ ...op, soMestre: e.target.checked })} /> Só para mim
        </label>
      )}
      <button type="button" className="btn btn-mini btn-perigo" disabled={!apagaveis} onClick={onApagar}>
        {isGm ? 'Apagar todos os desenhos' : 'Apagar meus desenhos'}{apagaveis ? ` (${apagaveis})` : ''}
      </button>
    </div>
  );
}

/** cores prontas (desenho e modelos) */
export function SeletorCor({ cor, onCor }: { cor: string; onCor: (c: string) => void }) {
  return (
    <div className="cores-barra" role="radiogroup" aria-label="Cor">
      {CORES_ANOTACAO.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={cor === c} aria-label={`Cor ${c}`} className="cor-barra"
          style={{ background: c }} onClick={() => onCor(c)} />
      ))}
    </div>
  );
}
