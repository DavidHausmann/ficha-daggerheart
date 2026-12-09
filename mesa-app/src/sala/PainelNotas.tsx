import { useEffect, useRef, useState } from 'react';
import type { Member } from '../supabase';
import { ConfirmDialog } from '../ConfirmDialog';
import { VIS_NOTA, type Nota, type NotaCampos, type Notas, type VisNota } from './useNotas';

/** o que o painel mostra: uma nota existente (`id`) ou uma nova (fixada no mapa se vier `pino`) */
export type FocoNota = { id: string } | { novo: true; pino: { map_id: string; x: number; y: number } | null } | null;

interface Props {
  notas: Notas;
  members: Member[];
  userId: string;
  isGm: boolean;
  /** nome do mapa (para “fixada em …”) */
  nomeMapa: (id: string) => string | null;
  foco: FocoNota;
  onFoco: (f: FocoNota) => void;
}

const quando = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Notas da sala: lista do que eu posso ler; criar, editar (só o autor) e apagar (autor; mestre apaga as públicas e as do mestre). */
export function PainelNotas({ notas, members, userId, isGm, nomeMapa, foco, onFoco }: Props) {
  const [apagar, setApagar] = useState<Nota | null>(null);
  const [editando, setEditando] = useState<string | null>(null);
  const nome = (id: string | null) => members.find((m) => m.user_id === id)?.display_name ?? 'Alguém que saiu';
  const lista = notas.notas;
  const aberta = foco && 'id' in foco ? foco.id : null;
  const refAberta = useRef<HTMLLIElement>(null);

  // nota aberta pelo alfinete do mapa: rola até ela
  useEffect(() => { refAberta.current?.scrollIntoView({ block: 'nearest' }); }, [aberta]);

  const podeApagar = (n: Nota) => n.author === userId || (isGm && (n.visibility === 'todos' || n.visibility === 'mestre'));
  const visTxt = (n: Nota) => n.visibility === 'pessoa' ? `Para ${n.author === userId ? nome(n.target) : 'você'}`
    : VIS_NOTA.find((v) => v.id === n.visibility)?.nome.replace(/ \(.*\)$/, '') ?? n.visibility;

  const novo = foco && 'novo' in foco ? foco : null;

  return (
    <div className="painel-lateral painel-notas">
      <div className="bib-cab">
        <h2>Notas</h2>
        {!novo && <button type="button" className="btn btn-mini" onClick={() => onFoco({ novo: true, pino: null })}>+ Nova nota</button>}
      </div>
      {novo && (
        <FormNota key="nova" members={members} userId={userId} isGm={isGm} pino={novo.pino} nomeMapa={nomeMapa}
          onSalvar={async (c) => { const id = await notas.criar(c); if (id) onFoco({ id }); return !!id; }}
          onCancelar={() => onFoco(null)} />
      )}
      {!novo && <p className="dica">“Nota aqui…” no menu do botão direito fixa uma nota no mapa.</p>}
      {lista.length === 0 && !novo && <p className="dica">Nenhuma nota ainda.</p>}
      <ul className="lista-notas">
        {lista.map((n) => {
          const mapa = n.map_id && n.x !== null ? nomeMapa(n.map_id) ?? 'um mapa' : null;
          const expandida = aberta === n.id;
          return (
            <li key={n.id} ref={expandida ? refAberta : undefined} className={expandida ? 'aberta' : undefined}>
              {editando === n.id ? (
                <FormNota members={members} userId={userId} isGm={isGm} nota={n} nomeMapa={nomeMapa}
                  pino={n.map_id && n.x !== null && n.y !== null ? { map_id: n.map_id, x: n.x, y: n.y } : null}
                  onSalvar={async (c) => { const ok = await notas.salvar(n, c); if (ok) setEditando(null); return ok; }}
                  onCancelar={() => setEditando(null)} />
              ) : (
                <>
                  <button type="button" className="nota-titulo link" aria-expanded={expandida}
                    onClick={() => onFoco(expandida ? null : { id: n.id })}>{n.title}</button>
                  <p className="nota-meta">
                    <span className={`selo vis-${n.visibility}`}>{visTxt(n)}</span>
                    {n.author !== userId && <span> de {nome(n.author)}</span>}
                    {mapa !== null && <span> · fixada em {mapa}</span>}
                    <span> · {quando(n.updated_at)}</span>
                  </p>
                  {expandida && <p className="nota-corpo">{n.body || <em>Sem texto.</em>}</p>}
                  {(n.author === userId || podeApagar(n)) && (
                    <div className="acoes nota-acoes">
                      {n.author === userId && <button type="button" className="btn btn-mini" onClick={() => setEditando(n.id)}>Editar</button>}
                      {podeApagar(n) && <button type="button" className="btn btn-mini btn-perigo" onClick={() => setApagar(n)}>Excluir</button>}
                    </div>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog open={!!apagar} title="Excluir nota" message={`Excluir a nota “${apagar?.title ?? ''}”? Esta ação não pode ser desfeita.`}
        confirmLabel="Excluir" danger onConfirm={() => { if (apagar) { notas.apagar(apagar.id); if (aberta === apagar.id) onFoco(null); } }}
        onClose={() => setApagar(null)} />
    </div>
  );
}

function FormNota({ members, userId, isGm, nota, pino, nomeMapa, onSalvar, onCancelar }: {
  members: Member[]; userId: string; isGm: boolean; nota?: Nota;
  pino: { map_id: string; x: number; y: number } | null;
  nomeMapa: (id: string) => string | null;
  onSalvar: (c: NotaCampos) => Promise<boolean>; onCancelar: () => void;
}) {
  const [vis, setVis] = useState<VisNota>(nota?.visibility ?? 'privada');
  const [fixada, setFixada] = useState(!!pino);
  const [busy, setBusy] = useState(false);
  const outros = members.filter((m) => m.user_id !== userId);
  const opcoes = VIS_NOTA.filter((v) => !v.mestre || isGm || nota?.visibility === v.id);
  const pre = nota ? `nota-${nota.id}` : 'nota-nova';

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const title = String(f.get('titulo') ?? '').trim();
    if (!title) return;
    const target = vis === 'pessoa' ? String(f.get('pessoa') ?? '') || null : null;
    if (vis === 'pessoa' && !target) return;
    const p = fixada ? pino : null;
    setBusy(true);
    await onSalvar({
      title: title.slice(0, 120), body: String(f.get('texto') ?? '').slice(0, 8000), visibility: vis, target,
      map_id: p?.map_id ?? null, x: p?.x ?? null, y: p?.y ?? null,
    });
    setBusy(false);
  }

  return (
    <form className="nota-form" onSubmit={enviar}>
      <div className="campo">
        <label htmlFor={`${pre}-titulo`}>Título</label>
        <input id={`${pre}-titulo`} name="titulo" required maxLength={120} defaultValue={nota?.title ?? ''} autoFocus autoComplete="off" />
      </div>
      <div className="campo">
        <label htmlFor={`${pre}-texto`}>Texto</label>
        <textarea id={`${pre}-texto`} name="texto" rows={5} maxLength={8000} defaultValue={nota?.body ?? ''} />
      </div>
      <div className="campo">
        <label htmlFor={`${pre}-vis`}>Quem vê</label>
        <select id={`${pre}-vis`} value={vis} onChange={(e) => setVis(e.target.value as VisNota)}>
          {opcoes.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
        </select>
      </div>
      {vis === 'pessoa' && (
        <div className="campo">
          <label htmlFor={`${pre}-pessoa`}>Pessoa</label>
          <select id={`${pre}-pessoa`} name="pessoa" required defaultValue={nota?.target ?? ''}>
            <option value="" disabled>Escolha…</option>
            {outros.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
          </select>
        </div>
      )}
      {pino && (
        <label className="check">
          <input type="checkbox" checked={fixada} onChange={(e) => setFixada(e.target.checked)} />
          Fixada no mapa{nomeMapa(pino.map_id) ? ` “${nomeMapa(pino.map_id)}”` : ''}
        </label>
      )}
      {fixada && !isGm && <p className="dica">Notas fixadas só podem ficar no mapa ativo.</p>}
      <div className="acoes">
        <button className="btn btn-primario btn-mini" disabled={busy}>{busy ? 'Salvando…' : 'Salvar'}</button>
        <button type="button" className="btn btn-mini" onClick={onCancelar}>Cancelar</button>
      </div>
    </form>
  );
}
