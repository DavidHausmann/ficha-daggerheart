export interface Grid {
  type: 'square' | 'none';
  size: number;      // px do mapa por célula
  offsetX: number;
  offsetY: number;
  color: string;
  opacity: number;
  unit: string;
  cell: number;      // distância por célula (ex.: 1,5 m)
}

export interface MapRow {
  id: string;
  room_id: string;
  name: string;
  width: number;
  height: number;
  tile_size: number;
  levels: number;
  grid: Grid;
  ready: boolean;
  darkness: boolean;
  created_at: string;
  /** de quais mapas da biblioteca a cena foi montada (na escala da cena); null = mapa enviado direto */
  composicao?: ParteCena[] | null;
}

/** Um mapa da biblioteca posto numa cena montada: posição e tamanho em px da cena. */
export interface ParteCena { item: string; x: number; y: number; w: number; h: number }

/** personagem (padrão), prop (objeto do cenário, pode ser fixado) ou montaria */
export type TipoToken = 'personagem' | 'prop' | 'montaria';
/** equipamento anexado ao token (ícone pequeno) */
export interface Anexo { nome: string; img?: string }

export interface Token {
  id: string;
  room_id: string;
  map_id: string;
  name: string;
  x: number;
  y: number;
  size: number;
  color: string;
  image_path: string | null;
  controlled_by: string | null;
  hidden: boolean;
  /** visão no escuro e luz própria, em células */
  vision: number;
  light: number;
  light_angle: number;
  light_dir: number;
  /** personagem vinculado (HUD); só o mestre liga */
  room_character_id: string | null;
  /** entrega C: tipo, fixado (o servidor recusa mover), montaria de quem está montado, rotação da arte (graus), anexos */
  kind: TipoToken;
  pinned: boolean;
  mount_id: string | null;
  rotation: number;
  anexos: Anexo[];
}

export const GRID_PADRAO: Grid = { type: 'square', size: 70, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.35, unit: 'm', cell: 1.5 };

export function gridOf(map: MapRow): Grid {
  return { ...GRID_PADRAO, ...(map.grid ?? {}) };
}

/** Diâmetro do token em px do mapa (a célula vale mesmo sem grade visível). */
export function tokenDiameter(map: MapRow, token: Pick<Token, 'size'>): number {
  return gridOf(map).size * token.size;
}

/**
 * Encaixe na grade: tokens de tamanho ímpar (ou menores que 1) ficam no centro da célula;
 * de tamanho par, no vértice. Sem grade, não encaixa. O resultado fica dentro do mapa.
 */
export function snap(map: MapRow, size: number, x: number, y: number, free = false): { x: number; y: number } {
  const g = gridOf(map);
  let px = x, py = y;
  if (g.type === 'square' && !free && g.size > 0) {
    const off = size < 1 || Math.round(size) % 2 === 1 ? g.size / 2 : 0;
    px = Math.round((x - g.offsetX - off) / g.size) * g.size + g.offsetX + off;
    py = Math.round((y - g.offsetY - off) / g.size) * g.size + g.offsetY + off;
  }
  return { x: Math.min(Math.max(px, 0), map.width), y: Math.min(Math.max(py, 0), map.height) };
}

export const CORES_TOKEN = ['#d9b45a', '#c0504d', '#4f81bd', '#9bbb59', '#8064a2', '#4bacc6', '#f79646', '#ece8f4', '#3b3b3b'];

export function iniciais(nome: string): string {
  const p = nome.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : (p[0]?.[1] ?? ''))).toUpperCase();
}

/** Luz posta pelo mestre (raio em células; ângulo 360 = radial, menor = foco na direção dada, em graus). */
export interface Light {
  id: string;
  room_id: string;
  map_id: string;
  x: number;
  y: number;
  radius: number;
  angle: number;
  direction: number;
  color: string;
  enabled: boolean;
}

/** Contorno de um cone de luz/visão (setor), em px do mapa; ângulo 360 vira círculo. */
export function setorSvg(x: number, y: number, r: number, angle: number, dir: number): string {
  if (angle >= 360) return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
  const a0 = ((dir - angle / 2) * Math.PI) / 180, a1 = ((dir + angle / 2) * Math.PI) / 180;
  const p0 = [x + r * Math.cos(a0), y + r * Math.sin(a0)], p1 = [x + r * Math.cos(a1), y + r * Math.sin(a1)];
  return `M${x} ${y}L${p0[0]} ${p0[1]}A${r} ${r} 0 ${angle > 180 ? 1 : 0} 1 ${p1[0]} ${p1[1]}Z`;
}

/** Anotação de desenho livre (não bloqueia nada). Pontos em px do mapa; espessura em px do mapa. */
export interface Drawing {
  id: string;
  room_id: string;
  map_id: string;
  author: string;
  points: [number, number][];
  color: string;
  width: number;
  /** false = só o mestre vê */
  publico: boolean;
}

export type TipoModelo = 'esfera' | 'cone' | 'linha' | 'quadrado';

/** Modelo de área: origem em px do mapa, tamanho em células, direção em graus (cone e linha). */
export interface Template {
  id: string;
  room_id: string;
  map_id: string;
  author: string;
  kind: TipoModelo;
  x: number;
  y: number;
  size: number;
  direction: number;
  color: string;
  publico: boolean;
}

/** Distância em px do mapa → texto na unidade da grade (ex.: "4,5 m"). */
export function textoDistancia(px: number, g: Pick<Grid, 'size' | 'cell' | 'unit'>): string {
  const v = (px / (g.size || 1)) * (g.cell || 1);
  return `${(Math.round(v * 10) / 10).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} ${g.unit}`;
}

/** Cor estável por participante (régua, cursor e ping de outras pessoas). */
export function corDe(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 75% 62%)`;
}
