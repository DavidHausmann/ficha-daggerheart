import { useEffect, useState } from 'react';
import type { Light } from './tipos';

export type LuzPatch = Partial<Pick<Light, 'radius' | 'angle' | 'direction' | 'color' | 'enabled'>>;

interface Props {
  light: Light;
  darkness: boolean;
  onChange: (id: string, patch: LuzPatch) => void;
  onDelete: () => void;
  onClose: () => void;
}

/** Propriedades da luz selecionada (só o mestre vê luzes). */
export function PainelLuz({ light, darkness, onChange, onDelete, onClose }: Props) {
  const focal = light.angle < 360;
  // números editados localmente e gravados ao sair do campo (evita uma gravação por tecla)
  const [raio, setRaio] = useState(String(light.radius));
  const [ang, setAng] = useState(String(focal ? light.angle : 90));
  const [dir, setDir] = useState(String(light.direction));
  useEffect(() => { setRaio(String(light.radius)); setDir(String(light.direction)); if (light.angle < 360) setAng(String(light.angle)); },
    [light.radius, light.angle, light.direction]);

  const num = (v: string, min: number, max: number) => {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : null;
  };
  function gravar(campo: 'radius' | 'angle' | 'direction', v: string, min: number, max: number) {
    const n = num(v, min, max);
    if (n === null || n === light[campo]) return;
    onChange(light.id, { [campo]: n });
  }

  return (
    <div className="painel-lateral">
      <h2>Luz</h2>
      {!darkness && <p className="dica">A escuridão deste mapa está desligada: a luz só passa a valer quando ela for ligada no painel Mapas.</p>}
      <label className="check">
        <input type="checkbox" checked={light.enabled} onChange={(e) => onChange(light.id, { enabled: e.target.checked })} /> Acesa
      </label>
      <fieldset className="segmentado">
        <legend>Tipo</legend>
        <label><input type="radio" name="luz-tipo" checked={!focal} onChange={() => onChange(light.id, { angle: 360 })} /> Radial</label>
        <label><input type="radio" name="luz-tipo" checked={focal} onChange={() => onChange(light.id, { angle: num(ang, 1, 359) ?? 90 })} /> Focal</label>
      </fieldset>
      <div className="campo">
        <label htmlFor="luz-raio">Alcance (células)</label>
        <input id="luz-raio" type="number" inputMode="decimal" min={0.5} max={100} step={0.5} value={raio}
          onChange={(e) => setRaio(e.target.value)} onBlur={() => gravar('radius', raio, 0.5, 100)}
          onKeyDown={(e) => { if (e.key === 'Enter') gravar('radius', raio, 0.5, 100); }} />
      </div>
      {focal && (
        <>
          <div className="campo">
            <label htmlFor="luz-ang">Abertura (graus)</label>
            <input id="luz-ang" type="number" inputMode="numeric" min={1} max={359} value={ang}
              onChange={(e) => setAng(e.target.value)} onBlur={() => gravar('angle', ang, 1, 359)}
              onKeyDown={(e) => { if (e.key === 'Enter') gravar('angle', ang, 1, 359); }} />
          </div>
          <div className="campo">
            <label htmlFor="luz-dir">Direção (graus; 0 = direita, 90 = baixo)</label>
            <input id="luz-dir" type="number" inputMode="numeric" min={-360} max={360} value={dir}
              onChange={(e) => setDir(e.target.value)} onBlur={() => gravar('direction', dir, -360, 360)}
              onKeyDown={(e) => { if (e.key === 'Enter') gravar('direction', dir, -360, 360); }} />
          </div>
        </>
      )}
      <div className="campo">
        <label htmlFor="luz-cor">Cor do ícone</label>
        <input id="luz-cor" type="color" value={light.color} onChange={(e) => onChange(light.id, { color: e.target.value })} />
      </div>
      <div className="acoes">
        <button type="button" className="btn btn-perigo" onClick={onDelete}>Excluir</button>
        <button type="button" className="btn" onClick={onClose}>Fechar</button>
      </div>
      <p className="dica">Arraste o ícone no mapa para mover. Delete exclui.</p>
    </div>
  );
}
