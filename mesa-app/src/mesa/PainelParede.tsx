import type { Door, Wall } from './geo';

interface Props {
  wall: Wall | null;
  door: Door | null;
  onWall: (id: string, patch: Partial<Pick<Wall, 'blocks_move' | 'blocks_light' | 'filled' | 'visible'>>) => void;
  onDoor: (d: Door, open: boolean) => void;
  onDelete: () => void;
  onClose: () => void;
}

const NOMES: Record<Wall['kind'], string> = { segmento: 'Parede', retangulo: 'Bloco', livre: 'Parede livre' };

/** Propriedades da parede ou porta selecionada (só o mestre vê). */
export function PainelParede({ wall, door, onWall, onDoor, onDelete, onClose }: Props) {
  return (
    <div className="painel-lateral">
      {wall && (
        <>
          <h2>{NOMES[wall.kind]}</h2>
          <p className="dica">{wall.points.length} pontos{wall.closed ? ', contorno fechado' : ''}.</p>
          <label className="check">
            <input type="checkbox" checked={wall.blocks_move} onChange={(e) => onWall(wall.id, { blocks_move: e.target.checked })} /> Bloqueia movimento
          </label>
          <label className="check">
            <input type="checkbox" checked={wall.blocks_light} onChange={(e) => onWall(wall.id, { blocks_light: e.target.checked })} /> Bloqueia luz e visão
          </label>
          <label className="check">
            <input type="checkbox" checked={wall.visible} onChange={(e) => onWall(wall.id, { visible: e.target.checked })} /> Visível para os jogadores
          </label>
          {wall.closed && (
            <label className="check">
              <input type="checkbox" checked={wall.filled} onChange={(e) => onWall(wall.id, { filled: e.target.checked })} /> Preenchida (não se pode entrar)
            </label>
          )}
        </>
      )}
      {door && (
        <>
          <h2>Porta</h2>
          <p className="dica">{door.open ? 'Aberta: deixa passar.' : 'Fechada: bloqueia movimento e luz.'}</p>
          <button type="button" className="btn" onClick={() => onDoor(door, !door.open)}>{door.open ? 'Fechar porta' : 'Abrir porta'}</button>
        </>
      )}
      <div className="acoes">
        <button type="button" className="btn btn-perigo" onClick={onDelete}>Excluir</button>
        <button type="button" className="btn" onClick={onClose}>Fechar</button>
      </div>
      <p className="dica">Atalhos: Delete exclui a seleção; Ctrl+Z desfaz, Ctrl+Y refaz.</p>
    </div>
  );
}
