import { useEffect, useRef, useState } from 'react';
import type { Biblioteca, ItemBiblioteca, TipoItem } from '../sala/useBiblioteca';
import { Icone, Miniatura } from './Biblioteca';
import type { MapRow } from './tipos';

/** tipo do arraste de um item da barra para o mapa (o valor é o id do item da biblioteca) */
export const MIME_ITEM = 'application/x-mesa-item';
const MIME_CAT = 'application/x-mesa-categoria';

type Cat = 'cenas' | TipoItem;
const CATS: { id: Cat; nome: string; icone: string; mestre: boolean; dica: string }[] = [
  { id: 'cenas', nome: 'Cenas', icone: 'cenas', mestre: true, dica: 'Cenas da sala: ver, mostrar aos jogadores, montar uma nova' },
  { id: 'mapa', nome: 'Mapas', icone: 'mapa', mestre: true, dica: 'Seus mapas da biblioteca (para montar cenas)' },
  { id: 'personagem', nome: 'Personagens', icone: 'personagem', mestre: false, dica: 'Arte de personagens: arraste para o mapa' },
  { id: 'prop', nome: 'Props', icone: 'prop', mestre: true, dica: 'Objetos do cenário: arraste para o mapa' },
  { id: 'montaria', nome: 'Montarias', icone: 'montaria', mestre: true, dica: 'Montarias: arraste para o mapa' },
  { id: 'objeto', nome: 'Objetos', icone: 'objeto', mestre: false, dica: 'Objetos: arraste para o mapa' },
];

interface Pref { ordem: Cat[]; ocultas: Cat[] }

function lerPref(chave: string, permitidas: Cat[]): Pref {
  try {
    const p = JSON.parse(localStorage.getItem(chave) ?? 'null') as Pref | null;
    if (p && Array.isArray(p.ordem)) {
      const ordem = [...p.ordem.filter((c) => permitidas.includes(c)), ...permitidas.filter((c) => !p.ordem.includes(c))];
      return { ordem, ocultas: (p.ocultas ?? []).filter((c) => permitidas.includes(c)) };
    }
  } catch { /* preferência corrompida: usa a padrão */ }
  return { ordem: permitidas, ocultas: [] };
}

interface Props {
  userId: string;
  isGm: boolean;
  bib: Biblioteca;
  /** cenas (registros de maps) */
  maps: MapRow[];
  activeId: string | null;
  viewId: string | null;
  /** personagens da sala (busca global: clicar seleciona o token) */
  personagens: { id: string; name: string }[];
  /** item escolhido para “clicar no mapa para pôr” */
  colocandoId: string | null;
  onColocar: (item: ItemBiblioteca | null) => void;
  onVerCena: (id: string) => void;
  onAtivarCena: (id: string) => void;
  /** painel lateral “Mapas” (enviar mapa direto, grade, escuridão, excluir) */
  onConfigurarCenas: () => void;
  onNovaCena: (itens: string[]) => void;
  onSalvarCena: (map: MapRow) => void;
  onAbrirBiblioteca: (tipo: TipoItem | null) => void;
  onEscolherPersonagem: (id: string) => void;
}

/**
 * Barra compacta sobre o mapa (todos): atalhos por categoria que abrem uma lista para cima com busca;
 * arrastar um item para o mapa cria uma instância (mestre) ou troca a arte do seu token (jogador).
 * Os atalhos podem ser reordenados (arrastando) e ocultados; a preferência fica no navegador, por pessoa.
 */
export function BarraBiblioteca(props: Props) {
  const { userId, isGm, bib, maps, activeId, viewId, colocandoId } = props;
  const permitidas = CATS.filter((c) => isGm || !c.mestre).map((c) => c.id);
  const chave = `mesa:barra:${userId}:${isGm ? 'mestre' : 'jogador'}`;
  const [pref, setPref] = useState<Pref>(() => lerPref(chave, permitidas));
  const [aberto, setAberto] = useState<Cat | 'busca' | 'ajustes' | null>(null);
  const [filtro, setFiltro] = useState('');
  const [busca, setBusca] = useState('');
  const [arrastando, setArrastando] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);

  // o papel pode mudar (mestre ↔ jogador): relê a preferência certa
  useEffect(() => { setPref(lerPref(chave, permitidas)); }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps
  function salvarPref(p: Pref) {
    setPref(p);
    try { localStorage.setItem(chave, JSON.stringify(p)); } catch { /* navegador sem armazenamento */ }
  }

  // fecha ao clicar fora ou com Esc
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => { if (!raiz.current?.contains(e.target as Node)) fechar(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') fechar(); };
    addEventListener('pointerdown', fora, true);
    addEventListener('keydown', esc);
    return () => { removeEventListener('pointerdown', fora, true); removeEventListener('keydown', esc); };
  }, [aberto]); // eslint-disable-line react-hooks/exhaustive-deps

  function fechar() { setAberto(null); setFiltro(''); setArrastando(false); }
  function abrir(c: Cat) {
    if (aberto === c) { fechar(); return; }
    setAberto(c); setFiltro('');
    if (c !== 'cenas') bib.recarregar();
  }

  const norm = (s: string) => s.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const tem = (nome: string, termo: string) => !termo || norm(nome).includes(norm(termo.trim()));
  const itensDe = (k: TipoItem) => bib.itens.filter((i) => i.kind === k && (isGm || k !== 'mapa'));

  // ───── arrastar um item para o mapa ─────
  function itemDragStart(e: React.DragEvent, i: ItemBiblioteca) {
    e.dataTransfer.setData(MIME_ITEM, i.id);
    e.dataTransfer.effectAllowed = 'copy';
    // a lista não some durante o arraste (tirar a origem do DOM cancelaria o arraste em alguns navegadores)
    setArrastando(true);
  }

  function linhaItem(i: ItemBiblioteca) {
    const mapa = i.kind === 'mapa';
    const sel = colocandoId === i.id;
    return (
      <li key={i.id}>
        <button type="button" className={`barra-item${sel ? ' sel' : ''}`} draggable={!mapa}
          title={mapa ? 'Montar uma cena nova com este mapa' : sel ? 'Clique no mapa para pôr (Esc cancela)' : 'Arraste para o mapa, ou clique e depois clique no mapa'}
          onDragStart={(e) => itemDragStart(e, i)} onDragEnd={fechar}
          onClick={() => {
            if (mapa) { props.onNovaCena([i.id]); fechar(); return; }
            props.onColocar(sel ? null : i);
            fechar();
          }}>
          <Miniatura item={i} />
          <span className="barra-item-nome">{i.name}</span>
          {i.owner !== userId && <span className="selo">compartilhado</span>}
        </button>
      </li>
    );
  }

  function listaCenas(termo: string) {
    const l = maps.filter((m) => tem(m.name, termo));
    if (!l.length) return <p className="dica">{maps.length ? 'Nenhuma cena com esse nome.' : 'Nenhuma cena ainda.'}</p>;
    return (
      <ul className="barra-lista">
        {l.map((m) => (
          <li key={m.id} className={`barra-cena${m.id === viewId ? ' vendo' : ''}`}>
            <button type="button" className="link barra-item-nome" onClick={() => { props.onVerCena(m.id); fechar(); }} aria-current={m.id === viewId}>
              {m.name}
            </button>
            <span className="barra-cena-acoes">
              {!m.ready && <span className="selo">processando</span>}
              {m.id === activeId
                ? <span className="selo selo-mestre">Jogadores veem</span>
                : <button type="button" className="btn btn-mini" disabled={!m.ready} onClick={() => props.onAtivarCena(m.id)}>Mostrar</button>}
              {m.ready && !m.composicao?.length && (
                <button type="button" className="btn btn-mini" title="Guarda a imagem desta cena nos seus mapas da biblioteca"
                  onClick={() => { props.onSalvarCena(m); fechar(); }}>Salvar na biblioteca</button>
              )}
            </span>
          </li>
        ))}
      </ul>
    );
  }

  function conteudo(c: Cat) {
    if (c === 'cenas') {
      return (
        <>
          <div className="barra-lista-acoes">
            <button type="button" className="btn btn-mini btn-primario" onClick={() => { props.onNovaCena([]); fechar(); }}>Nova cena a partir de mapas…</button>
            <button type="button" className="btn btn-mini" onClick={() => { props.onConfigurarCenas(); fechar(); }}>Enviar mapa, grade e escuridão…</button>
          </div>
          {listaCenas(filtro)}
        </>
      );
    }
    const l = itensDe(c).filter((i) => tem(i.name, filtro));
    return (
      <>
        {l.length ? <ul className="barra-lista">{l.map(linhaItem)}</ul>
          : <p className="dica">{bib.carregando ? 'Carregando…' : filtro ? 'Nada com esse nome.' : 'Nada aqui ainda.'}</p>}
        <div className="barra-lista-acoes">
          <button type="button" className="btn btn-mini" onClick={() => { props.onAbrirBiblioteca(c); fechar(); }}>Enviar e organizar…</button>
          {c === 'mapa' && <button type="button" className="btn btn-mini" onClick={() => { props.onNovaCena([]); fechar(); }}>Nova cena…</button>}
        </div>
      </>
    );
  }

  function resultadosBusca() {
    const termo = busca;
    const itens = bib.itens.filter((i) => permitidas.includes(i.kind) && !pref.ocultas.includes(i.kind) && tem(i.name, termo));
    const cenas = isGm ? maps.filter((m) => tem(m.name, termo)) : [];
    const pers = props.personagens.filter((p) => tem(p.name, termo));
    if (!itens.length && !cenas.length && !pers.length) return <p className="dica">Nada encontrado.</p>;
    return (
      <>
        {itens.length > 0 && <><h3>Biblioteca</h3><ul className="barra-lista">{itens.slice(0, 40).map(linhaItem)}</ul></>}
        {cenas.length > 0 && <><h3>Cenas</h3>{listaCenas(termo)}</>}
        {pers.length > 0 && (
          <>
            <h3>Personagens da sala</h3>
            <ul className="barra-lista">
              {pers.map((p) => (
                <li key={p.id}><button type="button" className="link barra-item-nome" onClick={() => { props.onEscolherPersonagem(p.id); fechar(); }}>{p.name}</button></li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  }

  // ───── reordenar os atalhos arrastando ─────
  function catDrop(e: React.DragEvent, alvo: Cat) {
    const c = e.dataTransfer.getData(MIME_CAT) as Cat;
    if (!c || c === alvo) return;
    e.preventDefault();
    const ordem = pref.ordem.filter((x) => x !== c);
    ordem.splice(ordem.indexOf(alvo), 0, c);
    salvarPref({ ...pref, ordem });
  }

  const visiveis = pref.ordem.filter((c) => !pref.ocultas.includes(c));
  const catAberta = aberto && aberto !== 'busca' && aberto !== 'ajustes' ? CATS.find((c) => c.id === aberto) : undefined;

  return (
    <div ref={raiz} className="barra-biblioteca" role="toolbar" aria-label="Biblioteca e cenas">
      {aberto && (
        <div className={`barra-gaveta${arrastando ? ' arrastando' : ''}`} role="dialog" aria-label={catAberta?.nome ?? (aberto === 'busca' ? 'Busca' : 'Atalhos')}>
          {catAberta && (
            <>
              <div className="barra-gaveta-cab">
                <strong>{catAberta.nome}</strong>
                <input type="search" placeholder="Filtrar…" aria-label={`Filtrar ${catAberta.nome}`} value={filtro} autoFocus
                  onChange={(e) => setFiltro(e.target.value)} />
              </div>
              {conteudo(catAberta.id)}
            </>
          )}
          {aberto === 'busca' && resultadosBusca()}
          {aberto === 'ajustes' && (
            <fieldset className="barra-ajustes">
              <legend>Atalhos visíveis</legend>
              {pref.ordem.map((c) => {
                const d = CATS.find((x) => x.id === c)!;
                return (
                  <label key={c} className="check-barra">
                    <input type="checkbox" checked={!pref.ocultas.includes(c)}
                      onChange={(e) => salvarPref({ ...pref, ocultas: e.target.checked ? pref.ocultas.filter((x) => x !== c) : [...pref.ocultas, c] })} />
                    {d.nome}
                  </label>
                );
              })}
              <p className="dica">Arraste os botões da barra para mudar a ordem.</p>
              <button type="button" className="btn btn-mini" onClick={() => salvarPref({ ordem: permitidas, ocultas: [] })}>Restaurar padrão</button>
            </fieldset>
          )}
        </div>
      )}
      {visiveis.map((c) => {
        const d = CATS.find((x) => x.id === c)!;
        return (
          <button key={c} type="button" className="btn btn-mini barra-cat" aria-pressed={aberto === c} title={`${d.nome}: ${d.dica}`} aria-label={d.nome}
            draggable onDragStart={(e) => { e.dataTransfer.setData(MIME_CAT, c); e.dataTransfer.effectAllowed = 'move'; }}
            onDragOver={(e) => { if (e.dataTransfer.types.includes(MIME_CAT)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } }}
            onDrop={(e) => catDrop(e, c)}
            onClick={() => abrir(c)}>
            <Icone nome={d.icone} />
          </button>
        );
      })}
      <label className="barra-busca">
        <Icone nome="busca" />
        <input type="search" placeholder="Buscar…" aria-label="Buscar em tudo" value={busca}
          onFocus={() => { if (busca.trim()) setAberto('busca'); }}
          onChange={(e) => { setBusca(e.target.value); setAberto(e.target.value.trim() ? 'busca' : null); }} />
      </label>
      <button type="button" className="btn btn-mini barra-cat" title="Biblioteca: enviar e organizar imagens" aria-label="Biblioteca"
        onClick={() => { props.onAbrirBiblioteca(catAberta && catAberta.id !== 'cenas' ? catAberta.id as TipoItem : null); fechar(); }}>
        <Icone nome="biblioteca" />
      </button>
      <button type="button" className="btn btn-mini barra-cat" aria-pressed={aberto === 'ajustes'} title="Mostrar, ocultar ou reordenar atalhos" aria-label="Ajustar atalhos"
        onClick={() => (aberto === 'ajustes' ? fechar() : setAberto('ajustes'))}>
        <Icone nome="ajustes" />
      </button>
    </div>
  );
}
