import { useMemo, useState } from 'react';
import type { Member } from '../supabase';
import type { Recurso } from '../conector/regras';
import { textoEvento, type Ficha, type Fichas } from './useFichas';

const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const iniciais = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

/** Uma trilha de caixas: `cheias` de `total` (PV/Estresse/Armadura marcados, Esperança disponível). */
function Trilha({ nome, r, tipo, rotulo }: { nome: string; r: Recurso; tipo: string; rotulo: string }) {
  const total = Math.min(Math.max(0, r.max), 20);
  const cheias = Math.min(Math.max(0, r.atual), total);
  return (
    <div className={`trilha trilha-${tipo}`}>
      <span className="trilha-nome">{nome}</span>
      <span className="caixas" role="img" aria-label={`${nome}: ${r.atual} de ${r.max} ${rotulo}`}>
        {Array.from({ length: total }, (_, i) => <span key={i} className={i < cheias ? 'caixa cheia' : 'caixa'} />)}
      </span>
      <span className="trilha-num" aria-hidden="true">{r.atual}/{r.max}</span>
    </div>
  );
}

interface CartaoProps {
  f: Ficha;
  dono: string;
  fichaAberta: boolean;
  compacto?: boolean;
  destaque?: boolean;
  onClick?: () => void;
}

export function CartaoFicha({ f, dono, fichaAberta, compacto, destaque, onClick }: CartaoProps) {
  const s = f.snap;
  const cab = (
    <div className="ficha-cab">
      {s?.retrato
        ? <img className="ficha-retrato" src={s.retrato} alt="" />
        : <span className="ficha-retrato" aria-hidden="true">{iniciais(s?.nome ?? f.name)}</span>}
      <div className="ficha-id">
        <strong className="ficha-nome">{s?.nome ?? f.name}</strong>
        <span className="dica">
          {s ? `Nv ${s.nivel}${s.classe ? ` · ${s.classe}` : ''}${s.subclasse && !compacto ? ` (${s.subclasse})` : ''}` : 'Aguardando a ficha…'}
        </span>
        {!compacto && <span className="dica">{dono}{f.visibility === 'private' ? ' · privado' : ''}</span>}
      </div>
      <span className={`presenca${fichaAberta ? ' on' : ''}`} role="img"
        aria-label={fichaAberta ? 'ficha aberta' : 'ficha fechada'} title={fichaAberta ? 'Ficha aberta e conectada' : 'Ficha fechada: valores da última atualização'} />
    </div>
  );
  const corpo = s && (
    <>
      {!compacto && (
        <div className="ficha-defesas">
          <span><abbr title="Evasão">Evasão</abbr> <strong>{s.evasao}</strong></span>
          <span>Limiares <strong>{s.limiarMaior}</strong> / <strong>{s.limiarGrave}</strong></span>
        </div>
      )}
      <Trilha nome="PV" r={s.pv} tipo="pv" rotulo="marcados" />
      <Trilha nome="Estresse" r={s.estresse} tipo="estresse" rotulo="marcados" />
      <Trilha nome="Esperança" r={s.esperanca} tipo="esperanca" rotulo="disponíveis" />
      {!compacto && <Trilha nome="Armadura" r={s.armadura} tipo="armadura" rotulo="marcados" />}
      {(s.condicoes.length > 0 || s.forma) && (
        <div className="ficha-chips">
          {s.forma && <span className="selo">Forma: {s.forma}</span>}
          {s.condicoes.map((c) => <span key={c} className="selo selo-condicao">{c}</span>)}
        </div>
      )}
    </>
  );
  const cls = `ficha-cartao${compacto ? ' compacto' : ''}${destaque ? ' destaque' : ''}`;
  return onClick
    ? <button type="button" className={cls} onClick={onClick} aria-pressed={destaque}>{cab}{corpo}</button>
    : <article className={cls} aria-label={s?.nome ?? f.name}>{cab}{corpo}</article>;
}

/** Ordem do HUD: o seu primeiro, depois por nome. */
function ordenar(lista: Ficha[], userId: string) {
  return lista.slice().sort((a, b) => Number(b.user_id === userId) - Number(a.user_id === userId) || a.name.localeCompare(b.name, 'pt-BR'));
}

const RECOLHIDO = 'mesa:hud:recolhido';

/** Faixa compacta sobre a mesa, sempre à mão. Clicar num cartão seleciona o token ligado ao personagem. */
export function HudFichas({ fichas, members, userId, abertas, destaque, onEscolher }: {
  fichas: Fichas; members: Member[]; userId: string; abertas: Set<string>; destaque: string | null; onEscolher: (rcId: string) => void;
}) {
  const [recolhido, setRecolhido] = useState(() => localStorage.getItem(RECOLHIDO) === '1');
  const lista = useMemo(() => ordenar([...fichas.fichas.values()], userId), [fichas.fichas, userId]);
  if (!lista.length) return null;
  const alternar = () => { setRecolhido((r) => { localStorage.setItem(RECOLHIDO, r ? '0' : '1'); return !r; }); };
  const nome = (id: string) => members.find((m) => m.user_id === id)?.display_name ?? 'Jogador';
  return (
    <section className={`hud${recolhido ? ' recolhido' : ''}`} aria-label="HUD dos personagens">
      <button type="button" className="hud-alternar btn btn-mini" aria-expanded={!recolhido} onClick={alternar}>
        Personagens ({lista.length}) {recolhido ? '▸' : '▾'}
      </button>
      {!recolhido && (
        <div className="hud-lista">
          {lista.map((f) => (
            <CartaoFicha key={f.id} f={f} dono={nome(f.user_id)} fichaAberta={abertas.has(f.user_id)} compacto
              destaque={destaque === f.id} onClick={() => onEscolher(f.id)} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Painel lateral: cartões completos e o log de mudanças com a causa. */
export function PainelFichas({ fichas, members, userId, isGm, abertas }: {
  fichas: Fichas; members: Member[]; userId: string; isGm: boolean; abertas: Set<string>;
}) {
  const [filtro, setFiltro] = useState('');
  const lista = useMemo(() => ordenar([...fichas.fichas.values()], userId), [fichas.fichas, userId]);
  const nome = (id: string) => members.find((m) => m.user_id === id)?.display_name ?? 'Jogador';
  const eventos = useMemo(() => {
    const l = filtro ? fichas.eventos.filter((e) => e.room_character_id === filtro) : fichas.eventos;
    return l.slice().reverse();
  }, [fichas.eventos, filtro]);

  return (
    <div className="painel-lateral painel-fichas">
      <h2>Personagens</h2>
      {fichas.erro && <p className="erro" role="alert">{fichas.erro}</p>}
      {!lista.length && <p className="dica">Nenhum personagem vinculado. Cada jogador vincula o seu pela ficha, no painel “Mesa”.</p>}
      <div className="fichas-lista">
        {lista.map((f) => <CartaoFicha key={f.id} f={f} dono={nome(f.user_id)} fichaAberta={abertas.has(f.user_id)} />)}
      </div>

      <h3 id="t-log">Log de atualizações</h3>
      {lista.length > 1 && (
        <div className="campo">
          <label htmlFor="log-filtro">Mostrar</label>
          <select id="log-filtro" value={filtro} onChange={(e) => setFiltro(e.target.value)}>
            <option value="">Todos</option>
            {lista.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>
      )}
      <ol className="log-fichas" aria-labelledby="t-log">
        {eventos.length === 0 && <li className="dica">Nada registrado ainda.</li>}
        {eventos.map((e) => (
          <li key={e.id}>
            <div className="chat-cab">
              <strong>{e.character_name}</strong>
              <time dateTime={e.happened_at}>{hora(e.happened_at)}</time>
              {isGm && <button type="button" className="btn-apagar" aria-label="Apagar do log" title="Apagar do log" onClick={() => fichas.apagarEvento(e.id)}>×</button>}
            </div>
            <p><span className="log-mudanca">{textoEvento(e)}</span>{e.cause && <span className="dica"> · {e.cause}</span>}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
