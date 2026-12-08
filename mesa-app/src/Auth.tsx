import { useState } from 'react';
import { errorText, supabase } from './supabase';

type Mode = 'entrar' | 'criar' | 'recuperar';

const redirectTo = () => `${location.origin}${import.meta.env.BASE_URL}`;

export function Auth({ inviteCode }: { inviteCode?: string }) {
  const [mode, setMode] = useState<Mode>('entrar');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    setBusy(true); setError(''); setInfo('');
    try {
      if (mode === 'entrar') {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'criar') {
        const display_name = String(form.get('name') ?? '').trim();
        const { data, error } = await supabase.auth.signUp({
          email, password, options: { data: { display_name }, emailRedirectTo: redirectTo() + location.hash },
        });
        if (error) throw error;
        if (!data.session) setInfo(`Conta criada. Enviamos um link de confirmação para ${email}. Depois de confirmar, entre com o e-mail e a senha.`);
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() });
        if (error) throw error;
        setInfo(`Se existir uma conta com ${email}, enviamos um link para criar uma nova senha.`);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const titles: Record<Mode, string> = { entrar: 'Entrar', criar: 'Criar conta', recuperar: 'Recuperar senha' };

  return (
    <main className="auth">
      <div className="auth-cartao">
        <p className="marca">Mesa Daggerheart</p>
        {inviteCode && <p className="aviso-info">Você recebeu um convite para uma sala. Entre ou crie uma conta para participar.</p>}
        <div className="abas" role="tablist" aria-label="Acesso">
          {(['entrar', 'criar'] as Mode[]).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? 'aba ativa' : 'aba'}
              onClick={() => { setMode(m); setError(''); setInfo(''); }}>{titles[m]}</button>
          ))}
        </div>

        <form key={mode} onSubmit={submit} noValidate={false} aria-labelledby="auth-titulo">
          <h1 id="auth-titulo" className="sr-only">{titles[mode]}</h1>
          {mode === 'criar' && (
            <div className="campo">
              <label htmlFor="name">Nome na mesa</label>
              <input id="name" name="name" type="text" autoComplete="name" required maxLength={40} data-error="name-error" aria-invalid="false" />
              <div id="name-error" className="erro-campo">Informe como você quer aparecer na mesa.</div>
            </div>
          )}
          <div className="campo">
            <label htmlFor="email">E-mail</label>
            <input id="email" name="email" type="email" autoComplete="username" spellCheck={false} required data-error="email-error" aria-invalid="false" />
            <div id="email-error" className="erro-campo">Informe um e-mail válido, como nome@exemplo.com.</div>
          </div>
          {mode !== 'recuperar' && (
            <div className="campo">
              <label htmlFor={mode === 'entrar' ? 'current-password' : 'new-password'}>Senha</label>
              {mode === 'criar' && <div id="password-rules" className="dica">Pelo menos 8 caracteres.</div>}
              <div className="senha">
                <input id={mode === 'entrar' ? 'current-password' : 'new-password'} name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'entrar' ? 'current-password' : 'new-password'}
                  required minLength={8} data-error="password-error" aria-invalid="false"
                  aria-describedby={mode === 'criar' ? 'password-rules' : undefined} />
                <button type="button" className="btn btn-mini" aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}>{showPassword ? 'Ocultar' : 'Mostrar'}</button>
              </div>
              <div id="password-error" className="erro-campo">A senha precisa ter pelo menos 8 caracteres.</div>
            </div>
          )}
          {error && <p className="erro" role="alert">{error}</p>}
          {info && <p className="aviso-info" role="status">{info}</p>}
          <button type="submit" className="btn btn-primario largo" disabled={busy}>
            {busy ? 'Aguarde…' : mode === 'entrar' ? 'Entrar' : mode === 'criar' ? 'Criar conta' : 'Enviar link'}
          </button>
        </form>

        <p className="rodape-auth">
          {mode === 'recuperar'
            ? <button type="button" className="link" onClick={() => setMode('entrar')}>Voltar para entrar</button>
            : <button type="button" className="link" onClick={() => { setMode('recuperar'); setError(''); setInfo(''); }}>Esqueci minha senha</button>}
        </p>
      </div>
    </main>
  );
}

/** Tela mostrada quando o usuário chega pelo link de recuperação de senha. */
export function NewPassword({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const password = String(new FormData(e.currentTarget).get('password') ?? '');
    setBusy(true); setError('');
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) setError(errorText(error)); else onDone();
  }
  return (
    <main className="auth">
      <form className="auth-cartao" onSubmit={submit}>
        <h1>Nova senha</h1>
        <div className="campo">
          <label htmlFor="new-password">Nova senha</label>
          <div id="np-rules" className="dica">Pelo menos 8 caracteres.</div>
          <input id="new-password" name="password" type="password" autoComplete="new-password" required minLength={8}
            data-error="np-error" aria-invalid="false" aria-describedby="np-rules" />
          <div id="np-error" className="erro-campo">A senha precisa ter pelo menos 8 caracteres.</div>
        </div>
        {error && <p className="erro" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primario largo" disabled={busy}>{busy ? 'Salvando…' : 'Salvar nova senha'}</button>
      </form>
    </main>
  );
}
