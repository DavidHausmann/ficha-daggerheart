import { useState } from 'react';
import { dist, type P } from './geo';
import type { Nevoa } from './useNevoa';

export type FormaNevoa = 'pincel' | 'retangulo' | 'poligono';
export interface OpcoesNevoa { revelar: boolean; forma: FormaNevoa; raio: number; dureza: number }

type Traco =
  | { tipo: 'pincel'; ult: P }
  | { tipo: 'retangulo'; a: P; b: P }
  | { tipo: 'poligono'; pts: P[]; cursor: P | null }
  | null;

/** Pinta direto na máscara (o mestre vê na hora) e agenda o salvamento ao soltar. */
export function usePincelNevoa(nevoa: Nevoa, op: OpcoesNevoa, escala: number) {
  const [traco, setTraco] = useState<Traco>(null);
  const [cursor, setCursor] = useState<P | null>(null);
  const mk = nevoa.mascara;
  const ima = 10 / escala;

  function fecharPoligono(pts: P[]) {
    if (mk && pts.length >= 3) { mk.forma(pts, op.revelar); nevoa.editada(); }
    setTraco(null);
  }

  function down(p: P, e: { detail: number }) {
    if (!mk) return;
    if (op.forma === 'pincel') { mk.pincel(p, p, op.raio, op.dureza, op.revelar); setTraco({ tipo: 'pincel', ult: p }); }
    else if (op.forma === 'retangulo') setTraco({ tipo: 'retangulo', a: p, b: p });
    else {
      if (traco?.tipo !== 'poligono') { setTraco({ tipo: 'poligono', pts: [p], cursor: p }); return; }
      if (traco.pts.length >= 3 && (dist(p, traco.pts[0]) <= ima || e.detail >= 2)) return fecharPoligono(traco.pts);
      setTraco({ ...traco, pts: [...traco.pts, p] });
    }
  }

  function move(p: P) {
    setCursor(p);
    if (!mk || !traco) return;
    if (traco.tipo === 'pincel') {
      if (dist(p, traco.ult) < 1 / escala) return;
      mk.pincel(traco.ult, p, op.raio, op.dureza, op.revelar);
      setTraco({ tipo: 'pincel', ult: p });
    } else if (traco.tipo === 'retangulo') setTraco({ ...traco, b: p });
    else setTraco({ ...traco, cursor: p });
  }

  function up(p: P) {
    if (!mk || !traco) return;
    if (traco.tipo === 'pincel') { nevoa.editada(); setTraco(null); }
    else if (traco.tipo === 'retangulo') {
      const [a, b] = [traco.a, p];
      if (Math.abs(a[0] - b[0]) * escala >= 3 && Math.abs(a[1] - b[1]) * escala >= 3) {
        mk.forma([a, [b[0], a[1]], b, [a[0], b[1]]], op.revelar);
        nevoa.editada();
      }
      setTraco(null);
    }
  }

  function key(e: { key: string }): boolean {
    if (traco?.tipo !== 'poligono') return false;
    if (e.key === 'Escape') { setTraco(null); return true; }
    if (e.key === 'Enter' || e.key === 'c' || e.key === 'C') { fecharPoligono(traco.pts); return true; }
    if (e.key === 'Backspace') { const pts = traco.pts.slice(0, -1); setTraco(pts.length ? { ...traco, pts } : null); return true; }
    return false;
  }

  const w = 2 / escala;
  let previa: React.ReactNode = null;
  if (traco?.tipo === 'retangulo') {
    previa = <rect className="previa-nevoa" x={Math.min(traco.a[0], traco.b[0])} y={Math.min(traco.a[1], traco.b[1])}
      width={Math.abs(traco.b[0] - traco.a[0])} height={Math.abs(traco.b[1] - traco.a[1])} strokeWidth={w} />;
  } else if (traco?.tipo === 'poligono') {
    const pts = traco.cursor ? [...traco.pts, traco.cursor] : traco.pts;
    previa = <polygon className="previa-nevoa" points={pts.map((q) => q.join(',')).join(' ')} strokeWidth={w} />;
  } else if (op.forma === 'pincel' && cursor) {
    previa = (
      <g className="previa-nevoa pincel">
        <circle cx={cursor[0]} cy={cursor[1]} r={op.raio} strokeWidth={w} />
        <circle cx={cursor[0]} cy={cursor[1]} r={op.raio * op.dureza} strokeWidth={w} strokeDasharray={`${4 * w} ${3 * w}`} />
      </g>
    );
  }
  return { down, move, up, key, previa, desenhando: !!traco, cancelar: () => setTraco(null), sair: () => { setTraco(null); setCursor(null); } };
}

/** barra de opções da névoa (aparece com a ferramenta Névoa) */
export function BarraNevoa({ nevoa, op, setOp, unidade }: { nevoa: Nevoa; op: OpcoesNevoa; setOp: (o: OpcoesNevoa) => void; unidade: number }) {
  if (!nevoa.ligada) {
    return (
      <div className="barra-nevoa" role="group" aria-label="Névoa">
        <span>A névoa está desligada neste mapa: os jogadores veem tudo. Ligada pela primeira vez, ela começa cobrindo o mapa inteiro; religada, volta como estava.</span>
        <button type="button" className="btn btn-mini btn-primario" onClick={() => nevoa.ligar(true)}>Ligar névoa</button>
        {nevoa.erro && <span className="erro" role="alert">{nevoa.erro}</span>}
      </div>
    );
  }
  const formas: [FormaNevoa, string][] = [['pincel', 'Pincel'], ['retangulo', 'Retângulo'], ['poligono', 'Polígono']];
  return (
    <div className="barra-nevoa" role="group" aria-label="Opções da névoa">
      <div className="segmentado" role="radiogroup" aria-label="Modo">
        <button type="button" className="btn btn-mini" role="radio" aria-checked={op.revelar} onClick={() => setOp({ ...op, revelar: true })}>Revelar</button>
        <button type="button" className="btn btn-mini" role="radio" aria-checked={!op.revelar} onClick={() => setOp({ ...op, revelar: false })}>Cobrir</button>
      </div>
      <div className="segmentado" role="radiogroup" aria-label="Forma">
        {formas.map(([f, nome]) => (
          <button key={f} type="button" className="btn btn-mini" role="radio" aria-checked={op.forma === f} onClick={() => setOp({ ...op, forma: f })}>{nome}</button>
        ))}
      </div>
      {op.forma === 'pincel' && (
        <>
          <label>Raio <input type="range" min={Math.round(unidade / 4)} max={unidade * 6} step={1} value={op.raio}
            onChange={(e) => setOp({ ...op, raio: Number(e.target.value) })} /></label>
          <label>Dureza <input type="range" min={0} max={100} step={5} value={Math.round(op.dureza * 100)}
            onChange={(e) => setOp({ ...op, dureza: Number(e.target.value) / 100 })} />
            <output>{Math.round(op.dureza * 100)}%</output></label>
        </>
      )}
      <button type="button" className="btn btn-mini" onClick={() => { nevoa.mascara?.preencher(true); nevoa.editada(); }}>Revelar tudo</button>
      <button type="button" className="btn btn-mini" onClick={() => { nevoa.mascara?.preencher(false); nevoa.editada(); }}>Cobrir tudo</button>
      <button type="button" className="btn btn-mini" onClick={() => nevoa.ligar(false)}>Desligar névoa</button>
      <span className="estado-nevoa" role="status">{nevoa.salvando ? 'Salvando…' : nevoa.erro ? '' : 'Salvo'}</span>
      {nevoa.erro && <span className="erro" role="alert">{nevoa.erro}</span>}
    </div>
  );
}
