import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** Um item do menu de contexto; `sep` põe um separador antes dele. */
export interface ItemMenu {
  rotulo: string;
  acao: () => void;
  perigo?: boolean;
  desabilitado?: boolean;
  sep?: boolean;
}

/** O que está sob o ponteiro quando o menu abre. */
export type AlvoMenu =
  | { kind: 'token' | 'wall' | 'door' | 'light' | 'drawing' | 'template'; id: string }
  | { kind: 'vazio' };

export interface ConteudoMenu { titulo: string; itens: ItemMenu[] }

interface Props extends ConteudoMenu {
  /** ponto da tela (clientX/Y) onde o menu abre */
  x: number;
  y: number;
  /** `devolverFoco`: Esc/escolha devolvem o foco ao mapa; clique fora, roda ou janela mudando não */
  onFechar: (devolverFoco: boolean) => void;
}

const MARGEM = 6;

/**
 * Menu flutuante pequeno (role="menu"): setas, Home/End, Enter/Espaço e Esc; fecha com clique fora,
 * roda do mouse (zoom/rolagem), janela redimensionada ou perdendo o foco. Fica sempre dentro da tela.
 */
export function MenuContexto({ x, y, titulo, itens, onFechar }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const fechar = useRef(onFechar);
  fechar.current = onFechar;

  // mede e encaixa na tela antes de pintar; foco no primeiro item ativo
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    let left = x, top = y;
    if (left + r.width > innerWidth - MARGEM) left = Math.max(MARGEM, Math.min(x - r.width, innerWidth - MARGEM - r.width));
    if (top + r.height > innerHeight - MARGEM) top = Math.max(MARGEM, innerHeight - MARGEM - r.height);
    setPos({ left: Math.max(MARGEM, left), top: Math.max(MARGEM, top) });
    botoes()[0]?.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    const fora = (e: Event) => { if (!ref.current?.contains(e.target as Node)) fechar.current(false); };
    const sempre = () => fechar.current(false);
    document.addEventListener('pointerdown', fora, true);
    addEventListener('wheel', fora, { capture: true, passive: true });
    addEventListener('resize', sempre);
    addEventListener('blur', sempre);
    return () => {
      document.removeEventListener('pointerdown', fora, true);
      removeEventListener('wheel', fora, { capture: true });
      removeEventListener('resize', sempre);
      removeEventListener('blur', sempre);
    };
  }, []);

  function botoes(): HTMLButtonElement[] {
    return [...(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
  }

  function onKey(e: React.KeyboardEvent) {
    const lista = botoes();
    const i = lista.indexOf(document.activeElement as HTMLButtonElement);
    let alvo: HTMLButtonElement | undefined;
    if (e.key === 'ArrowDown') alvo = lista[(i + 1) % lista.length];
    else if (e.key === 'ArrowUp') alvo = lista[(i - 1 + lista.length) % lista.length];
    else if (e.key === 'Home') alvo = lista[0];
    else if (e.key === 'End') alvo = lista[lista.length - 1];
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fechar.current(true); return; }
    else if (e.key === 'Tab') { e.preventDefault(); fechar.current(true); return; }
    else return;
    e.preventDefault();
    e.stopPropagation();
    alvo?.focus();
  }

  return (
    <div ref={ref} className="menu-contexto" role="menu" aria-label={titulo || 'Ações'} onKeyDown={onKey}
      style={pos ? { left: pos.left, top: pos.top } : { left: x, top: y, visibility: 'hidden' }}
      onContextMenu={(e) => e.preventDefault()} onPointerDown={(e) => e.stopPropagation()}>
      {titulo && <div className="menu-titulo" aria-hidden="true">{titulo}</div>}
      {itens.map((it, i) => (
        <div key={i} role="none">
          {it.sep && i > 0 && <div className="menu-sep" role="separator" />}
          <button type="button" role="menuitem" tabIndex={-1} className={it.perigo ? 'menu-item perigo' : 'menu-item'}
            aria-disabled={it.desabilitado || undefined}
            onClick={() => { if (it.desabilitado) return; fechar.current(true); it.acao(); }}>
            {it.rotulo}
          </button>
        </div>
      ))}
    </div>
  );
}
