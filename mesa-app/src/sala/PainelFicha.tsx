import { useEffect, useState } from 'react';

/**
 * Ficha incorporada na mesa. A ficha mora no aparelho (IndexedDB da mesma origem), então a mesa só sabe
 * qual ficha abrir pelo vínculo que o Conector grava neste aparelho (`mesa:vinculo:<personagem>`).
 * A ficha continua a fonte da verdade: quem edita é ela, e o HUD atualiza pelo envio que já existe.
 */
export interface FichaLocal { chave: string; nome: string; href: string; escudo: boolean }

const VINC = 'mesa:vinculo:';

export function fichaLocalDaSala(roomId: string): FichaLocal | null {
  let achada: FichaLocal | null = null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(VINC)) continue;
      let v: { roomId?: string } | null = null;
      try { v = JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { continue; } // vínculo corrompido: ignora só ele
      if (v?.roomId !== roomId) continue;
      const chave = k.slice(VINC.length);
      const escudo = chave.startsWith('escudo:');
      const f = { chave, escudo, nome: escudo ? 'Escudo do Mestre' : 'Ficha', href: escudo ? '/mestre' : `/personagem/${encodeURIComponent(chave)}/ficha` };
      // o personagem vence o escudo, se houver os dois
      if (!achada || (achada.escudo && !escudo)) achada = f;
    }
  } catch { /* sem localStorage */ }
  return achada;
}

/** relê o vínculo quando outra aba (a ficha) muda o localStorage */
export function useFichaLocal(roomId: string): FichaLocal | null {
  const [f, setF] = useState(() => fichaLocalDaSala(roomId));
  useEffect(() => {
    const ler = () => setF((cur) => { const n = fichaLocalDaSala(roomId); return cur?.href === n?.href ? cur : n; });
    ler();
    const aoMudar = (e: StorageEvent) => { if (!e.key || e.key.startsWith(VINC)) ler(); };
    addEventListener('storage', aoMudar);
    addEventListener('focus', ler);
    return () => { removeEventListener('storage', aoMudar); removeEventListener('focus', ler); };
  }, [roomId]);
  return f;
}

/** Mantido montado depois da 1ª abertura: fechar e reabrir não recarrega a ficha. */
export function PainelFicha({ ficha, aberto, onFechar }: { ficha: FichaLocal; aberto: boolean; onFechar: () => void }) {
  const [montado, setMontado] = useState(aberto);
  useEffect(() => { if (aberto) setMontado(true); }, [aberto]);
  if (!montado) return null;
  return (
    <aside className="painel-ficha" aria-label={ficha.nome} hidden={!aberto}>
      <div className="painel-ficha-topo">
        <strong>{ficha.nome}</strong>
        <span className="dica">As mudanças vão para a mesa sozinhas.</span>
        <a className="btn btn-mini" href={ficha.href} title="Abrir a ficha inteira nesta aba">Tela cheia</a>
        <button type="button" className="btn btn-mini" onClick={onFechar} aria-label="Fechar a ficha">✕</button>
      </div>
      <iframe className="painel-ficha-quadro" src={ficha.href} title={ficha.nome} />
    </aside>
  );
}
