import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { errorText, supabase } from './supabase';
import { go, href, useRoute } from './router';
import { Auth, NewPassword } from './Auth';
import { JoinInvite, Lobby } from './Lobby';
import { Sala } from './Sala';

const PENDING_INVITE = 'mesa:convite-pendente';

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [recovering, setRecovering] = useState(false);
  const route = useRoute();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      setSession(s);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  // Guarda o convite enquanto a pessoa entra ou cria a conta.
  useEffect(() => {
    if (route.name === 'convite') sessionStorage.setItem(PENDING_INVITE, route.code);
  }, [route]);
  useEffect(() => {
    if (!session) return;
    const code = sessionStorage.getItem(PENDING_INVITE);
    if (code && route.name !== 'convite') go({ name: 'convite', code });
    if (route.name === 'convite') sessionStorage.removeItem(PENDING_INVITE);
  }, [session, route]);

  if (session === undefined) return <main className="pagina"><p className="dica">Carregando…</p></main>;
  if (recovering && session) return <NewPassword onDone={() => setRecovering(false)} />;
  if (!session) {
    const invite = route.name === 'convite' ? route.code : sessionStorage.getItem(PENDING_INVITE) ?? undefined;
    return <Auth inviteCode={invite} />;
  }

  const userId = session.user.id;
  return (
    <div className="app">
      <header className="topo">
        <a className="marca" href="#/">Mesa Daggerheart</a>
        <nav aria-label="Conta">
          <a href={href({ name: 'perfil' })}>Perfil</a>
        </nav>
      </header>
      {route.name === 'sala' ? <Sala key={route.id} roomId={route.id} userId={userId} />
        : route.name === 'convite' ? <JoinInvite code={route.code} />
        : route.name === 'perfil' ? <Perfil userId={userId} email={session.user.email ?? ''} />
        : <Lobby userId={userId} />}
    </div>
  );
}

function Perfil({ userId, email }: { userId: string; email: string }) {
  const [name, setName] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    supabase.from('profiles').select('display_name').eq('id', userId).single().then(({ data }) => setName(data?.display_name ?? ''));
  }, [userId]);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const display_name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    setMsg(''); setError('');
    const { error } = await supabase.from('profiles').update({ display_name }).eq('id', userId);
    if (error) setError(errorText(error)); else { setName(display_name); setMsg('Nome atualizado.'); }
  }

  return (
    <main className="pagina estreita">
      <h1>Perfil</h1>
      <section className="painel">
        <p className="dica">Conectado como {email}</p>
        {name === null ? <p className="dica">Carregando…</p> : (
          <form onSubmit={save}>
            <div className="campo">
              <label htmlFor="name">Nome na mesa</label>
              <input id="name" name="name" defaultValue={name} required maxLength={40} autoComplete="name" data-error="pf-error" aria-invalid="false" />
              <div id="pf-error" className="erro-campo">Informe como você quer aparecer na mesa.</div>
            </div>
            {error && <p className="erro" role="alert">{error}</p>}
            {msg && <p className="aviso-info" role="status">{msg}</p>}
            <button className="btn btn-primario">Salvar</button>
          </form>
        )}
      </section>
      <button className="btn" onClick={async () => { await supabase.auth.signOut(); go({ name: 'lobby' }); }}>Sair da conta</button>
    </main>
  );
}
