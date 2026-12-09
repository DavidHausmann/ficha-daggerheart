import { useCallback, useEffect, useRef } from 'react';

/** Uma ação do próprio usuário que pode ser desfeita e refeita (as duas funções já falam com o banco). */
export interface Acao {
  rotulo: string;
  desfazer: () => Promise<unknown> | void;
  refazer: () => Promise<unknown> | void;
}

const MAX = 50;

/** o foco está num campo de texto? (aí Ctrl+Z é do campo, não da mesa) */
function digitando(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * Desfazer/refazer das ações do usuário nesta sessão, no mapa atual (`chave`): Ctrl+Z, Ctrl+Y e Ctrl+Shift+Z.
 * A pilha guarda no máximo 50 ações e é esvaziada quando o mapa muda.
 */
export function useHistorico(chave: string | null, aviso: (texto: string) => void) {
  const feitas = useRef<Acao[]>([]);
  const desfeitas = useRef<Acao[]>([]);
  const avisoRef = useRef(aviso);
  avisoRef.current = aviso;

  useEffect(() => { feitas.current = []; desfeitas.current = []; }, [chave]);

  const registrar = useCallback((a: Acao) => {
    feitas.current.push(a);
    if (feitas.current.length > MAX) feitas.current.shift();
    desfeitas.current = [];
  }, []);

  // toques seguidos (Ctrl+Z, Ctrl+Z…) entram numa fila: cada um espera o anterior terminar de falar com o banco
  const fila = useRef<Promise<void>>(Promise.resolve());
  const executar = useCallback((de: React.MutableRefObject<Acao[]>, para: React.MutableRefObject<Acao[]>, refazer: boolean) => {
    fila.current = fila.current.then(async () => {
      const a = de.current.pop();
      if (!a) { avisoRef.current(refazer ? 'Nada para refazer.' : 'Nada para desfazer.'); return; }
      try {
        await (refazer ? a.refazer() : a.desfazer());
        para.current.push(a);
        if (para.current.length > MAX) para.current.shift();
        avisoRef.current(`${refazer ? 'Refeito' : 'Desfeito'}: ${a.rotulo}`);
      } catch (e) {
        avisoRef.current(`Não deu para ${refazer ? 'refazer' : 'desfazer'}: ${a.rotulo}`);
        console.warn('[histórico]', e);
      }
    });
    return fila.current;
  }, []);

  const desfazer = useCallback(() => executar(feitas, desfeitas, false), [executar]);
  const refazer = useCallback(() => executar(desfeitas, feitas, true), [executar]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || digitando(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); desfazer(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); refazer(); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [desfazer, refazer]);

  return { registrar, desfazer, refazer };
}
