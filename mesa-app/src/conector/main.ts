// Conector Ficha → Mesa. Carregado pela ficha (script clássico, depois de owlbear-combate.js).
// - A ficha continua calculando tudo: o Conector só entrega números aleatórios (crypto) às funções de rolagem
//   dela e lê o resultado; a rolagem volta para a ficha na hora, e o envio para a mesa acontece em paralelo.
// - Snapshot mínimo e eventos com causa saem do que a ficha entrega ao painel de combate (sem ler a tela),
//   exceto o "dano recebido", que é lido do painel de cálculo no clique em Aplicar.
// - Sem vínculo com a mesa, tudo passa direto para o bridge do Owlbear (se existir) ou para a ficha.
import { createClient, type RealtimeChannel, type Session } from '@supabase/supabase-js';
import {
  causaDoRegistro, deDualidade, deExpressao, descreverDados, diferencas, doMestre, snapshotDe,
  type Mudanca, type Rolagem, type Snapshot,
} from './regras';
import { montarPainel } from './painel';

declare global {
  interface Window {
    __dhOwlbear?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    __dhCombat?: any;  // eslint-disable-line @typescript-eslint/no-explicit-any
    __dhNt?: (expr: string, ctx: object, crit: boolean, rng: () => number) => { dados: number[]; expressao: string; bonus: number; total: number };
    __mesaConector?: unknown;
  }
}

const URL_ = import.meta.env.VITE_SUPABASE_URL as string;
const KEY = import.meta.env.VITE_SUPABASE_KEY as string;
const MESA = '/mesa/';
const VINC = 'mesa:vinculo:';
const FILA = 'mesa:fila';

export type Conn = 'sem-login' | 'sem-vinculo' | 'conectando' | 'conectado' | 'reconectando' | 'desconectado';
export interface Vinculo { roomId: string; roomName: string; rcId: string; visibility: 'public' | 'private'; retrato: boolean }
type Envio =
  | { tipo: 'rolagem'; row: Record<string, unknown> }
  | { tipo: 'evento'; row: Record<string, unknown> };

(() => {
  if (window.__mesaConector) return;
  // mesma chave de sessão da mesa (mesma origem): quem entrou na mesa já está logado aqui
  const supabase = createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
  const anterior = window.__dhOwlbear; // bridge do Owlbear, se carregado antes

  // ───────────── estado ─────────────
  let sessao: Session | null = null;
  let ativoId = '';
  let ativoNome = '';
  let conn: Conn = 'sem-login';
  let canal: RealtimeChannel | null = null;
  let canalSala = '';
  let mensagem = '';
  let tom: '' | 'ok' | 'ruim' = '';
  const capturas = new Map<string, { p: any; d: any }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
  const enviados = new Map<string, Snapshot>();   // último snapshot que a mesa tem, por vínculo
  const registros = new Map<string, Set<string>>(); // ids do histórico de combate já vistos, por personagem
  let causaPendente: { texto: string; ate: number } | null = null;
  let ultimoBotao: { texto: string; painel: string; quando: number } | null = null;

  const lerJson = <T>(k: string, padrao: T): T => { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : padrao; } catch { return padrao; } };
  const gravarJson = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* cheio */ } };
  const vinculo = (id: string): Vinculo | null => (id ? lerJson<Vinculo | null>(VINC + id, null) : null);
  /** ficha aberta dentro do painel da mesa (iframe da mesma origem) */
  const embutido = (() => { try { return window.self !== window.top && window.top!.location.pathname.startsWith(MESA); } catch { return false; } })();
  const aleatorio = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;

  function parseAtivo(): string {
    if (location.pathname === '/mestre') {
      const c = document.querySelector<HTMLElement>('[data-dh3d-campaign-id]');
      return c?.dataset.dh3dCampaignId ? `escudo:${c.dataset.dh3dCampaignId}` : '';
    }
    const m = location.pathname.match(/\/personagem\/([^/]+)\/ficha/);
    return m ? decodeURIComponent(m[1]) : '';
  }
  const eMestre = (id: string) => id.startsWith('escudo:');

  function avisar(texto: string, t: '' | 'ok' | 'ruim' = '') { mensagem = texto; tom = t; painel.render(); }

  // ───────────── fila de envio (sem conexão, guarda e manda depois, com o horário original) ─────────────
  const fila = (): Envio[] => lerJson<Envio[]>(FILA, []);
  const semRede = (e: unknown) => {
    const m = String((e as { message?: string })?.message ?? e);
    return !navigator.onLine || /Failed to fetch|NetworkError|Load failed|fetch failed|ERR_/i.test(m);
  };

  async function mandar(env: Envio): Promise<'ok' | 'rede' | string> {
    const tabela = env.tipo === 'rolagem' ? 'rolls' : 'sheet_events';
    try {
      const { error } = await supabase.from(tabela).insert(env.row);
      if (!error || error.code === '23505') return 'ok'; // 23505: já tinha chegado
      if (semRede(error)) return 'rede';
      return error.message;
    } catch (e) {
      return semRede(e) ? 'rede' : String(e);
    }
  }

  async function enviar(env: Envio) {
    const r = await mandar(env);
    if (r === 'rede') { gravarJson(FILA, [...fila(), env].slice(-500)); painel.render(); return; }
    if (r !== 'ok') { avisar(`A mesa recusou o envio: ${r}`, 'ruim'); if (/não vinculado|sala não encontrada/.test(r)) void conferirVinculo(ativoId); }
  }

  let esvaziando = false;
  async function esvaziarFila() {
    if (esvaziando || !sessao) return;
    esvaziando = true;
    try {
      let f = fila();
      while (f.length) {
        const r = await mandar(f[0]);
        if (r === 'rede') break;
        if (r !== 'ok') console.warn('[mesa] envio descartado:', r);
        f = fila().slice(1);
        gravarJson(FILA, f);
      }
    } finally { esvaziando = false; painel.render(); }
  }

  // ───────────── rolagens: a ficha calcula, a mesa registra ─────────────
  function registrarRolagem(v: Vinculo, label: string, r: Rolagem) {
    void enviar({ tipo: 'rolagem', row: {
      id: crypto.randomUUID(), room_id: v.roomId, room_character_id: v.rcId, label: label.slice(0, 120),
      formula: r.formula.slice(0, 200), dice: r.dice, modifier: r.modifier, total: r.total, meta: r.meta,
      private: v.visibility === 'private', rolled_at: new Date().toISOString(),
    } });
  }

  /** roda a função da ficha com números do Conector; se der para registrar, envia; devolve sempre o resultado da ficha */
  function comMesa<T>(v: Vinculo, label: string, avaliar: (rng: () => number) => T, converter: (res: T, sorteados: number[]) => Rolagem,
    notificar?: (m: string) => void): T {
    const sorteados: number[] = [];
    const res = avaliar(() => { const x = aleatorio(); sorteados.push(x); return x; });
    try {
      registrarRolagem(v, label, converter(res, sorteados));
      notificar?.(`Enviada à mesa (${v.roomName}).`);
    } catch (e) {
      notificar?.(`Rolagem feita na ficha, mas não enviada à mesa: ${(e as Error).message}`);
    }
    return res;
  }

  function resolverExpressao(expr: string): string {
    try { return window.__dhNt?.(expr, { proficiencia: 1, patamar: 1, nivel: 1 }, false, () => 0).expressao ?? expr; } catch { return expr; }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function rollDuality(R: any, personagem: { id: string }, avaliar: (rng?: () => number) => any, notificar?: (m: string) => void) {
    const v = vinculo(personagem?.id);
    if (!v) return anterior?.rollDuality ? anterior.rollDuality(R, personagem, avaliar, notificar) : avaliar();
    const plano = (R?.dados ?? []).flatMap((e: string) => descreverDados(resolverExpressao(e)));
    return comMesa(v, R?.nome || 'Teste', avaliar, (res) => deDualidade(res, plano), notificar);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function rollWeapon(personagem: { id: string; action?: string }, avaliar: (rng?: () => number) => any, notificar?: (m: string) => void) {
    const v = vinculo(personagem?.id);
    if (!v) return anterior?.rollWeapon ? anterior.rollWeapon(personagem, avaliar, notificar) : avaliar();
    return comMesa(v, personagem.action || 'Dano', avaliar, (res) => deExpressao(res), notificar);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function rollMaster(acao: string, vantagem: number, avaliar: (rng?: () => number) => any, notificar?: (m: string) => void) {
    const id = parseAtivo();
    const v = eMestre(id) ? vinculo(id) : null;
    if (!v) return anterior?.rollMaster ? anterior.rollMaster(acao, vantagem, avaliar, notificar) : avaliar();
    return comMesa(v, acao, avaliar, (res, sorteados) => doMestre(res, vantagem, sorteados), notificar);
  }

  /** rolagem livre do painel do Conector, avaliada pela própria ficha (__dhNt): aceita 1d2 + 2d3, negativos… */
  function rolagemLivre(formula: string) {
    const v = vinculo(ativoId);
    if (!v) return;
    if (typeof window.__dhNt !== 'function') { avisar('A ficha não expôs o avaliador de fórmulas.', 'ruim'); return; }
    try {
      const res = comMesa(v, 'Rolagem livre', (rng) => window.__dhNt!(formula, { proficiencia: 1, patamar: 1, nivel: 1 }, false, rng),
        (r) => deExpressao(r), (m) => avisar(m, 'ok'));
      avisar(`${res.expressao} = ${res.total} · enviada à mesa`, 'ok');
    } catch (e) {
      avisar((e as Error).message || 'Fórmula inválida.', 'ruim');
    }
  }

  window.__dhOwlbear = {
    ...(anterior ?? {}),
    version: 3,
    rollDuality, rollWeapon, rollMaster,
    // o painel de combate usa getLink para dizer se há mesa vinculada
    getLink: (id: string) => vinculo(id) ?? anterior?.getLink?.(id) ?? null,
    getVisibility: (id: string) => vinculo(id)?.visibility ?? anterior?.getVisibility?.(id) ?? 'public',
    setVisibility: anterior?.setVisibility ?? (() => {}),
  };

  // ───────────── captura do painel de combate (valores calculados pela ficha) ─────────────
  const combate = window.__dhCombat;
  if (combate?.panel) {
    const original = combate.panel;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    combate.panel = (React: any, render: any, rules: any) => {
      const Interno = original(React, render, rules);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return function PainelComMesa(props: any) {
        if (props?.p?.id) { capturas.set(props.p.id, { p: props.p, d: props.d }); agendarSnapshot(props.p.id); }
        return Interno(props);
      };
    };
  }

  // causa do "dano recebido": lida do painel de cálculo no clique em Aplicar
  document.addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest?.('button');
    if (!b || b.closest('#mesa-conector')) return;
    const aside = b.closest<HTMLElement>('aside[role="dialog"]');
    const painelNome = aside?.getAttribute('aria-label') ?? '';
    const texto = (b.getAttribute('aria-label') || b.textContent || '').trim().slice(0, 80);
    ultimoBotao = { texto, painel: painelNome, quando: Date.now() };
    if (painelNome === 'Calcular dano recebido' && /aplicar/i.test(texto)) {
      const dano = aside?.querySelector<HTMLInputElement>('input[type="number"]')?.value;
      const armadura = aside?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked;
      const gravidade = [...(aside?.querySelectorAll('div > span') ?? [])].map((s) => s.textContent?.trim() ?? '').find((t) => /^Dano /i.test(t));
      causaPendente = {
        texto: `recebeu ${dano || '?'} de dano${gravidade ? ` (${gravidade.replace(/^Dano /i, 'limiar ').toLowerCase()})` : ''}${armadura ? ', marcou 1 Armadura' : ''}`,
        ate: Date.now() + 4000,
      };
    }
  }, true);

  function causaAgora(id: string, p: any): string { // eslint-disable-line @typescript-eslint/no-explicit-any
    // 1) registro novo no histórico de combate (ataque, dano causado, forma bestial): fonte confiável
    const vistos = registros.get(id) ?? new Set<string>();
    const hist: any[] = Array.isArray(p?.registroCombateOwlbear) ? p.registroCombateOwlbear : []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const novos = hist.filter((r) => r?.id && !vistos.has(r.id));
    registros.set(id, new Set(hist.map((r) => r.id)));
    if (novos.length) return novos.map(causaDoRegistro).join(' · ').slice(0, 200);
    // 2) dano recebido lido do painel de cálculo
    if (causaPendente && Date.now() < causaPendente.ate) { const t = causaPendente.texto; causaPendente = null; return t; }
    // 3) botão de outro painel clicado há pouco (Descanso, Condições…)
    if (ultimoBotao && Date.now() - ultimoBotao.quando < 1500 && ultimoBotao.painel && ultimoBotao.painel !== 'Calcular dano recebido') {
      return `${ultimoBotao.painel}: ${ultimoBotao.texto}`.slice(0, 200);
    }
    return 'alteração manual';
  }

  // ───────────── snapshot e eventos ─────────────
  const timers = new Map<string, number>();
  function agendarSnapshot(id: string) {
    if (!vinculo(id)) return;
    clearTimeout(timers.get(id));
    timers.set(id, window.setTimeout(() => void publicarSnapshot(id), 350));
  }

  const retratos = new Map<string, string | null>();
  async function retratoDe(p: any): Promise<string | null> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const imgId = p?.retrato?.imagemId;
    if (!imgId) return null;
    if (retratos.has(imgId)) return retratos.get(imgId)!;
    const blob: Blob | null = await new Promise((res) => {
      try {
        const q = indexedDB.open('ficha-daggerheart');
        q.onerror = () => res(null);
        q.onsuccess = () => {
          const db = q.result;
          try {
            const g = db.transaction('imagens').objectStore('imagens').get(imgId);
            g.onsuccess = () => { db.close(); res(g.result?.blob ?? null); };
            g.onerror = () => { db.close(); res(null); };
          } catch { db.close(); res(null); }
        };
      } catch { res(null); }
    });
    let url: string | null = null;
    if (blob) {
      try {
        const bmp = await createImageBitmap(blob);
        const c = document.createElement('canvas');
        c.width = c.height = 96;
        const s = Math.max(96 / bmp.width, 96 / bmp.height);
        c.getContext('2d')!.drawImage(bmp, (96 - bmp.width * s) / 2, (96 - bmp.height * s) / 2, bmp.width * s, bmp.height * s);
        url = c.toDataURL('image/webp', 0.8);
        if (url.length > 70000) url = c.toDataURL('image/jpeg', 0.6);
      } catch { url = null; }
    }
    retratos.set(imgId, url);
    return url;
  }


  async function publicarSnapshot(id: string, causaFixa?: string) {
    const v = vinculo(id);
    const cap = capturas.get(id);
    if (!v || !cap || !sessao) return;
    const snap = snapshotDe(cap.p, cap.d);
    if (v.retrato) snap.retrato = await retratoDe(cap.p);
    const antes = enviados.get(v.rcId);
    const mudou = !antes || JSON.stringify(antes) !== JSON.stringify(snap);
    if (!mudou) { causaAgora(id, cap.p); return; }
    const causa = causaFixa ?? causaAgora(id, cap.p);
    const mudancas: Mudanca[] = antes ? diferencas(antes, snap) : [];
    enviados.set(v.rcId, snap);
    const quando = new Date().toISOString();
    for (const m of mudancas) {
      void enviar({ tipo: 'evento', row: { id: crypto.randomUUID(), room_character_id: v.rcId, field: m.field, before: m.before, after: m.after, cause: causa, happened_at: quando } });
    }
    const { error } = await supabase.from('character_snapshots').upsert({ room_character_id: v.rcId, data: snap }, { onConflict: 'room_character_id' });
    if (error && !semRede(error)) { avisar(`Não foi possível atualizar a mesa: ${error.message}`, 'ruim'); if (/não vinculado/.test(error.message)) void conferirVinculo(id); }
    // falhou: volta ao que a mesa tem, para a próxima mudança tentar de novo
    if (error) { if (antes) enviados.set(v.rcId, antes); else enviados.delete(v.rcId); }
  }

  /** ao abrir a ficha já vinculada: o que mudou com a mesa fechada vira evento "alterado fora da mesa" */
  async function sincronizarAbertura(id: string) {
    const v = vinculo(id);
    if (!v || enviados.has(v.rcId) || !sessao) return;
    const { data } = await supabase.from('character_snapshots').select('data').eq('room_character_id', v.rcId).maybeSingle();
    if (data?.data) enviados.set(v.rcId, data.data as Snapshot);
    const cap = capturas.get(id);
    if (cap) registros.set(id, new Set((cap.p?.registroCombateOwlbear ?? []).map((r: { id: string }) => r.id)));
    if (cap) await publicarSnapshot(id, 'alterado com a mesa fechada');
  }

  // ───────────── vínculo ─────────────
  async function salas(): Promise<{ id: string; name: string }[]> {
    const { data, error } = await supabase.from('rooms').select('id, name').order('created_at', { ascending: false });
    if (error) { avisar(error.message, 'ruim'); return []; }
    return data ?? [];
  }

  async function vincular(roomId: string, roomName: string, visibility: 'public' | 'private', retrato: boolean) {
    const id = ativoId;
    if (!id || !sessao) return;
    const nome = (eMestre(id) ? 'Escudo do Mestre' : capturas.get(id)?.p?.nome || ativoNome || 'Personagem').slice(0, 80);
    avisar('Vinculando…');
    // um personagem por pessoa em cada sala: se já houver um vínculo meu nesta sala, ele passa a ser este
    const { data: atual } = await supabase.from('room_characters').select('id, character_key').eq('room_id', roomId).eq('user_id', sessao.user.id).maybeSingle();
    let rcId = atual?.id as string | undefined;
    if (rcId) {
      const { error } = await supabase.from('room_characters').update({ character_key: id, name: nome, visibility }).eq('id', rcId);
      if (error) { avisar(error.message, 'ruim'); return; }
      // outro personagem local que apontava para esta sala deixa de estar vinculado
      if (atual!.character_key !== id) localStorage.removeItem(VINC + atual!.character_key);
    } else {
      const { data, error } = await supabase.from('room_characters').insert({ room_id: roomId, character_key: id, name: nome, visibility }).select('id').single();
      if (error) { avisar(error.message, 'ruim'); return; }
      rcId = data.id as string;
    }
    gravarJson(VINC + id, { roomId, roomName, rcId, visibility, retrato } satisfies Vinculo);
    enviados.delete(rcId);
    const cap = capturas.get(id);
    if (cap) registros.set(id, new Set((cap.p?.registroCombateOwlbear ?? []).map((r: { id: string }) => r.id)));
    avisar(`Vinculado a ${roomName}.`, 'ok');
    conectar();
    if (!eMestre(id)) await publicarSnapshot(id);
  }

  async function desvincular() {
    const v = vinculo(ativoId);
    if (!v) return;
    await supabase.from('room_characters').delete().eq('id', v.rcId).eq('character_key', ativoId);
    localStorage.removeItem(VINC + ativoId);
    enviados.delete(v.rcId);
    conectar();
    avisar('Desvinculado. As rolagens voltam a ficar só na ficha.', 'ok');
  }

  async function mudarOpcoes(visibility: 'public' | 'private', retrato: boolean) {
    const v = vinculo(ativoId);
    if (!v) return;
    gravarJson(VINC + ativoId, { ...v, visibility, retrato });
    if (visibility !== v.visibility) {
      const { error } = await supabase.from('room_characters').update({ visibility }).eq('id', v.rcId);
      if (error) avisar(error.message, 'ruim');
    }
    if (retrato !== v.retrato) await publicarSnapshot(ativoId);
    avisar(visibility === 'private' ? 'Personagem privado: só você e o mestre veem.' : 'Personagem visível para a sala.', 'ok');
  }

  // ───────────── conexão (canal da sala + presença) ─────────────
  /** Sala apagada ou mestre desvinculou: o vínculo local perde o sentido. Só limpa quando o servidor confirma. */
  async function conferirVinculo(id: string) {
    const v = vinculo(id);
    if (!v || !sessao) return;
    const { data, error } = await supabase.from('room_characters').select('id').eq('id', v.rcId).maybeSingle();
    if (error || data || vinculo(id)?.rcId !== v.rcId) return;
    localStorage.removeItem(VINC + id);
    enviados.delete(v.rcId);
    gravarJson(FILA, fila().filter((e) => e.row.room_id !== v.roomId && e.row.room_character_id !== v.rcId));
    if (id === ativoId) { conectar(); avisar(`O vínculo com "${v.roomName}" foi desfeito na mesa (sala apagada ou o mestre desvinculou).`, 'ruim'); }
  }

  function conectar() {
    const v = vinculo(ativoId);
    const alvo = sessao && v ? v.roomId : '';
    if (alvo === canalSala && canal) { painel.render(); return; }
    if (canal) { void supabase.removeChannel(canal); canal = null; }
    canalSala = alvo;
    if (!sessao) { conn = 'sem-login'; painel.render(); return; }
    if (!alvo) { conn = 'sem-vinculo'; painel.render(); return; }
    conn = 'conectando';
    const ch = supabase.channel(`sala:${alvo}`, { config: { private: true, presence: { key: sessao.user.id } } });
    ch.on('presence', { event: 'sync' }, () => {});
    let jaEntrou = false;
    ch.subscribe((s) => {
      if (canal !== ch) return;
      if (s === 'SUBSCRIBED') {
        conn = 'conectado';
        void conferirVinculo(ativoId);
        void ch.track({ ficha: true, personagem: ativoNome || null });
        if (jaEntrou) void esvaziarFila();
        jaEntrou = true;
        void esvaziarFila();
      } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') {
        conn = navigator.onLine ? 'reconectando' : 'desconectado';
        if (navigator.onLine) void conferirVinculo(ativoId);
      }
      else if (s === 'CLOSED') conn = 'desconectado';
      painel.render();
    });
    canal = ch;
    painel.render();
  }
  addEventListener('offline', () => { if (canal) { conn = 'desconectado'; painel.render(); } });
  addEventListener('online', () => { if (canal) { conn = canal.state === 'joined' ? 'conectado' : 'reconectando'; painel.render(); void esvaziarFila(); } });
  setInterval(() => { if (navigator.onLine && fila().length) void esvaziarFila(); }, 15000);

  // ───────────── personagem aberto ─────────────
  function nomeLocal(id: string): Promise<string> {
    if (eMestre(id)) return Promise.resolve(document.querySelector<HTMLElement>('[data-dh3d-campaign-id]')?.dataset.dh3dCampaignName || 'Escudo do Mestre');
    return new Promise((res) => {
      try {
        const q = indexedDB.open('ficha-daggerheart');
        q.onerror = () => res('');
        q.onsuccess = () => {
          const db = q.result;
          try {
            const g = db.transaction('personagens').objectStore('personagens').get(id);
            g.onsuccess = () => { db.close(); res(g.result?.nome ?? ''); };
            g.onerror = () => { db.close(); res(''); };
          } catch { db.close(); res(''); }
        };
      } catch { res(''); }
    });
  }

  function verificarAtivo() {
    const id = parseAtivo();
    if (id === ativoId) {
      if (id && capturas.has(id) && vinculo(id) && !enviados.has(vinculo(id)!.rcId)) void sincronizarAbertura(id);
      return;
    }
    ativoId = id;
    ativoNome = '';
    mensagem = '';
    if (id) nomeLocal(id).then((n) => { if (ativoId === id) { ativoNome = n; painel.render(); } });
    conectar();
  }

  const painel = montarPainel({
    estado: () => ({
      logado: !!sessao, email: sessao?.user.email ?? '', ativoId, ativoNome, mestre: eMestre(ativoId),
      vinculo: vinculo(ativoId), conn, mensagem, tom, pendentes: fila().length,
    }),
    salas, vincular, desvincular, mudarOpcoes, rolagemLivre,
    abrirMesa: () => window.open(MESA, '_blank', 'noopener'),
    verificarLogin: async () => { sessao = (await supabase.auth.getSession()).data.session; conectar(); },
    sair: async () => { await supabase.auth.signOut(); },
  }, embutido);

  // ───────────── botão "Ir para a mesa" no topo da ficha, ao lado do tema ─────────────
  const ICONE_MAPA = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/></svg>';
  function destinoMesa(): { href: string; titulo: string } {
    const v = vinculo(ativoId);
    return v
      ? { href: `${MESA}#/sala/${encodeURIComponent(v.roomId)}`, titulo: `Ir para a mesa (${v.roomName})` }
      : { href: MESA, titulo: 'Ir para a mesa' };
  }
  function botaoMesa() {
    if (embutido) return;
    const tema = document.querySelector<HTMLElement>('header.topo .botao-tema');
    if (!tema) return;
    let b = document.querySelector<HTMLAnchorElement>('header.topo a.botao-mesa');
    if (!b) {
      b = document.createElement('a');
      b.className = 'botao-tema botao-mesa';
      b.innerHTML = ICONE_MAPA;
      tema.before(b);
    }
    const d = destinoMesa();
    if (b.getAttribute('href') !== d.href) b.setAttribute('href', d.href);
    if (b.title !== d.titulo) { b.title = d.titulo; b.setAttribute('aria-label', d.titulo); }
  }
  // o topo é da ficha (React): se ele for redesenhado sem o botão, o botão volta
  new MutationObserver(botaoMesa).observe(document.documentElement, { childList: true, subtree: true });

  supabase.auth.onAuthStateChange((_e, s) => {
    const mudouUsuario = (s?.user.id ?? '') !== (sessao?.user.id ?? '');
    sessao = s;
    if (mudouUsuario) { if (canal) { void supabase.removeChannel(canal); canal = null; canalSala = ''; } conectar(); }
    else painel.render();
  });
  // a sessão pode ter sido criada em outra aba (na mesa): o localStorage avisa
  addEventListener('storage', (e) => { if (e.key?.startsWith('sb-')) void supabase.auth.getSession().then(({ data }) => { if ((data.session?.user.id ?? '') !== (sessao?.user.id ?? '')) { sessao = data.session; conectar(); } }); });

  void supabase.auth.getSession().then(({ data }) => { sessao = data.session; verificarAtivo(); conectar(); });
  setInterval(() => { verificarAtivo(); botaoMesa(); }, 500);

  window.__mesaConector = { versao: 2, embutido, estado: () => ({ conn, ativoId, vinculo: vinculo(ativoId), fila: fila().length }) };
})();
