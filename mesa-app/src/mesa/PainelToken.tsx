import { useState } from 'react';
import { errorText, supabase, type Member } from '../supabase';
import { ConfirmDialog } from '../ConfirmDialog';
import { imagemDeToken, PREFIXO_LIB } from './tiles';
import { CORES_TOKEN, snap, type MapRow, type TipoToken, type Token } from './tipos';
import type { Ficha } from '../sala/useFichas';

interface Props {
  roomId: string;
  map: MapRow;
  token: Token | null;           // null = novo token
  members: Member[];
  /** personagens vinculados à sala (para ligar o token ao HUD) */
  fichas: Ficha[];
  center: () => { x: number; y: number };
  onDone: (id: string | null) => void;
  onHiddenChanged: () => void;
}

/** só imagens enviadas por este painel ficam no bucket `tokens`; arte da biblioteca (`lib:`) é do dono e não é apagada aqui */
const doBucketTokens = (p: string | null | undefined): p is string => !!p && !p.startsWith(PREFIXO_LIB);

const TAMANHOS: [number, string][] = [[0.5, 'Minúsculo (½)'], [1, 'Médio (1)'], [2, 'Grande (2)'], [3, 'Enorme (3)'], [4, 'Colossal (4)']];

export function PainelToken({ roomId, map, token, members, fichas, center, onDone, onHiddenChanged }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cor, setCor] = useState(token?.color ?? CORES_TOKEN[0]);
  const [apagar, setApagar] = useState(false);
  const novo = !token;

  async function salvar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get('nome') ?? '').trim();
    const size = Number(f.get('tamanho'));
    const controlled_by = String(f.get('controle') ?? '') || null;
    const room_character_id = String(f.get('personagem') ?? '') || null;
    const hidden = f.get('oculto') === 'on';
    const file = f.get('imagem') as File | null;
    const tirarImagem = f.get('sem-imagem') === 'on';
    const num = (k: string, min: number, max: number, d: number) => { const v = Number(f.get(k)); return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d; };
    const vision = num('visao', 0, 100, 0), light = num('luz', 0, 100, 0);
    const light_angle = num('luz-angulo', 1, 360, 360), light_dir = num('luz-direcao', -360, 360, 0);
    const kind = (String(f.get('tipo') ?? '') || 'personagem') as TipoToken;
    const pinned = f.get('fixado') === 'on';
    const rotation = num('rotacao', -360, 360, 0);
    setBusy(true); setError('');
    try {
      const id = token?.id ?? crypto.randomUUID();
      let image_path = tirarImagem ? null : token?.image_path ?? null;
      if (file && file.size) {
        const blob = await imagemDeToken(file);
        const path = `${roomId}/${id}-${Date.now()}.webp`;
        const up = await supabase.storage.from('tokens').upload(path, blob, { contentType: 'image/webp' });
        if (up.error) throw up.error;
        image_path = path;
      }
      if (novo) {
        const c = center();
        const p = snap(map, size, c.x, c.y);
        const { error } = await supabase.from('tokens').insert({ id, room_id: roomId, map_id: map.id, name, size, color: cor, controlled_by, hidden, image_path, x: p.x, y: p.y, vision, light, light_angle, light_dir, room_character_id, kind, pinned, rotation });
        if (error) throw error;
      } else {
        const { error } = await supabase.from('tokens').update({ name, size, color: cor, controlled_by, hidden, image_path, vision, light, light_angle, light_dir, room_character_id, kind, pinned, rotation }).eq('id', id);
        if (error) throw error;
        if (doBucketTokens(token.image_path) && token.image_path !== image_path) await supabase.storage.from('tokens').remove([token.image_path]);
        if (token.hidden !== hidden) onHiddenChanged();
      }
      onDone(id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirmarApagar() {
    if (!token) return;
    const { error } = await supabase.from('tokens').delete().eq('id', token.id);
    if (error) { setError(errorText(error)); return; }
    if (doBucketTokens(token.image_path)) await supabase.storage.from('tokens').remove([token.image_path]);
    onDone(null);
  }

  return (
    <div className="painel-lateral">
      <h2>{novo ? 'Novo token' : 'Token'}</h2>
      <form key={token?.id ?? 'novo'} onSubmit={salvar}>
        <div className="campo">
          <label htmlFor="tk-nome">Nome</label>
          <input id="tk-nome" name="nome" defaultValue={token?.name ?? ''} required maxLength={40} autoComplete="off"
            data-error="tk-nome-erro" aria-invalid="false" autoFocus={novo} />
          <div id="tk-nome-erro" className="erro-campo">Dê um nome ao token.</div>
        </div>
        <fieldset className="cores">
          <legend>Cor</legend>
          {CORES_TOKEN.map((c) => (
            <label key={c} className="cor" style={{ background: c }}>
              <input type="radio" name="cor" value={c} checked={cor === c} onChange={() => setCor(c)} />
              <span className="sr-only">{c}</span>
            </label>
          ))}
        </fieldset>
        <div className="linha">
          <div className="campo">
            <label htmlFor="tk-tipo">Tipo</label>
            <select id="tk-tipo" name="tipo" defaultValue={token?.kind ?? 'personagem'}>
              <option value="personagem">Personagem</option>
              <option value="prop">Objeto (prop)</option>
              <option value="montaria">Montaria</option>
            </select>
          </div>
          <div className="campo">
            <label htmlFor="tk-rot">Rotação da arte (°)</label>
            <input id="tk-rot" name="rotacao" type="number" min={-360} max={360} step={15} defaultValue={token?.rotation ?? 0} />
          </div>
        </div>
        <label className="check"><input type="checkbox" name="fixado" defaultChecked={token?.pinned ?? false} /> Fixado (não se move)</label>
        <div className="campo">
          <label htmlFor="tk-tam">Tamanho (células)</label>
          <select id="tk-tam" name="tamanho" defaultValue={String(token?.size ?? 1)}>
            {TAMANHOS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        <div className="campo">
          <label htmlFor="tk-pers">Personagem (HUD)</label>
          <select id="tk-pers" name="personagem" defaultValue={token?.room_character_id ?? ''} aria-describedby="tk-pers-dica">
            <option value="">Nenhum</option>
            {fichas.map((f) => (
              <option key={f.id} value={f.id}>{f.name} — {members.find((m) => m.user_id === f.user_id)?.display_name ?? 'jogador'}{f.visibility === 'private' ? ' (privado)' : ''}</option>
            ))}
          </select>
          <p id="tk-pers-dica" className="dica">{fichas.length
            ? 'Mostra PV e Estresse no token. Se ninguém controla o token, quem joga o personagem passa a mover.'
            : 'Nenhum personagem vinculado ainda: o jogador vincula pela ficha (painel “Mesa”).'}</p>
        </div>
        <div className="campo">
          <label htmlFor="tk-ctrl">Quem pode mover</label>
          <select id="tk-ctrl" name="controle" defaultValue={token?.controlled_by ?? ''}>
            <option value="">Só o mestre</option>
            {members.filter((m) => m.role === 'player').map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
          </select>
        </div>
        <div className="campo">
          <label htmlFor="tk-img">Imagem (opcional)</label>
          <input id="tk-img" name="imagem" type="file" accept="image/png,image/jpeg,image/webp" />
          {token?.image_path && <label className="check"><input type="checkbox" name="sem-imagem" /> Remover imagem atual</label>}
        </div>
        <fieldset className="grade-campos">
          <legend>Visão e luz (em células)</legend>
          <p className="dica">Valem quando a escuridão do mapa está ligada. Visão no escuro 0 = só enxerga o que estiver iluminado.</p>
          <div className="linha">
            <div className="campo">
              <label htmlFor="tk-visao">Visão no escuro</label>
              <input id="tk-visao" name="visao" type="number" min={0} max={100} step={0.5} defaultValue={token?.vision ?? 0} />
            </div>
            <div className="campo">
              <label htmlFor="tk-luz">Luz própria (raio)</label>
              <input id="tk-luz" name="luz" type="number" min={0} max={100} step={0.5} defaultValue={token?.light ?? 0} />
            </div>
          </div>
          <div className="linha">
            <div className="campo">
              <label htmlFor="tk-ang">Abertura da luz (°)</label>
              <input id="tk-ang" name="luz-angulo" type="number" min={1} max={360} step={1} defaultValue={token?.light_angle ?? 360} />
            </div>
            <div className="campo">
              <label htmlFor="tk-dir">Direção (°)</label>
              <input id="tk-dir" name="luz-direcao" type="number" min={-360} max={360} step={5} defaultValue={token?.light_dir ?? 0} />
            </div>
          </div>
        </fieldset>
        <label className="check"><input type="checkbox" name="oculto" defaultChecked={token?.hidden ?? false} /> Oculto dos jogadores</label>
        {error && <p className="erro" role="alert">{error}</p>}
        <div className="acoes">
          <button className="btn btn-primario" disabled={busy}>{busy ? 'Salvando…' : novo ? 'Adicionar ao mapa' : 'Salvar'}</button>
          {!novo && <button type="button" className="btn btn-perigo" onClick={() => setApagar(true)}>Excluir</button>}
          <button type="button" className="btn" onClick={() => onDone(token?.id ?? null)}>Fechar</button>
        </div>
        {novo && <p className="dica">O token aparece no centro da tela; depois é só arrastar.</p>}
      </form>
      <ConfirmDialog open={apagar} title="Excluir token" message={`Excluir "${token?.name ?? ''}" do mapa?`}
        confirmLabel="Excluir" danger onConfirm={confirmarApagar} onClose={() => setApagar(false)} />
    </div>
  );
}
