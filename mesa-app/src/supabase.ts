import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string;
const key = import.meta.env.VITE_SUPABASE_KEY as string;

if (!url || !key) throw new Error('Configure VITE_SUPABASE_URL e VITE_SUPABASE_KEY em mesa/.env.local');

// A sessão fica no localStorage da origem; ficha e mesa (mesma origem) compartilham o login.
export const supabase = createClient(url, key, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
});

export type Role = 'gm' | 'player';

export interface RoomSummary {
  id: string;
  name: string;
  owner: string;
  created_at: string;
  role: Role;
}

export interface Member {
  user_id: string;
  role: Role;
  joined_at: string;
  display_name: string;
}

/** Mensagens de erro do Supabase/Postgres em português. */
export function errorText(error: unknown): string {
  const msg = typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message) : String(error);
  const map: [RegExp, string][] = [
    [/Invalid login credentials/i, 'E-mail ou senha incorretos.'],
    [/Email address .* is invalid|Unable to validate email/i, 'Este e-mail não foi aceito. Confira o endereço.'],
    [/not authorized/i, 'Não foi possível enviar o e-mail de confirmação para este endereço.'],
    [/Email not confirmed/i, 'Confirme o seu e-mail antes de entrar (veja a caixa de entrada).'],
    [/User already registered/i, 'Já existe uma conta com esse e-mail.'],
    [/Password should be at least/i, 'A senha precisa ter pelo menos 8 caracteres.'],
    [/rate limit/i, 'Muitas tentativas em pouco tempo. Aguarde um pouco e tente de novo.'],
    [/convite inválido/i, 'Convite inválido ou trocado pelo mestre.'],
    [/apenas o mestre/i, 'Só o mestre pode fazer isso.'],
    [/só o dono da sala dá ou tira ADM/i, 'Só o dono da sala dá ou tira ADM.'],
    [/dono da sala é sempre/i, 'O dono da sala é sempre mestre.'],
    [/objeto fixado/i, 'Objeto fixado: desafixe para mover.'],
    [/Failed to fetch|NetworkError/i, 'Sem conexão com o servidor. Verifique a internet.'],
  ];
  return map.find(([re]) => re.test(msg))?.[1] ?? msg;
}
