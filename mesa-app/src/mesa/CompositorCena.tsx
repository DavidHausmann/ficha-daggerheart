import { useEffect, useRef, useState } from 'react';
import { errorText } from '../supabase';
import { baixarItem, type Biblioteca } from '../sala/useBiblioteca';
import { Miniatura } from './Biblioteca';
import { enviarCena, FUNDO_CENA, MAX_LADO, tileCanvas, type Progresso } from './tiles';
import type { ParteCena } from './tipos';

const MAX_PARTES = 12;
const PASSO = 50;
const PREVIA_L = 560, PREVIA_A = 340;

type Peca = { item: string; x: number; y: number };

interface Props {
  aberto: boolean;
  /** mapas já marcados ao abrir */
  iniciais: string[];
  bib: Biblioteca;
  roomId: string;
  onFechar: () => void;
  onCriada: (mapId: string) => void;
}

/**
 * Nova cena a partir de mapas da biblioteca (mestre): escolhe de 1 a 12 mapas, arrasta cada um na prévia
 * para posicionar, dá um nome; o navegador compõe tudo numa imagem (fundo escuro) e envia como uma cena comum.
 */
export function CompositorCena({ aberto, iniciais, bib, roomId, onFechar, onCriada }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pecas, setPecas] = useState<Peca[]>([]);
  const [nome, setNome] = useState('');
  const [encaixe, setEncaixe] = useState(true);
  const [progresso, setProgresso] = useState<Progresso | null>(null);
  const [etapa, setEtapa] = useState('');
  const [erro, setErro] = useState('');
  const drag = useRef<{ i: number; ptr: number; sx: number; sy: number; ox: number; oy: number; esc: number } | null>(null);
  const [escCongelada, setEscCongelada] = useState<number | null>(null);
  const mapas = bib.itens.filter((i) => i.kind === 'mapa');
  const porId = new Map(mapas.map((m) => [m.id, m]));

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberto && !d.open) {
      d.showModal();
      bib.recarregar();
      setErro(''); setProgresso(null);
      const ps: Peca[] = [];
      let x = 0;
      for (const id of iniciais.slice(0, MAX_PARTES)) {
        const m = bib.itens.find((i) => i.id === id);
        if (!m) continue;
        ps.push({ item: id, x, y: 0 });
        x += m.width;
      }
      setPecas(ps);
      setNome(ps.length === 1 ? bib.itens.find((i) => i.id === ps[0].item)?.name ?? '' : '');
    }
    if (!aberto && d.open) d.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  // peças cujo mapa sumiu da biblioteca (apagado em outra aba) saem da montagem
  const validas = pecas.filter((p) => porId.has(p.item));
  const dims = (p: Peca) => porId.get(p.item)!;
  const W = Math.max(1, ...validas.map((p) => p.x + dims(p).width));
  const H = Math.max(1, ...validas.map((p) => p.y + dims(p).height));
  // sobra à direita e embaixo para dar onde arrastar
  const escCalc = Math.min(PREVIA_L / (W * 1.3), PREVIA_A / (H * 1.3));
  const esc = escCongelada ?? escCalc;
  const k = Math.min(1, MAX_LADO / Math.max(W, H));

  function alternar(id: string, on: boolean) {
    if (on) {
      if (validas.length >= MAX_PARTES) { setErro(`No máximo ${MAX_PARTES} mapas por cena.`); return; }
      setPecas([...validas, { item: id, x: validas.length ? W : 0, y: 0 }]);
      if (!nome && !validas.length) setNome(porId.get(id)?.name ?? '');
    } else setPecas(validas.filter((p) => p.item !== id));
    setErro('');
  }
  const encaixar = (v: number) => Math.max(0, encaixe ? Math.round(v / PASSO) * PASSO : Math.round(v));
  function mover(i: number, x: number, y: number) {
    const id = validas[i]?.item;
    setPecas((l) => l.map((p) => (p.item === id ? { ...p, x: encaixar(x), y: encaixar(y) } : p)));
  }

  function down(e: React.PointerEvent, i: number) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = validas[i];
    drag.current = { i, ptr: e.pointerId, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, esc };
    setEscCongelada(esc);
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || d.ptr !== e.pointerId) return;
    mover(d.i, d.ox + (e.clientX - d.sx) / d.esc, d.oy + (e.clientY - d.sy) / d.esc);
  }
  function up(e: React.PointerEvent) {
    if (drag.current?.ptr !== e.pointerId) return;
    drag.current = null;
    setEscCongelada(null);
  }
  function tecla(e: React.KeyboardEvent, i: number) {
    const passo = e.shiftKey ? PASSO * 4 : PASSO;
    const d: Record<string, [number, number]> = { ArrowLeft: [-passo, 0], ArrowRight: [passo, 0], ArrowUp: [0, -passo], ArrowDown: [0, passo] };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    const p = validas[i];
    mover(i, p.x + v[0], p.y + v[1]);
  }

  async function criar(e: React.FormEvent) {
    e.preventDefault();
    if (!validas.length) { setErro('Escolha pelo menos um mapa.'); return; }
    const n = nome.trim().slice(0, 80);
    if (!n) { setErro('Dê um nome à cena.'); return; }
    setErro('');
    // encosta no canto (0,0)
    const mx = Math.min(...validas.map((p) => p.x)), my = Math.min(...validas.map((p) => p.y));
    const partes = validas.map((p) => ({ ...p, x: p.x - mx, y: p.y - my }));
    const w = Math.max(...partes.map((p) => p.x + dims(p).width)), h = Math.max(...partes.map((p) => p.y + dims(p).height));
    const kk = Math.min(1, MAX_LADO / Math.max(w, h));
    const bmps: ImageBitmap[] = [];
    try {
      setEtapa('Baixando os mapas…');
      setProgresso({ feitos: 0, total: partes.length });
      for (const [i, p] of partes.entries()) {
        bmps.push(await baixarItem(dims(p)));
        setProgresso({ feitos: i + 1, total: partes.length });
      }
      setEtapa('Montando a cena…');
      const cw = Math.max(1, Math.round(w * kk)), ch = Math.max(1, Math.round(h * kk));
      const c = tileCanvas(cw, ch);
      const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = FUNDO_CENA;
      ctx.fillRect(0, 0, cw, ch);
      const composicao: ParteCena[] = partes.map((p, i) => {
        const it = dims(p);
        const r = { item: p.item, x: p.x * kk, y: p.y * kk, w: it.width * kk, h: it.height * kk };
        ctx.drawImage(bmps[i], r.x, r.y, r.w, r.h);
        return { item: r.item, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
      });
      bmps.forEach((b) => b.close());
      bmps.length = 0;
      setEtapa('Cortando e enviando…');
      const id = await enviarCena(c, roomId, n, setProgresso, composicao);
      onCriada(id);
      ref.current?.close();
    } catch (err) {
      setErro(errorText(err));
    } finally {
      bmps.forEach((b) => b.close());
      setProgresso(null);
      setEtapa('');
    }
  }

  const ocupado = !!progresso;
  return (
    <dialog ref={ref} className="dialogo dialogo-compositor" aria-labelledby="comp-titulo"
      onClose={(e) => { if (e.target === ref.current) onFechar(); }}
      onCancel={(e) => { if (ocupado) e.preventDefault(); }}>
      <form onSubmit={criar}>
        <div className="bib-cab">
          <h2 id="comp-titulo">Nova cena a partir de mapas</h2>
          <button type="button" className="btn btn-mini" disabled={ocupado} onClick={() => ref.current?.close()}>Fechar</button>
        </div>
        <div className="comp-corpo">
          <div className="comp-lista">
            <p className="dica">Marque de 1 a {MAX_PARTES} mapas ({validas.length} escolhidos). A ordem em que marcou é a de cima.</p>
            {mapas.length === 0 ? <p className="dica">Nenhum mapa na biblioteca. Envie pela Biblioteca (tipo Mapa) ou salve uma cena existente.</p> : (
              <ul className="bib-grade comp-mapas">
                {mapas.map((m) => (
                  <li key={m.id} className="bib-item">
                    <label className="check-barra">
                      <input type="checkbox" checked={validas.some((p) => p.item === m.id)} disabled={ocupado}
                        onChange={(e) => alternar(m.id, e.target.checked)} />
                      <Miniatura item={m} />
                      <span className="bib-nome" title={m.name}>{m.name}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="comp-direita">
            <div className="comp-previa" style={{ width: PREVIA_L, height: PREVIA_A }} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              {validas.map((p, i) => {
                const it = dims(p);
                return (
                  <div key={p.item} className="comp-peca" tabIndex={0} role="button"
                    aria-label={`${it.name}: posição ${p.x}, ${p.y}. Arraste ou use as setas.`}
                    style={{ left: p.x * esc, top: p.y * esc, width: it.width * esc, height: it.height * esc, zIndex: i + 1 }}
                    onPointerDown={(e) => down(e, i)} onKeyDown={(e) => tecla(e, i)}>
                    <Miniatura item={it} />
                    <span className="comp-peca-nome">{it.name}</span>
                  </div>
                );
              })}
              {!validas.length && <p className="dica comp-vazio">Marque mapas à esquerda.</p>}
            </div>
            <p className="dica">
              Cena: {Math.round(W * k)}×{Math.round(H * k)} px{k < 1 ? ` (reduzida para caber em ${MAX_LADO} px)` : ''}.
              Áreas vazias ficam escuras.
            </p>
            <label className="check-barra"><input type="checkbox" checked={encaixe} onChange={(e) => setEncaixe(e.target.checked)} /> Encaixar de {PASSO} em {PASSO} px</label>
            <div className="campo">
              <label htmlFor="comp-nome">Nome da cena</label>
              <input id="comp-nome" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} disabled={ocupado} autoComplete="off" />
            </div>
            {progresso && (
              <div className="campo">
                <label htmlFor="comp-prog">{etapa} {progresso.feitos}/{progresso.total}</label>
                <progress id="comp-prog" max={progresso.total} value={progresso.feitos} />
              </div>
            )}
            {erro && <p className="erro" role="alert">{erro}</p>}
            <div className="acoes">
              <button className="btn btn-primario" disabled={ocupado || !validas.length}>{ocupado ? 'Criando…' : 'Criar cena'}</button>
            </div>
          </div>
        </div>
      </form>
    </dialog>
  );
}
