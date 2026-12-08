import { useCallback, useEffect, useState } from 'react';
import { errorText, supabase, type RoomSummary } from './supabase';
import { go, href } from './router';

/** Como pedir o convite (mostrado quando alguém tenta entrar pelo endereço ou id da sala). */
export const COMO_PEDIR_CONVITE = 'Peça ao mestre o link de convite: na sala, botão “Sala” → Convite → “Copiar link”. Ele tem o formato …/mesa/#/convite/CÓDIGO.';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Endereço ou id de sala colado no lugar do convite: não é um convite (o código não tem hífens). */
export function pareceSala(texto: string): boolean {
  return /#\/sala\//.test(texto) || UUID.test(texto);
}

/** Erro ao entrar com convite: no caso de convite inválido, diz como pedir o certo. */
function erroConvite(error: Parameters<typeof errorText>[0]): string {
  const t = errorText(error);
  return /convite inválido/i.test(t) ? `${t} ${COMO_PEDIR_CONVITE}` : t;
}

export function Lobby({ userId }: { userId: string }) {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('room_members')
      .select('role, rooms(id, name, owner, created_at)')
      .eq('user_id', userId)
      .order('joined_at', { ascending: false });
    if (error) { setError(errorText(error)); return; }
    setRooms((data ?? []).flatMap((row) => {
      const r = row.rooms as unknown as Omit<RoomSummary, 'role'> | null;
      return r ? [{ ...r, role: row.role as RoomSummary['role'] }] : [];
    }));
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  async function createRoom(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const name = String(new FormData(formEl).get('room') ?? '').trim();
    setBusy(true); setError('');
    const { data, error } = await supabase.rpc('create_room', { room_name: name });
    setBusy(false);
    if (error) { setError(errorText(error)); return; }
    formEl.reset();
    go({ name: 'sala', id: data as string });
  }

  async function joinByCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    let code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
    if (pareceSala(code)) {
      setError(`Isso é o endereço (ou o id) de uma sala, não o convite. ${COMO_PEDIR_CONVITE}`);
      return;
    }
    const fromLink = code.match(/convite\/([A-Za-z0-9]+)/);
    if (fromLink) code = fromLink[1];
    setBusy(true); setError('');
    const { data, error } = await supabase.rpc('join_room', { code });
    setBusy(false);
    if (error) { setError(erroConvite(error)); return; }
    go({ name: 'sala', id: data as string });
  }

  return (
    <main className="pagina">
      <h1>Suas salas</h1>
      {error && <p className="erro" role="alert">{error}</p>}
      <div className="grade-lobby">
        <section className="painel" aria-labelledby="lista-salas">
          <h2 id="lista-salas">Salas</h2>
          {rooms === null ? <p className="dica">Carregando…</p> : rooms.length === 0 ? (
            <p className="dica">Você ainda não participa de nenhuma sala. Crie uma ou entre com um convite.</p>
          ) : (
            <ul className="lista-salas">
              {rooms.map((r) => (
                <li key={r.id}>
                  <a href={href({ name: 'sala', id: r.id })}>
                    <span className="nome-sala">{r.name}</span>
                    <span className={r.role === 'gm' ? 'selo selo-mestre' : 'selo'}>{r.role === 'gm' ? 'Mestre' : 'Jogador'}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="coluna">
          <section className="painel">
            <h2>Criar sala</h2>
            <form onSubmit={createRoom}>
              <div className="campo">
                <label htmlFor="room">Nome da sala</label>
                <input id="room" name="room" type="text" required maxLength={80} autoComplete="off" data-error="room-error" aria-invalid="false" />
                <div id="room-error" className="erro-campo">Dê um nome para a sala.</div>
              </div>
              <button className="btn btn-primario" disabled={busy}>Criar e ser o mestre</button>
            </form>
          </section>
          <section className="painel">
            <h2>Entrar com convite</h2>
            <form onSubmit={joinByCode}>
              <div className="campo">
                <label htmlFor="code">Código ou link do convite</label>
                <input id="code" name="code" type="text" required autoComplete="off" spellCheck={false} autoCapitalize="characters"
                  data-error="code-error" aria-invalid="false" />
                <div id="code-error" className="erro-campo">Cole o código ou o link enviado pelo mestre.</div>
              </div>
              <button className="btn" disabled={busy}>Entrar na sala</button>
            </form>
          </section>
        </div>
      </div>
    </main>
  );
}

/** Rota #/convite/CODE: entra automaticamente após o login. */
export function JoinInvite({ code }: { code: string }) {
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    if (pareceSala(code)) { setError(`Isso é o endereço (ou o id) de uma sala, não o convite. ${COMO_PEDIR_CONVITE}`); return; }
    supabase.rpc('join_room', { code }).then(({ data, error }) => {
      if (cancelled) return;
      if (error) setError(erroConvite(error)); else go({ name: 'sala', id: data as string });
    });
    return () => { cancelled = true; };
  }, [code]);
  return (
    <main className="pagina">
      {error ? <><p className="erro" role="alert">{error}</p><a className="btn" href="#/">Ir para as salas</a></> : <p className="dica">Entrando na sala…</p>}
    </main>
  );
}
