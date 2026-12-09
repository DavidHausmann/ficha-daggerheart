// Painel "Mesa" que o Conector põe na ficha (DOM puro: a ficha é compilada e não dá para usar os componentes dela).
import type { Conn, Vinculo } from './main';

interface Estado {
  logado: boolean; email: string; ativoId: string; ativoNome: string; mestre: boolean;
  vinculo: Vinculo | null; conn: Conn; mensagem: string; tom: '' | 'ok' | 'ruim'; pendentes: number;
}
interface Acoes {
  estado: () => Estado;
  salas: () => Promise<{ id: string; name: string }[]>;
  vincular: (roomId: string, roomName: string, vis: 'public' | 'private', retrato: boolean) => Promise<void>;
  desvincular: () => Promise<void>;
  mudarOpcoes: (vis: 'public' | 'private', retrato: boolean) => Promise<void>;
  rolagemLivre: (formula: string) => void;
  abrirMesa: () => void;
  verificarLogin: () => Promise<void>;
  sair: () => Promise<void>;
}

const CONN: Record<Conn, [string, string]> = {
  'sem-login': ['Sem login', '#6b6b72'],
  'sem-vinculo': ['Sem vínculo', '#6b6b72'],
  conectando: ['Conectando…', '#c9a15a'],
  conectado: ['Conectado', '#4fbf8f'],
  reconectando: ['Reconectando…', '#c9a15a'],
  desconectado: ['Desconectado', '#ef8a92'],
};
const RECOLHIDO = 'mesa:conector:recolhido';

const CSS = `
#mesa-conector{position:fixed;left:16px;bottom:16px;z-index:2147483646;width:300px;max-width:calc(100vw - 32px);border-radius:12px;
  border:1px solid #2b2b35;background:#17171d;color:#efe9dd;box-shadow:0 16px 40px rgba(0,0,0,.45);font:12px/1.45 "Segoe UI",system-ui,sans-serif}
#mesa-conector *{box-sizing:border-box}
#mesa-conector button,#mesa-conector select,#mesa-conector input[type=text]{font:inherit;border-radius:8px;border:1px solid #2b2b35;background:#1f1f27;color:#efe9dd;padding:6px 9px}
#mesa-conector button{cursor:pointer}
#mesa-conector button:hover{border-color:#c9a15a}
#mesa-conector button:focus-visible,#mesa-conector select:focus-visible,#mesa-conector input:focus-visible{outline:2px solid #c9a15a;outline-offset:1px}
#mesa-conector button:disabled{opacity:.55;cursor:default}
#mesa-conector .mc-topo{width:100%;display:flex;align-items:center;gap:8px;border:0;border-radius:12px 12px 0 0;background:#101014;padding:9px 12px;text-align:left;font-weight:700}
#mesa-conector .mc-ponto{width:9px;height:9px;border-radius:99px;margin-left:auto;flex:none}
#mesa-conector .mc-corpo{display:grid;gap:8px;padding:12px}
#mesa-conector .mc-suave{color:#9a958c}
#mesa-conector .mc-linha{display:flex;gap:6px}
#mesa-conector .mc-linha>*{flex:1;min-width:0}
#mesa-conector label{display:grid;gap:3px}
#mesa-conector label.mc-check{display:flex;gap:6px;align-items:flex-start}
#mesa-conector ul{margin:0;padding-left:16px}
#mesa-conector .mc-msg{min-height:16px}
#mesa-conector .mc-primario{background:#c9a15a;color:#17171d;border-color:#c9a15a;font-weight:700}
`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function montarPainel(a: Acoes, embutido = false) {
  const host = document.createElement('section');
  host.id = 'mesa-conector';
  host.setAttribute('aria-label', 'Conector da mesa');
  host.innerHTML = `<style>${CSS}</style>
    <button type="button" class="mc-topo" aria-expanded="true"><span>Mesa</span><span class="mc-st mc-suave" role="status" aria-live="polite"></span><span class="mc-ponto" aria-hidden="true"></span></button>
    <div class="mc-corpo"></div>`;
  const topo = host.querySelector<HTMLButtonElement>('.mc-topo')!;
  const st = host.querySelector<HTMLElement>('.mc-st')!;
  const ponto = host.querySelector<HTMLElement>('.mc-ponto')!;
  const corpo = host.querySelector<HTMLElement>('.mc-corpo')!;
  let recolhido = localStorage.getItem(RECOLHIDO) === '1';
  let modo = '';
  let listaSalas: { id: string; name: string }[] | null = null;

  topo.addEventListener('click', () => { recolhido = !recolhido; localStorage.setItem(RECOLHIDO, recolhido ? '1' : '0'); render(); });

  function montar(e: Estado) {
    if (!e.logado) {
      corpo.innerHTML = `<p>Entre na mesa com a sua conta para vincular esta ficha. O login é o mesmo da mesa.</p>
        <div class="mc-linha"><button type="button" class="mc-primario" data-a="abrir">Abrir a mesa</button><button type="button" data-a="login">Já entrei</button></div>
        <p class="mc-msg" role="status"></p>`;
      return;
    }
    if (!e.ativoId) {
      corpo.innerHTML = `<p class="mc-suave">Abra a ficha de um personagem (ou o Escudo do Mestre) para vincular à mesa.</p>
        <p class="mc-suave">Conta: ${esc(e.email)} · <button type="button" data-a="sair">Sair</button></p><p class="mc-msg" role="status"></p>`;
      return;
    }
    if (!e.vinculo) {
      corpo.innerHTML = `<p>${e.mestre ? 'Escudo do Mestre' : 'Personagem'}: <strong class="mc-nome"></strong></p>
        <label>Sala<select data-c="sala"><option value="">Carregando…</option></select></label>
        ${e.mestre ? '<p class="mc-suave">Vai para a mesa: o resultado das rolagens do Escudo.</p>' : `
        <details><summary>O que será compartilhado</summary><ul>
          <li>Nome, nível, classe e subclasse</li><li>Evasão e Limiares</li><li>PV, Estresse, Esperança e Armadura (máx. e marcados)</li>
          <li>Condições e forma bestial</li><li>Resultado das rolagens e o que mudou, com a causa</li></ul>
          <p class="mc-suave">Nada de inventário, diário, notas ou história.</p></details>
        <label>Quem vê<select data-c="vis"><option value="public">Toda a sala</option><option value="private">Só eu e o mestre</option></select></label>
        <label class="mc-check"><input type="checkbox" data-c="retrato"> Enviar também o retrato (pequeno)</label>`}
        <button type="button" class="mc-primario" data-a="vincular" disabled>Concordo e vincular</button>
        <p class="mc-msg" role="status"></p>`;
      void carregarSalas();
      return;
    }
    corpo.innerHTML = `<p><strong class="mc-nome"></strong> → <strong class="mc-sala"></strong></p>
      <p class="mc-suave mc-fila"></p>
      ${e.mestre ? '' : `<label>Quem vê<select data-c="vis"><option value="public">Toda a sala</option><option value="private">Só eu e o mestre</option></select></label>
      <label class="mc-check"><input type="checkbox" data-c="retrato"> Enviar o retrato</label>`}
      <form data-f="livre"><label>Rolagem livre<span class="mc-linha"><input type="text" data-c="formula" placeholder="ex.: 1d2 + 2d3" autocomplete="off" spellcheck="false" maxlength="80"><button type="submit">Rolar</button></span></label></form>
      <div class="mc-linha"><button type="button" data-a="abrir">Abrir a mesa</button><button type="button" data-a="desvincular">Desvincular</button></div>
      <p class="mc-msg" role="status"></p>`;
  }

  async function carregarSalas() {
    listaSalas = await a.salas();
    const sel = corpo.querySelector<HTMLSelectElement>('[data-c="sala"]');
    if (!sel) return;
    sel.innerHTML = listaSalas.length
      ? listaSalas.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')
      : '<option value="">Você ainda não entrou em nenhuma sala</option>';
    corpo.querySelector<HTMLButtonElement>('[data-a="vincular"]')!.disabled = !listaSalas.length;
  }

  corpo.addEventListener('click', (ev) => {
    const b = (ev.target as Element).closest<HTMLButtonElement>('button[data-a]');
    if (!b) return;
    const acao = b.dataset.a;
    if (acao === 'abrir') a.abrirMesa();
    else if (acao === 'login') void a.verificarLogin();
    else if (acao === 'sair') void a.sair();
    else if (acao === 'desvincular') void a.desvincular();
    else if (acao === 'vincular') {
      const sel = corpo.querySelector<HTMLSelectElement>('[data-c="sala"]')!;
      const sala = listaSalas?.find((s) => s.id === sel.value);
      if (!sala) return;
      const vis = (corpo.querySelector<HTMLSelectElement>('[data-c="vis"]')?.value ?? 'public') as 'public' | 'private';
      const retrato = !!corpo.querySelector<HTMLInputElement>('[data-c="retrato"]')?.checked;
      b.disabled = true;
      void a.vincular(sala.id, sala.name, vis, retrato).finally(() => { b.disabled = false; });
    }
  });
  corpo.addEventListener('change', (ev) => {
    const el = ev.target as HTMLElement;
    const e = a.estado();
    if (!e.vinculo || !(el.dataset.c === 'vis' || el.dataset.c === 'retrato')) return;
    const vis = (corpo.querySelector<HTMLSelectElement>('[data-c="vis"]')?.value ?? 'public') as 'public' | 'private';
    const retrato = !!corpo.querySelector<HTMLInputElement>('[data-c="retrato"]')?.checked;
    void a.mudarOpcoes(vis, retrato);
  });
  corpo.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const inp = corpo.querySelector<HTMLInputElement>('[data-c="formula"]');
    const f = inp?.value.trim();
    if (f) { a.rolagemLivre(f); inp!.select(); }
  });

  function render() {
    const e = a.estado();
    const novoModo = `${e.logado}|${e.ativoId}|${e.vinculo?.rcId ?? ''}`;
    if (novoModo !== modo) { modo = novoModo; montar(e); }
    const [txt, cor] = CONN[e.conn];
    st.textContent = e.vinculo ? txt : e.logado ? '' : 'sem login';
    ponto.style.background = cor;
    topo.setAttribute('aria-expanded', String(!recolhido));
    corpo.style.display = recolhido ? 'none' : 'grid';
    const nome = corpo.querySelector('.mc-nome');
    if (nome) nome.textContent = e.ativoNome || (e.mestre ? 'Escudo do Mestre' : 'Personagem');
    const sala = corpo.querySelector('.mc-sala');
    if (sala && e.vinculo) sala.textContent = e.vinculo.roomName;
    const fila = corpo.querySelector('.mc-fila');
    if (fila) fila.textContent = `${txt}${e.pendentes ? ` · ${e.pendentes} envio(s) aguardando conexão` : ''}`;
    const vis = corpo.querySelector<HTMLSelectElement>('[data-c="vis"]');
    if (vis && e.vinculo && document.activeElement !== vis) vis.value = e.vinculo.visibility;
    const ret = corpo.querySelector<HTMLInputElement>('[data-c="retrato"]');
    if (ret && e.vinculo) ret.checked = e.vinculo.retrato;
    const msg = corpo.querySelector<HTMLElement>('.mc-msg');
    if (msg) { msg.textContent = e.mensagem; msg.style.color = e.tom === 'ruim' ? '#ef8a92' : e.tom === 'ok' ? '#4fbf8f' : '#c9a15a'; }
  }

  // dentro da mesa (ficha incorporada) o painel some: a própria mesa mostra a conexão
  const pronto = () => { if (!embutido) document.body.append(host); render(); };
  if (document.body) pronto(); else document.addEventListener('DOMContentLoaded', pronto);
  return { render };
}
