import { useEffect, useRef, useState } from 'react';
import { errorText, supabase } from '../supabase';
import { ConfirmDialog } from '../ConfirmDialog';
import { apagarArquivosDoMapa, enviarMapa, type Progresso } from './tiles';
import { gridOf, type Grid, type MapRow } from './tipos';

interface Props {
  roomId: string;
  maps: MapRow[];
  activeId: string | null;
  viewId: string | null;
  onView: (id: string) => void;
  onActivate: (id: string | null) => void;
  onGrid: (mapId: string, grid: Grid) => void;
}

export function PainelMapas({ roomId, maps, activeId, viewId, onView, onActivate, onGrid }: Props) {
  const [progresso, setProgresso] = useState<Progresso | null>(null);
  const [error, setError] = useState('');
  const [apagar, setApagar] = useState<MapRow | null>(null);
  const viewed = maps.find((m) => m.id === viewId) ?? null;

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const file = data.get('arquivo') as File | null;
    if (!file || !file.size) return;
    const name = String(data.get('nome') ?? '').trim() || file.name.replace(/\.[^.]+$/, '').slice(0, 80);
    setError('');
    setProgresso({ feitos: 0, total: 1 });
    try {
      const id = await enviarMapa(file, roomId, name, setProgresso);
      form.reset();
      onView(id);
      if (!activeId) onActivate(id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProgresso(null);
    }
  }

  async function confirmarApagar() {
    const m = apagar;
    if (!m) return;
    setError('');
    if (m.id === activeId) onActivate(null);
    await apagarArquivosDoMapa(roomId, m.id, m.levels);
    const { error } = await supabase.from('maps').delete().eq('id', m.id);
    if (error) setError(errorText(error));
  }

  return (
    <div className="painel-lateral">
      <h2>Mapas</h2>
      {error && <p className="erro" role="alert">{error}</p>}
      {maps.length === 0 ? <p className="dica">Nenhum mapa ainda. Envie uma imagem abaixo.</p> : (
        <ul className="lista-mapas">
          {maps.map((m) => (
            <li key={m.id} className={m.id === viewId ? 'vendo' : undefined}>
              <button type="button" className="link nome-mapa" onClick={() => onView(m.id)} aria-current={m.id === viewId}>
                {m.name}
              </button>
              <span className="dica">{m.width}×{m.height}{!m.ready && ' · processando'}</span>
              {m.id === activeId
                ? <span className="selo selo-mestre">Jogadores veem</span>
                : <button type="button" className="btn btn-mini" disabled={!m.ready} onClick={() => onActivate(m.id)}>Mostrar aos jogadores</button>}
              <button type="button" className="btn btn-mini btn-perigo" onClick={() => setApagar(m)}>Excluir</button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={enviar} className="form-mapa">
        <h3>Enviar mapa</h3>
        <div className="campo">
          <label htmlFor="mapa-arquivo">Imagem (JPG, PNG ou WebP, até 40 MB)</label>
          <input id="mapa-arquivo" name="arquivo" type="file" accept="image/png,image/jpeg,image/webp" required disabled={!!progresso} />
        </div>
        <div className="campo">
          <label htmlFor="mapa-nome">Nome (opcional)</label>
          <input id="mapa-nome" name="nome" type="text" maxLength={80} autoComplete="off" disabled={!!progresso} />
        </div>
        {progresso ? (
          <div className="campo">
            <label htmlFor="mapa-prog">Cortando e enviando… {progresso.feitos}/{progresso.total}</label>
            <progress id="mapa-prog" max={progresso.total} value={progresso.feitos} />
          </div>
        ) : <button className="btn btn-primario">Enviar</button>}
        <p className="dica">O mapa é cortado em partes no seu navegador e guardado em área privada. Jogadores só recebem as partes por links temporários.</p>
      </form>

      {viewed && <Grade key={viewed.id} map={viewed} onGrid={onGrid} />}
      {viewed && <Escuridao key={`e-${viewed.id}`} map={viewed} />}

      <ConfirmDialog open={!!apagar} title="Excluir mapa"
        message={`Excluir "${apagar?.name ?? ''}" e todos os tokens dele? Esta ação não pode ser desfeita.`}
        confirmLabel="Excluir mapa" danger onConfirm={confirmarApagar} onClose={() => setApagar(null)} />
    </div>
  );
}

function Grade({ map, onGrid }: { map: MapRow; onGrid: (mapId: string, grid: Grid) => void }) {
  const [g, setG] = useState<Grid>(() => gridOf(map));
  const timer = useRef(0);
  // mudanças vindas de outro mestre
  useEffect(() => { setG(gridOf(map)); }, [map.grid]); // eslint-disable-line react-hooks/exhaustive-deps

  function set<K extends keyof Grid>(k: K, v: Grid[K]) {
    const n = { ...g, [k]: v };
    setG(n);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onGrid(map.id, n), 250);
  }

  return (
    <fieldset className="grade-campos">
      <legend>Grade de “{map.name}”</legend>
      <div className="campo">
        <label htmlFor="g-tipo">Tipo</label>
        <select id="g-tipo" value={g.type} onChange={(e) => set('type', e.target.value as Grid['type'])}>
          <option value="square">Quadrada</option>
          <option value="none">Sem grade</option>
        </select>
      </div>
      <div className="campo">
        <label htmlFor="g-tam">Tamanho da célula (px do mapa)</label>
        <div className="linha">
          <input id="g-tam" type="range" min={8} max={400} step={1} value={g.size} onChange={(e) => set('size', Number(e.target.value))} />
          <Num value={g.size} min={8} max={400} step={0.5} label="Tamanho da célula em px" onValue={(v) => set('size', v)} />
        </div>
      </div>
      <div className="linha">
        <div className="campo">
          <label htmlFor="g-ox">Deslocamento X</label>
          <Num id="g-ox" value={g.offsetX} min={-400} max={400} step={0.5} onValue={(v) => set('offsetX', v)} />
        </div>
        <div className="campo">
          <label htmlFor="g-oy">Deslocamento Y</label>
          <Num id="g-oy" value={g.offsetY} min={-400} max={400} step={0.5} onValue={(v) => set('offsetY', v)} />
        </div>
      </div>
      <div className="linha">
        <div className="campo">
          <label htmlFor="g-cor">Cor</label>
          <input id="g-cor" type="color" value={g.color} onChange={(e) => set('color', e.target.value)} />
        </div>
        <div className="campo">
          <label htmlFor="g-op">Opacidade</label>
          <input id="g-op" type="range" min={0.05} max={1} step={0.05} value={g.opacity} onChange={(e) => set('opacity', Number(e.target.value))} />
        </div>
      </div>
      <div className="linha">
        <div className="campo">
          <label htmlFor="g-cel">Cada célula vale</label>
          <Num id="g-cel" value={g.cell} min={0.1} max={1000} step={0.1} onValue={(v) => set('cell', v)} />
        </div>
        <div className="campo">
          <label htmlFor="g-un">Unidade</label>
          <input id="g-un" type="text" maxLength={8} value={g.unit} onChange={(e) => set('unit', e.target.value)} />
        </div>
      </div>
    </fieldset>
  );
}

/** Escuridão do mapa: com ela ligada, cada jogador só vê o que os tokens dele enxergam (calculado no servidor). */
function Escuridao({ map }: { map: MapRow }) {
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  async function ligar(on: boolean) {
    setErro(''); setOk('');
    const { error } = await supabase.from('maps').update({ darkness: on }).eq('id', map.id);
    if (error) setErro(errorText(error));
  }
  async function esquecer() {
    setErro(''); setOk('');
    const { error } = await supabase.rpc('forget_exploration', { m: map.id });
    if (error) setErro(errorText(error)); else setOk('Exploração apagada: os jogadores ficam só com o que veem agora.');
  }
  return (
    <fieldset className="grade-campos">
      <legend>Escuridão de “{map.name}”</legend>
      <p className="dica">Ligada, cada jogador vê só o que os tokens dele enxergam: a visão no escuro de cada token e as áreas iluminadas em linha de visão. Paredes e portas fechadas bloqueiam. O que já foi visto continua no mapa, escurecido.</p>
      <label className="check"><input type="checkbox" checked={map.darkness} onChange={(e) => ligar(e.target.checked)} /> Escuridão ligada</label>
      {map.darkness && <button type="button" className="btn btn-mini" onClick={esquecer}>Esquecer o que foi explorado</button>}
      {erro && <p className="erro" role="alert">{erro}</p>}
      {ok && <p className="dica" role="status">{ok}</p>}
    </fieldset>
  );
}

/** Campo numérico que aceita a digitação livre e só aplica valores dentro do intervalo. */
function Num({ id, value, min, max, step, label, onValue }: {
  id?: string; value: number; min: number; max: number; step: number; label?: string; onValue: (v: number) => void;
}) {
  const [txt, setTxt] = useState(String(value));
  const focado = useRef(false);
  useEffect(() => { if (!focado.current) setTxt(String(value)); }, [value]);
  return (
    <input id={id} type="number" min={min} max={max} step={step} value={txt} aria-label={label}
      onFocus={() => { focado.current = true; }}
      onBlur={() => { focado.current = false; setTxt(String(value)); }}
      onChange={(e) => {
        setTxt(e.target.value);
        const n = e.target.valueAsNumber;
        if (Number.isFinite(n) && n >= min && n <= max) onValue(n);
      }} />
  );
}
