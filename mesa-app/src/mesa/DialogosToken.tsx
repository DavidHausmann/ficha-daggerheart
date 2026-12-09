import { useEffect, useRef, useState } from 'react';
import { Miniatura } from './Biblioteca';
import { nomeTipo, type ItemBiblioteca } from '../sala/useBiblioteca';
import type { Anexo, Token } from './tipos';

/** Diálogos abertos pelo menu de contexto do token. */
export type PedidoDialogo =
  | { tipo: 'imagem'; token: Token }
  | { tipo: 'luz'; token: Token }
  | { tipo: 'visao'; token: Token }
  | { tipo: 'anexos'; token: Token }
  | null;

export type LuzToken = Pick<Token, 'light' | 'light_angle' | 'light_dir'>;

export const MAX_ANEXOS = 8;

interface Props {
  pedido: PedidoDialogo;
  /** arte visível da biblioteca (sem mapas) */
  itens: ItemBiblioteca[];
  onFechar: () => void;
  onImagem: (t: Token, item: ItemBiblioteca | null) => void;
  onLuz: (t: Token, luz: LuzToken) => void;
  onVisao: (t: Token, vision: number) => void;
  onAnexos: (t: Token, anexos: Anexo[]) => void;
}

const num = (v: FormDataEntryValue | null, min: number, max: number, d: number) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};

/** Um único <dialog> modal (foco, Esc e camada superior do navegador); o conteúdo muda conforme o pedido. */
export function DialogosToken({ pedido, itens, onFechar, onImagem, onLuz, onVisao, onAnexos }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (pedido && !d.open) d.showModal();
    if (!pedido && d.open) d.close();
  }, [pedido]);
  const fechar = () => ref.current?.close();
  const t = pedido?.token;
  const titulo = !pedido || !t ? '' : {
    imagem: `Trocar imagem — ${t.name}`,
    luz: `Luz de ${t.name}`,
    visao: `Visão de ${t.name}`,
    anexos: `Equipamentos de ${t.name}`,
  }[pedido.tipo];

  return (
    <dialog ref={ref} className={`dialogo${pedido?.tipo === 'imagem' || pedido?.tipo === 'anexos' ? ' dialogo-escolha' : ''}`}
      aria-labelledby="dlg-token-titulo" onClose={onFechar}
      onClick={(e) => { if (e.target === ref.current) fechar(); }}>
      {pedido && t && (
        <>
          <h2 id="dlg-token-titulo">{titulo}</h2>
          {pedido.tipo === 'imagem' && <EscolhaImagem key={t.id} itens={itens} atual={t.image_path}
            onEscolher={(i) => { onImagem(t, i); fechar(); }} onCancelar={fechar} />}
          {pedido.tipo === 'luz' && <FormLuz key={t.id} t={t} onSalvar={(l) => { onLuz(t, l); fechar(); }} onCancelar={fechar} />}
          {pedido.tipo === 'visao' && (
            <form onSubmit={(e) => { e.preventDefault(); onVisao(t, num(new FormData(e.currentTarget).get('visao'), 0, 100, t.vision)); fechar(); }}>
              <p>Visão no escuro, em células (0 = só enxerga o que estiver iluminado). Vale com a escuridão do mapa ligada.</p>
              <div className="campo">
                <label htmlFor="dlg-visao">Visão (células)</label>
                <input id="dlg-visao" name="visao" type="number" inputMode="decimal" min={0} max={100} step={0.5} defaultValue={t.vision} autoFocus />
              </div>
              <div className="acoes">
                <button type="button" className="btn" onClick={fechar}>Cancelar</button>
                <button className="btn btn-primario">Salvar</button>
              </div>
            </form>
          )}
          {pedido.tipo === 'anexos' && <FormAnexos key={t.id} t={t} itens={itens} onSalvar={(a) => { onAnexos(t, a); fechar(); }} onCancelar={fechar} />}
        </>
      )}
    </dialog>
  );
}

function GradeItens({ itens, sel, onEscolher }: { itens: ItemBiblioteca[]; sel: string | null; onEscolher: (i: ItemBiblioteca) => void }) {
  const [busca, setBusca] = useState('');
  const b = busca.trim().toLowerCase();
  const vis = b ? itens.filter((i) => i.name.toLowerCase().includes(b)) : itens;
  return (
    <>
      {itens.length > 6 && (
        <input type="search" className="bib-busca" placeholder="Buscar…" aria-label="Buscar na biblioteca" value={busca} onChange={(e) => setBusca(e.target.value)} />
      )}
      {itens.length === 0
        ? <p className="dica">Nada na biblioteca ainda: envie arte pela Biblioteca (barra de baixo).</p>
        : (
          <ul className="bib-grade escolha-grade" role="listbox" aria-label="Arte da biblioteca">
            {vis.map((i) => (
              <li key={i.id} role="option" aria-selected={sel === i.id}>
                <button type="button" className="bib-item escolha-item" aria-pressed={sel === i.id} onClick={() => onEscolher(i)}
                  title={`${i.name} (${nomeTipo(i.kind)})`}>
                  <Miniatura item={i} />
                  <span className="bib-nome">{i.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </>
  );
}

function EscolhaImagem({ itens, atual, onEscolher, onCancelar }: {
  itens: ItemBiblioteca[]; atual: string | null; onEscolher: (i: ItemBiblioteca | null) => void; onCancelar: () => void;
}) {
  const atualId = itens.find((i) => 'lib:' + i.path === atual)?.id ?? null;
  return (
    <>
      <GradeItens itens={itens} sel={atualId} onEscolher={onEscolher} />
      <div className="acoes">
        {atual && <button type="button" className="btn btn-perigo" onClick={() => onEscolher(null)}>Remover imagem</button>}
        <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
      </div>
    </>
  );
}

function FormLuz({ t, onSalvar, onCancelar }: { t: Token; onSalvar: (l: LuzToken) => void; onCancelar: () => void }) {
  const [cone, setCone] = useState(t.light > 0 && t.light_angle < 360);
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      onSalvar({
        light: num(f.get('raio'), 0, 100, 2),
        light_angle: cone ? num(f.get('angulo'), 1, 359, 90) : 360,
        light_dir: cone ? num(f.get('direcao'), -360, 360, 0) : t.light_dir,
      });
    }}>
      <p>A luz anda com o token. Vale com a escuridão do mapa ligada. Alcance 0 apaga.</p>
      <fieldset className="segmentado-radio">
        <legend>Tipo</legend>
        <label><input type="radio" name="tipo" checked={!cone} onChange={() => setCone(false)} /> Radial</label>
        <label><input type="radio" name="tipo" checked={cone} onChange={() => setCone(true)} /> Cone</label>
      </fieldset>
      <div className="campo">
        <label htmlFor="dlg-luz-raio">Alcance (células)</label>
        <input id="dlg-luz-raio" name="raio" type="number" inputMode="decimal" min={0} max={100} step={0.5} defaultValue={t.light || 2} autoFocus />
      </div>
      {cone && (
        <div className="linha">
          <div className="campo">
            <label htmlFor="dlg-luz-ang">Abertura (°)</label>
            <input id="dlg-luz-ang" name="angulo" type="number" min={1} max={359} step={1} defaultValue={t.light_angle < 360 ? t.light_angle : 60} list="dlg-luz-angs" />
            <datalist id="dlg-luz-angs"><option value="60" /><option value="90" /><option value="120" /></datalist>
          </div>
          <div className="campo">
            <label htmlFor="dlg-luz-dir">Direção (°; 0 = direita, 90 = baixo)</label>
            <input id="dlg-luz-dir" name="direcao" type="number" min={-360} max={360} step={5} defaultValue={t.light_dir} />
          </div>
        </div>
      )}
      <div className="acoes">
        <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
        <button className="btn btn-primario">Salvar</button>
      </div>
    </form>
  );
}

function FormAnexos({ t, itens, onSalvar, onCancelar }: { t: Token; itens: ItemBiblioteca[]; onSalvar: (a: Anexo[]) => void; onCancelar: () => void }) {
  const [lista, setLista] = useState<Anexo[]>(() => [...(t.anexos ?? [])]);
  const [nome, setNome] = useState('');
  const [img, setImg] = useState<ItemBiblioteca | null>(null);
  const cheio = lista.length >= MAX_ANEXOS;

  function adicionar() {
    const n = (nome.trim() || img?.name || '').slice(0, 40);
    if (!n || cheio) return;
    setLista((l) => [...l, img ? { nome: n, img: 'lib:' + img.path } : { nome: n }]);
    setNome('');
    setImg(null);
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); onSalvar(lista); }}>
      <p>Até {MAX_ANEXOS} equipamentos aparecem como ícones pequenos no token.</p>
      {lista.length > 0 && (
        <ul className="lista-anexos">
          {lista.map((a, i) => (
            <li key={i}>
              <span>{a.nome}{a.img ? ' (com imagem)' : ''}</span>
              <button type="button" className="btn btn-mini btn-perigo" aria-label={`Remover ${a.nome}`}
                onClick={() => setLista((l) => l.filter((_, j) => j !== i))}>Remover</button>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="grade-campos" disabled={cheio}>
        <legend>Novo equipamento{cheio ? ' (limite atingido)' : ''}</legend>
        <div className="campo">
          <label htmlFor="dlg-anexo-nome">Nome</label>
          <input id="dlg-anexo-nome" value={nome} maxLength={40} autoComplete="off" onChange={(e) => setNome(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); adicionar(); } }} />
        </div>
        <p className="dica">Imagem (opcional){img ? `: ${img.name}` : ''}</p>
        <GradeItens itens={itens} sel={img?.id ?? null} onEscolher={(i) => setImg((cur) => (cur?.id === i.id ? null : i))} />
        <div className="acoes">
          <button type="button" className="btn btn-mini" onClick={adicionar} disabled={cheio || !(nome.trim() || img)}>Adicionar à lista</button>
        </div>
      </fieldset>
      <div className="acoes">
        <button type="button" className="btn" onClick={onCancelar}>Cancelar</button>
        <button className="btn btn-primario">Salvar</button>
      </div>
    </form>
  );
}
