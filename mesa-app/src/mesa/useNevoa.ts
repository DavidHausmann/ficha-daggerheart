import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorText, supabase } from '../supabase';
import { criarRevelado, FOG_COLS, Mascara, salvarNevoa, type FogInfo, type FogRow } from './nevoa';
import type { MapRow } from './tipos';

export interface Nevoa {
  ligada: boolean;
  /** versão da névoa no banco (muda a cada salvamento) */
  versao: number;
  /** máscara editável (só o mestre, com a névoa ligada) */
  mascara: Mascara | null;
  revelado: (x: number, y: number) => boolean;
  salvando: boolean;
  erro: string;
  /** mestre: depois de pintar na máscara, agenda o salvamento */
  editada: () => void;
  ligar: (sim: boolean) => Promise<void>;
  recarregar: () => void;
}

const ESPERA = 500;

export function useNevoa(map: MapRow | null, isGm: boolean): Nevoa {
  const [fog, setFog] = useState<FogInfo | null>(null);
  const [mascara, setMascara] = useState<Mascara | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const linha = useRef<FogRow | null>(null);
  const mascaraRef = useRef<Mascara | null>(null);
  mascaraRef.current = mascara;
  const mapRef = useRef(map);
  mapRef.current = map;
  const fila = useRef<{ timer: number; rodando: boolean; pendente: boolean }>({ timer: 0, rodando: false, pendente: false });
  const mapId = map?.ready ? map.id : null;

  const recarregar = useCallback(async () => {
    const m = mapRef.current;
    if (!m || !m.ready) { setFog(null); setMascara(null); linha.current = null; return; }
    if (!isGm) {
      const { data, error } = await supabase.rpc('player_fog', { m: m.id });
      if (mapRef.current?.id !== m.id) return;
      if (error) { setErro(errorText(error)); return; }
      setFog(data as FogInfo);
      return;
    }
    const { data, error } = await supabase.from('fog').select(FOG_COLS).eq('map_id', m.id).maybeSingle();
    if (mapRef.current?.id !== m.id) return;
    if (error) { setErro(errorText(error)); return; }
    const row = data as FogRow | null;
    if (fila.current.rodando) return;              // o próprio salvamento vai atualizar
    linha.current = row;
    setFog(row);
    if (!row?.enabled || !row.mask_path) { setMascara(null); return; }
    if (mascaraRef.current?.path === row.mask_path && mascaraRef.current.map.id === m.id) return;
    try {
      const nova = await Mascara.carregar(m, row.mask_path);
      if (mapRef.current?.id === m.id) setMascara(nova);
    } catch (e) { setErro(errorText(e)); }
  }, [isGm]);

  useEffect(() => {
    setFog(null); setMascara(null); linha.current = null; setErro('');
    recarregar();
  }, [mapId, recarregar]);

  const salvar = useCallback(async () => {
    const f = fila.current;
    const m = mapRef.current, mk = mascaraRef.current;
    if (!m || !mk || mk.map.id !== m.id) return;
    if (f.rodando) { f.pendente = true; return; }
    f.rodando = true;
    setSalvando(true);
    try {
      do {
        f.pendente = false;
        const row = await salvarNevoa(m, mk, linha.current, true);
        linha.current = row;
        if (mapRef.current?.id === m.id) setFog(row);
      } while (f.pendente);
      setErro('');
    } catch (e) {
      setErro('A névoa não foi salva: ' + errorText(e));
    } finally {
      f.rodando = false;
      setSalvando(false);
    }
  }, []);

  const editada = useCallback(() => {
    clearTimeout(fila.current.timer);
    fila.current.timer = window.setTimeout(salvar, ESPERA);
  }, [salvar]);
  useEffect(() => () => clearTimeout(fila.current.timer), []);

  const ligar = useCallback(async (sim: boolean) => {
    const m = mapRef.current;
    if (!m) return;
    setErro('');
    if (!sim) {
      clearTimeout(fila.current.timer);
      const { data, error } = await supabase.from('fog').update({ enabled: false }).eq('map_id', m.id).select(FOG_COLS).single();
      if (error) { setErro(errorText(error)); return; }
      linha.current = data as FogRow;
      setFog(data as FogRow);
      setMascara(null);
      return;
    }
    const row = linha.current;
    if (row?.mask_path) {
      // religar: volta a máscara que já existia
      const { data, error } = await supabase.from('fog').update({ enabled: true }).eq('map_id', m.id).select(FOG_COLS).single();
      if (error) { setErro(errorText(error)); return; }
      linha.current = data as FogRow;
      setFog(data as FogRow);
      try { setMascara(await Mascara.carregar(m, row.mask_path)); } catch (e) { setErro(errorText(e)); }
      return;
    }
    // primeira vez: tudo coberto (não há recortes a gerar)
    const mk = new Mascara(m);
    mk.preencher(false);
    setMascara(mk);
    mascaraRef.current = mk;
    await salvar();
  }, [salvar]);

  const revelado = useMemo(() => criarRevelado(fog), [fog]);
  return {
    ligada: !!fog?.enabled,
    versao: fog?.version ?? 0,
    mascara: isGm && fog?.enabled ? mascara : null,
    revelado,
    salvando,
    erro,
    editada,
    ligar,
    recarregar,
  };
}
