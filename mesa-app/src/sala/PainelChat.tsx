import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Member } from '../supabase';
import { detalheDados, type Chat, type Item } from './useChat';

interface Props {
  chat: Chat;
  members: Member[];
  userId: string;
  isGm: boolean;
  online: Set<string>;
  dados3d: boolean;
  onDados3d: (v: boolean) => void;
}

const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/**
 * Chat e log de rolagens. Comandos: "/r 2d6+3 rótulo" rola na mesa; "/rp ..." rola em privado
 * (só você e o mestre veem). O sorteio é feito no servidor.
 */
export function PainelChat({ chat, members, userId, isGm, online, dados3d, onDados3d }: Props) {
  const [texto, setTexto] = useState('');
  const [para, setPara] = useState('');
  const [formula, setFormula] = useState('');
  const [privada, setPrivada] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const lista = useRef<HTMLOListElement>(null);
  const noFim = useRef(true);
  const nome = (id: string | null) => members.find((m) => m.user_id === id)?.display_name ?? 'Alguém que saiu';
  const outros = members.filter((m) => m.user_id !== userId);
  // destinatário que saiu da sala volta para "Todos"
  const destino = outros.some((m) => m.user_id === para) ? para : '';

  // mantém a rolagem no fim quando chega algo novo (se a pessoa não estiver lendo mais acima)
  useLayoutEffect(() => {
    const el = lista.current;
    if (el && noFim.current) el.scrollTop = el.scrollHeight;
  }, [chat.itens.length]);
  useEffect(() => { if (lista.current) lista.current.scrollTop = lista.current.scrollHeight; }, []);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    const t = texto.trim();
    if (!t || enviando) return;
    setEnviando(true);
    noFim.current = true;
    const cmd = /^\/(rp?)\s+(\S+)\s*(.*)$/i.exec(t);
    const ok = cmd ? await chat.rolar(cmd[2], cmd[3] || null, cmd[1].toLowerCase() === 'rp') : await chat.enviar(t, destino || null);
    setEnviando(false);
    if (ok) setTexto('');
  }

  async function rolar(e: React.FormEvent) {
    e.preventDefault();
    const f = formula.trim();
    if (!f || enviando) return;
    setEnviando(true);
    noFim.current = true;
    const ok = await chat.rolar(f, null, privada);
    setEnviando(false);
    if (ok) setFormula('');
  }

  function linha(it: Item) {
    const meu = it.user_id === userId;
    const podeApagar = (it.tipo === 'msg' && meu) || isGm;
    const apagar = podeApagar && (
      <button type="button" className="btn-apagar" aria-label="Apagar" title="Apagar" onClick={() => chat.apagar(it)}>×</button>
    );
    if (it.tipo === 'msg') {
      const sussurro = it.to_user !== null;
      return (
        <li key={`m-${it.id}`} className={`chat-item${sussurro ? ' sussurro' : ''}${meu ? ' meu' : ''}`}>
          <div className="chat-cab">
            <strong>{nome(it.user_id)}</strong>
            {sussurro && <span className="selo">{meu ? `sussurro para ${nome(it.to_user)}` : 'sussurro para você'}</span>}
            <time dateTime={it.created_at}>{hora(it.created_at)}</time>
            {apagar}
          </div>
          <p className="chat-texto">{it.body}</p>
        </li>
      );
    }
    const com = typeof it.meta?.com === 'string' ? it.meta.com : null;
    return (
      <li key={`r-${it.id}`} className={`chat-item rolagem${it.private ? ' sussurro' : ''}`}>
        <div className="chat-cab">
          <strong>{it.character_name ?? nome(it.user_id)}</strong>
          {it.character_name && <span className="dica">({nome(it.user_id)})</span>}
          <span className="selo" title={it.source === 'mesa' ? 'Sorteada pelo servidor da mesa' : 'Calculada pela ficha do jogador'}>
            {it.source === 'mesa' ? 'mesa' : 'ficha'}
          </span>
          {it.private && <span className="selo">privada</span>}
          <time dateTime={it.created_at}>{hora(it.created_at)}</time>
          {apagar}
        </div>
        <p className="rolagem-linha">
          {it.label && <span className="rolagem-rotulo">{it.label}: </span>}
          <code>{it.formula}</code> <span className="dica">{detalheDados(it)}</span>
          <span className="rolagem-total" aria-label={`total ${it.total}`}>{it.total}</span>
          {com && <span className="rolagem-com"> {com}</span>}
        </p>
      </li>
    );
  }

  return (
    <div className="painel-lateral painel-chat">
      <h2>Chat e rolagens</h2>
      <p className="dica">{online.size} online · <kbd>/r 2d6+3</kbd> rola · <kbd>/rp</kbd> rola em privado</p>
      <label className="check"><input type="checkbox" checked={dados3d} onChange={(e) => onDados3d(e.target.checked)} /> Mostrar dados 3D sobre o mapa</label>
      {chat.temMais && <button type="button" className="btn btn-mini" onClick={() => { noFim.current = false; chat.maisAntigas(); }}>Ver anteriores</button>}
      <ol ref={lista} className="chat-lista" role="log" aria-live="polite" aria-label="Mensagens e rolagens"
        onScroll={(e) => { const el = e.currentTarget; noFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {chat.itens.length === 0 && <li className="dica">Nada por aqui ainda.</li>}
        {chat.itens.map(linha)}
      </ol>
      {chat.erro && <p className="erro" role="alert">{chat.erro} <button type="button" className="btn btn-mini" onClick={chat.limparErro}>OK</button></p>}

      <form className="chat-form" onSubmit={enviar}>
        <div className="campo">
          <label htmlFor="chat-para">Para</label>
          <select id="chat-para" value={destino} onChange={(e) => setPara(e.target.value)}>
            <option value="">Todos</option>
            {outros.map((m) => (
              <option key={m.user_id} value={m.user_id}>{m.display_name} (sussurro{online.has(m.user_id) ? '' : ', fora da sala'})</option>
            ))}
          </select>
        </div>
        <div className="chat-envio">
          <label htmlFor="chat-texto" className="sr-only">Mensagem</label>
          <textarea id="chat-texto" rows={2} maxLength={2000} value={texto} placeholder="Mensagem (Enter envia, Shift+Enter quebra linha)"
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
          <button className="btn btn-primario btn-mini" disabled={enviando || !texto.trim()}>Enviar</button>
        </div>
      </form>

      <form className="chat-rolar" onSubmit={rolar}>
        <label htmlFor="chat-formula">Rolagem livre</label>
        <div className="chat-envio">
          <input id="chat-formula" value={formula} onChange={(e) => setFormula(e.target.value)} placeholder="ex.: 1d2+2d3, d20+5"
            autoComplete="off" spellCheck={false} maxLength={120} />
          <button className="btn btn-mini" disabled={enviando || !formula.trim()}>Rolar</button>
        </div>
        <label className="check"><input type="checkbox" checked={privada} onChange={(e) => setPrivada(e.target.checked)} /> Privada ({isGm ? 'só os mestres veem' : 'só você e o mestre veem'})</label>
      </form>
    </div>
  );
}
