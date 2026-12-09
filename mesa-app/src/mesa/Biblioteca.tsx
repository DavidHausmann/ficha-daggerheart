import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '../ConfirmDialog';
import type { Member } from '../supabase';
import { caminhoMini, nomeTipo, TIPOS_ITEM, urlBiblioteca, type Biblioteca, type ItemBiblioteca, type ProgressoEnvio, type TipoItem } from '../sala/useBiblioteca';

/**
 * Miniatura de um item da biblioteca: só pede a URL assinada quando aparece na tela (IntersectionObserver).
 * Mapas usam a miniatura guardada ao enviar (o arquivo inteiro pode ter 8192 px); se ela faltar, cai no arquivo.
 */
export function Miniatura({ item, className }: { item: ItemBiblioteca; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [usarArquivo, setUsarArquivo] = useState(item.kind !== 'mapa');
  const path = usarArquivo ? item.path : caminhoMini(item);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let vivo = true;
    const pedir = () => urlBiblioteca(path).then((u) => {
      if (!vivo) return;
      if (u) setUrl(u); else if (!usarArquivo) setUsarArquivo(true);
    });
    if (!('IntersectionObserver' in window)) { pedir(); return () => { vivo = false; }; }
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); pedir(); }
    }, { rootMargin: '120px' });
    io.observe(el);
    return () => { vivo = false; io.disconnect(); };
  }, [path, usarArquivo]);
  return (
    <span ref={ref} className={`miniatura${className ? ' ' + className : ''}`} aria-hidden="true">
      {url && <img src={url} alt="" draggable={false} onError={() => { if (!usarArquivo) { setUrl(null); setUsarArquivo(true); } }} />}
    </span>
  );
}

/** Ícones simples (SVG em linha) das categorias e ações. */
export function Icone({ nome }: { nome: string }) {
  const p: Record<string, React.ReactNode> = {
    cenas: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 15l5-5 4 4 3-3 6 6" /></>,
    mapa: <><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" /><path d="M9 4v14M15 6v14" /></>,
    personagem: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4-6 8-6s7 2 8 6" /></>,
    prop: <><path d="M4 8l8-4 8 4-8 4z" /><path d="M4 8v8l8 4 8-4V8M12 12v8" /></>,
    montaria: <><path d="M4 18v-6l3-3h6l2-3 3 1-1 4 2 2v5" /><path d="M7 18v-4M17 18v-4" /></>,
    objeto: <><path d="M14 3l7 7-9 9-7-7z" /><circle cx="9" cy="14" r="1.5" /></>,
    biblioteca: <><path d="M4 4h4v16H4zM10 4h4v16h-4z" /><path d="M16 5l4-1 2 15-4 1z" /></>,
    busca: <><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></>,
    ajustes: <><circle cx="5" cy="12" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="19" cy="12" r="1.5" /></>,
    pino: <><path d="M9 3h6l-1 6 3 3H7l3-3z" /><path d="M12 12v9" /></>,
  };
  return (
    <svg className="icone" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{p[nome] ?? null}</svg>
  );
}

interface Props {
  aberta: boolean;
  onFechar: () => void;
  bib: Biblioteca;
  userId: string;
  isGm: boolean;
  members: Member[];
  /** aba inicial */
  tipoInicial?: TipoItem | null;
}

/** Biblioteca pessoal: abas por tipo, busca, envio de vários arquivos e ações de cada item. */
export function BibliotecaModal({ aberta, onFechar, bib, userId, isGm, members, tipoInicial }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const tipos = TIPOS_ITEM.filter((t) => isGm || t.id !== 'mapa');
  const [aba, setAba] = useState<TipoItem | 'todos'>('todos');
  const [busca, setBusca] = useState('');
  const [tipoEnvio, setTipoEnvio] = useState<TipoItem>(isGm ? 'mapa' : 'personagem');
  const [progresso, setProgresso] = useState<ProgressoEnvio | null>(null);
  const [apagar, setApagar] = useState<ItemBiblioteca | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  const arquivoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (aberta && !d.open) {
      d.showModal();
      bib.recarregar();
      if (tipoInicial && (isGm || tipoInicial !== 'mapa')) { setAba(tipoInicial); setTipoEnvio(tipoInicial); }
    }
    if (!aberta && d.open) d.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberta]);

  const termo = busca.trim().toLocaleLowerCase('pt-BR');
  const lista = bib.itens.filter((i) => (isGm || i.kind !== 'mapa') && (aba === 'todos' || i.kind === aba)
    && (!termo || i.name.toLocaleLowerCase('pt-BR').includes(termo)));
  const nomeDe = (uid: string) => members.find((m) => m.user_id === uid)?.display_name ?? 'outro participante';

  async function enviar(files: FileList | null) {
    if (!files?.length) return;
    const arr = [...files];
    setProgresso({ feitos: 0, total: arr.length, atual: '' });
    try {
      await bib.enviar(arr, tipoEnvio, setProgresso);
      if (aba !== 'todos' && aba !== tipoEnvio) setAba(tipoEnvio);
    } finally {
      setProgresso(null);
      if (arquivoRef.current) arquivoRef.current.value = '';
    }
  }

  return (
    <dialog ref={ref} className="dialogo dialogo-biblioteca" aria-labelledby="bib-titulo"
      onClose={(e) => { if (e.target === ref.current) onFechar(); }}
      onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <div className="bib-cab">
        <h2 id="bib-titulo">Biblioteca</h2>
        <button type="button" className="btn btn-mini" onClick={() => ref.current?.close()}>Fechar</button>
      </div>
      <p className="dica">
        {isGm
          ? 'Seus mapas (para montar cenas) e sua arte. Mapas nunca são compartilhados; a arte pode ser compartilhada com esta sala.'
          : 'Sua arte e a que outros participantes compartilharam com esta sala. Arraste da barra de baixo para o seu token para trocar a arte.'}
      </p>
      <div className="bib-barra">
        <div className="segmentado" role="tablist" aria-label="Tipo">
          <button type="button" role="tab" className="btn btn-mini" aria-selected={aba === 'todos'} aria-checked={aba === 'todos'} onClick={() => setAba('todos')}>Todos</button>
          {tipos.map((t) => (
            <button key={t.id} type="button" role="tab" className="btn btn-mini" aria-selected={aba === t.id} aria-checked={aba === t.id}
              onClick={() => { setAba(t.id); setTipoEnvio(t.id); }}>{t.plural}</button>
          ))}
        </div>
        <input type="search" className="bib-busca" placeholder="Buscar pelo nome…" aria-label="Buscar na biblioteca" value={busca}
          onChange={(e) => setBusca(e.target.value)} />
      </div>
      <div className="bib-envio">
        <label htmlFor="bib-tipo">Enviar como</label>
        <select id="bib-tipo" value={tipoEnvio} onChange={(e) => setTipoEnvio(e.target.value as TipoItem)} disabled={!!progresso}>
          {tipos.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
        </select>
        <input ref={arquivoRef} id="bib-arquivos" type="file" multiple accept="image/png,image/jpeg,image/webp" className="sr-only"
          onChange={(e) => enviar(e.target.files)} disabled={!!progresso} />
        <button type="button" className="btn btn-primario btn-mini" disabled={!!progresso} onClick={() => arquivoRef.current?.click()}>Enviar imagens…</button>
        <span className="dica">{tipoEnvio === 'mapa' ? 'Mapa: até 8192 px de lado.' : 'Arte: reduzida a 512 px, fundo transparente mantido.'}</span>
      </div>
      {progresso && (
        <div className="campo">
          <label htmlFor="bib-prog">Enviando {Math.min(progresso.feitos + 1, progresso.total)}/{progresso.total}{progresso.atual && `: ${progresso.atual}`}</label>
          <progress id="bib-prog" max={progresso.total} value={progresso.feitos} />
        </div>
      )}
      {bib.erro && <p className="erro" role="alert">{bib.erro}</p>}
      {lista.length === 0 ? (
        <p className="dica">{bib.carregando ? 'Carregando…' : termo ? 'Nada com esse nome.' : 'Nada aqui ainda. Envie imagens acima.'}</p>
      ) : (
        <ul className="bib-grade">
          {lista.map((i) => {
            const meu = i.owner === userId;
            return (
              <li key={i.id} className="bib-item">
                <Miniatura item={i} />
                {editando === i.id ? (
                  <form className="bib-renomear" onSubmit={(e) => {
                    e.preventDefault();
                    const n = String(new FormData(e.currentTarget).get('nome') ?? '');
                    bib.renomear(i.id, n).then(() => setEditando(null));
                  }}>
                    <input name="nome" defaultValue={i.name} maxLength={80} required autoFocus aria-label="Novo nome"
                      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditando(null); } }} />
                    <button className="btn btn-mini btn-primario">OK</button>
                  </form>
                ) : <span className="bib-nome" title={i.name}>{i.name}</span>}
                <span className="dica">{meu ? `${nomeTipo(i.kind)} · ${i.width}×${i.height}` : `${nomeTipo(i.kind)} · de ${nomeDe(i.owner)}`}</span>
                {meu && (
                  <div className="bib-acoes">
                    {i.kind !== 'mapa' && (
                      <select aria-label={`Tipo de ${i.name}`} value={i.kind} onChange={(e) => bib.mudarTipo(i.id, e.target.value as TipoItem)}>
                        {TIPOS_ITEM.filter((t) => t.id !== 'mapa').map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                      </select>
                    )}
                    {i.kind !== 'mapa' && (
                      <label className="check-barra">
                        <input type="checkbox" checked={i.shared_rooms.includes(bib.roomId)}
                          onChange={(e) => bib.compartilhar(i.id, e.target.checked)} />
                        Compartilhar com esta sala
                      </label>
                    )}
                    <button type="button" className="btn btn-mini" onClick={() => setEditando(i.id)}>Renomear</button>
                    <button type="button" className="btn btn-mini btn-perigo" onClick={() => setApagar(i)}>Apagar</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog open={!!apagar} title="Apagar da biblioteca"
        message={`Apagar “${apagar?.name ?? ''}”? Tokens que usam esta imagem ficam sem arte. Esta ação não pode ser desfeita.`}
        confirmLabel="Apagar" danger onConfirm={() => { if (apagar) bib.apagar(apagar); }} onClose={() => setApagar(null)} />
    </dialog>
  );
}

