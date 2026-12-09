import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorText, supabase, type Member, type Role } from './supabase';
import { go, href, inviteLink } from './router';
import { useAgrupado } from './sala/agrupar';
import { COMO_PEDIR_CONVITE } from './Lobby';
import { ConfirmDialog } from './ConfirmDialog';
import { useCanal, type Conn } from './sala/canal';
import { useChat } from './sala/useChat';
import { PainelChat } from './sala/PainelChat';
import { useFichas } from './sala/useFichas';
import { HudFichas, PainelFichas } from './sala/Hud';
import type { Snapshot } from './conector/regras';
import { useDados3D } from './dados/useDados3D';
import { Mesa, type Sel } from './mesa/Mesa';
import { PainelParede } from './mesa/PainelParede';
import { useNevoa } from './mesa/useNevoa';
import { useVisao } from './mesa/useVisao';
import { PainelLuz, type LuzPatch } from './mesa/PainelLuz';
import type { Door, P, Wall } from './mesa/geo';
import type { NovaParede } from './mesa/desenho';
import { PainelMapas } from './mesa/PainelMapas';
import { PainelToken } from './mesa/PainelToken';
import type { Drawing, Grid, Light, MapRow, Template, Token } from './mesa/tipos';
import { apagarArquivosDoMapa } from './mesa/tiles';
import type { NovoDesenho } from './mesa/anotacoes';
import type { NovoModelo } from './mesa/modelos';
import { useHistorico, type Acao } from './mesa/useHistorico';

interface Room { id: string; name: string; owner: string; created_at: string; active_map: string | null }
type Painel = 'sala' | 'mapas' | 'token' | 'parede' | 'luz' | 'chat' | 'fichas' | null;
type Pending =
  | { kind: 'remover'; member: Member }
  | { kind: 'sair' }
  | { kind: 'excluir' }
  | { kind: 'novo-convite' }
  | null;

const ROOM_COLS = 'id, name, owner, created_at, active_map';
const MAP_COLS = 'id, room_id, name, width, height, tile_size, levels, grid, ready, darkness, created_at';
const TOKEN_COLS = 'id, room_id, map_id, name, x, y, size, color, image_path, controlled_by, hidden, vision, light, light_angle, light_dir, room_character_id';
const DOOR_COLS = 'id, room_id, map_id, points, open';
const LIGHT_COLS = 'id, room_id, map_id, x, y, radius, angle, direction, color, enabled';
const DRAWING_COLS = 'id, room_id, map_id, author, points, color, width, publico';
const TEMPLATE_COLS = 'id, room_id, map_id, author, kind, x, y, size, direction, color, publico';
type ModeloPatch = Partial<Pick<Template, 'x' | 'y' | 'size' | 'direction' | 'color' | 'publico'>>;
type ParedePatch = Partial<Pick<Wall, 'blocks_move' | 'blocks_light' | 'filled' | 'visible'>>;
const CONN_TXT: Record<Conn, string> = { conectando: 'Conectando…', conectado: 'Conectado', reconectando: 'Reconectando…', desconectado: 'Desconectado' };

function upsert<T extends { id: string }>(list: T[], row: T): T[] {
  const i = list.findIndex((x) => x.id === row.id);
  if (i < 0) return [...list, row];
  const n = list.slice();
  n[i] = row;
  return n;
}

export function Sala({ roomId, userId }: { roomId: string; userId: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [maps, setMaps] = useState<MapRow[]>([]);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [previewMap, setPreviewMap] = useState<string | null>(null);
  const [walls, setWalls] = useState<Wall[]>([]);
  const [doors, setDoors] = useState<Door[]>([]);
  const [lights, setLights] = useState<Light[]>([]);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [sel, setSel] = useState<Sel>(null);
  const [novoToken, setNovoToken] = useState(false);
  const [painel, setPainel] = useState<Painel>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [missing, setMissing] = useState(false);
  const centerRef = useRef({ x: 0, y: 0 });

  const me = members.find((m) => m.user_id === userId);
  const isGm = me?.role === 'gm';
  const viewMapId = isGm
    ? (previewMap && maps.some((m) => m.id === previewMap) ? previewMap : room?.active_map ?? maps[0]?.id ?? null)
    : room?.active_map ?? null;
  const viewMap = maps.find((m) => m.id === viewMapId) ?? null;
  const viewMapRef = useRef(viewMapId);
  viewMapRef.current = viewMapId;
  const isGmRef = useRef(isGm);
  isGmRef.current = isGm;
  const nevoa = useNevoa(viewMap, isGm);
  const visao = useVisao(viewMap, isGm);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  // listas atuais para as ações de desfazer (as funções guardadas na pilha podem ser de um render antigo)
  const atual = useRef({ tokens, walls, doors, lights, drawings, templates });
  atual.current = { tokens, walls, doors, lights, drawings, templates };
  const historico = useHistorico(viewMapId, setNotice);
  const registrar = historico.registrar;

  useEffect(() => {
    if (!notice && !error) return;
    const t = setTimeout(() => { setNotice(''); setError(''); }, 7000);
    return () => clearTimeout(t);
  }, [notice, error]);

  // ───────────── carregamento ─────────────
  const loadMembers = useCallback(async () => {
    const { data, error } = await supabase.from('room_members').select('user_id, role, joined_at').eq('room_id', roomId).order('joined_at');
    if (error) { setError(errorText(error)); return; }
    const ids = (data ?? []).map((m) => m.user_id);
    if (!ids.includes(userId)) { setMissing(true); return; }
    const { data: profiles } = await supabase.from('profiles').select('id, display_name').in('id', ids);
    const names = new Map((profiles ?? []).map((p) => [p.id as string, p.display_name as string]));
    setMembers((data ?? []).map((m) => ({ ...m, role: m.role as Role, display_name: names.get(m.user_id) ?? 'Participante' })));
  }, [roomId, userId]);

  const loadRoom = useCallback(async () => {
    const { data, error } = await supabase.from('rooms').select(ROOM_COLS).eq('id', roomId).maybeSingle();
    if (error) { setError(errorText(error)); return; }
    if (!data) { setMissing(true); return; }
    setRoom(data);
  }, [roomId]);

  const loadMaps = useCallback(async () => {
    const { data, error } = await supabase.from('maps').select(MAP_COLS).eq('room_id', roomId).order('created_at');
    if (error) { setError(errorText(error)); return; }
    setMaps(data as MapRow[]);
  }, [roomId]);

  const loadTokens = useCallback(async () => {
    const mapId = viewMapRef.current;
    if (!mapId) { setTokens([]); return; }
    const { data, error } = await supabase.from('tokens').select(TOKEN_COLS).eq('map_id', mapId).order('created_at');
    if (error) { setError(errorText(error)); return; }
    if (viewMapRef.current === mapId) setTokens(data as Token[]);
  }, []);

  const loadWalls = useCallback(async () => {
    const mapId = viewMapRef.current;
    if (!mapId) { setWalls([]); setDoors([]); return; }
    // paredes por player_walls(): o mestre recebe todas; o jogador só os trechos da área revelada pela névoa
    const [w, d] = await Promise.all([
      supabase.rpc('player_walls', { m: mapId }),
      supabase.from('doors').select(DOOR_COLS).eq('map_id', mapId).order('created_at'),
    ]);
    if (w.error || d.error) { setError(errorText(w.error ?? d.error)); return; }
    if (viewMapRef.current !== mapId) return;
    setWalls((w.data as Omit<Wall, 'room_id' | 'map_id'>[]).map((x) => ({ ...x, room_id: roomId, map_id: mapId })));
    setDoors(d.data as Door[]);
  }, [roomId]);

  // luzes: só o mestre recebe (RLS); o jogador sente o efeito pela própria visão
  const loadLights = useCallback(async () => {
    const mapId = viewMapRef.current;
    if (!mapId || !isGmRef.current) { setLights([]); return; }
    const { data, error } = await supabase.from('lights').select(LIGHT_COLS).eq('map_id', mapId).order('created_at');
    if (error) { setError(errorText(error)); return; }
    if (viewMapRef.current === mapId) setLights(data as Light[]);
  }, []);

  // anotações e modelos: o mestre vê todos; o jogador, os públicos e os seus (RLS)
  const loadAnotacoes = useCallback(async () => {
    const mapId = viewMapRef.current;
    if (!mapId) { setDrawings([]); setTemplates([]); return; }
    const [d, t] = await Promise.all([
      supabase.from('drawings').select(DRAWING_COLS).eq('map_id', mapId).order('created_at'),
      supabase.from('templates').select(TEMPLATE_COLS).eq('map_id', mapId).order('created_at'),
    ]);
    if (d.error || t.error) { setError(errorText(d.error ?? t.error)); return; }
    if (viewMapRef.current !== mapId) return;
    setDrawings(d.data as Drawing[]);
    setTemplates(t.data as Template[]);
  }, []);

  useEffect(() => { loadRoom(); loadMembers(); loadMaps(); }, [loadRoom, loadMembers, loadMaps]);
  useEffect(() => { setSel(null); loadTokens(); loadWalls(); loadAnotacoes(); }, [viewMapId, loadTokens, loadWalls, loadAnotacoes]);
  useEffect(() => { loadLights(); }, [viewMapId, isGm, loadLights]);

  const canal = useCanal(roomId, userId, () => { loadRoom(); loadMembers(); loadMaps(); loadTokens(); loadWalls(); loadLights(); loadAnotacoes(); nevoa.recarregar(); visao.recarregar(); chat.recarregar(); fichas.recarregar(); });
  const chat = useChat(roomId, userId, canal, painel === 'chat');
  const fichas = useFichas(roomId, canal);
  const dados3d = useDados3D(canal);
  const snaps = useMemo(() => {
    const m = new Map<string, Snapshot>();
    for (const f of fichas.fichas.values()) if (f.snap) m.set(f.id, f.snap);
    return m;
  }, [fichas.fichas]);
  // avisos do banco chegam em rajadas (mestre pintando a névoa, tokens com luz andando): um recarregamento por rajada
  const recarregarNevoa = useAgrupado(nevoa.recarregar);
  const recarregarVisao = useAgrupado(visao.recarregar);
  const tokensDepois = useAgrupado(loadTokens);
  const paredesDepois = useAgrupado(loadWalls);
  const anotacoesDepois = useAgrupado(loadAnotacoes);

  useEffect(() => {
    const offs = [
      canal.on('pg:room_members', () => loadMembers()),
      canal.on('bc:sala-alterada', () => { loadRoom(); loadMaps(); }),
      canal.on('bc:tokens-recarregar', () => tokensDepois()),
      // avisos do banco: a névoa mudou (tiles, tokens, portas e paredes liberados mudam junto) ou uma parede mudou
      canal.on('bc:nevoa-alterada', (p: { map_id?: string }) => {
        if (p.map_id !== viewMapRef.current) return;
        recarregarNevoa();
        if (!isGmRef.current) { tokensDepois(); paredesDepois(); }
      }),
      canal.on('bc:paredes-alteradas', (p: { map_id?: string }) => {
        if (!isGmRef.current && p.map_id === viewMapRef.current) paredesDepois();
      }),
      // o banco recalculou a visão (escuridão, ou luz abrindo a névoa; sem user_id = de todos): tiles, paredes, portas e tokens mudam junto
      canal.on('bc:visao-alterada', (p: { map_id?: string; user_id?: string }) => {
        if (isGmRef.current || p.map_id !== viewMapRef.current) return;
        if (p.user_id && p.user_id !== userIdRef.current) return;
        recarregarVisao(); tokensDepois(); paredesDepois();
      }),
      canal.on('pg:lights', (p) => {
        if (p.eventType === 'DELETE') { setLights((l) => l.filter((x) => x.id !== p.old.id)); return; }
        const row = p.new as Light;
        if (row.map_id === viewMapRef.current) setLights((l) => upsert(l, row));
      }),
      canal.on('pg:maps', (p) => {
        if (p.eventType === 'DELETE') setMaps((l) => l.filter((m) => m.id !== p.old.id));
        else setMaps((l) => upsert(l, p.new as MapRow).sort((a, b) => a.created_at.localeCompare(b.created_at)));
      }),
      canal.on('pg:tokens', (p) => {
        if (p.eventType === 'DELETE') { setTokens((l) => l.filter((t) => t.id !== p.old.id)); return; }
        const row = p.new as Token;
        setTokens((l) => (row.map_id === viewMapRef.current ? upsert(l, row) : l.filter((t) => t.id !== row.id)));
      }),
      canal.on('pg:walls', (p) => {
        if (p.eventType === 'DELETE') { setWalls((l) => l.filter((w) => w.id !== p.old.id)); return; }
        const row = p.new as Wall;
        if (row.map_id === viewMapRef.current) setWalls((l) => upsert(l, row));
      }),
      canal.on('pg:doors', (p) => {
        if (p.eventType === 'DELETE') { setDoors((l) => l.filter((d) => d.id !== p.old.id)); return; }
        const row = p.new as Door;
        if (row.map_id === viewMapRef.current) setDoors((l) => upsert(l, row));
      }),
      canal.on('pg:drawings', (p) => {
        if (p.eventType === 'DELETE') { setDrawings((l) => l.filter((d) => d.id !== p.old.id)); return; }
        const row = p.new as Drawing;
        if (row.map_id === viewMapRef.current) setDrawings((l) => upsert(l, row));
      }),
      canal.on('pg:templates', (p) => {
        if (p.eventType === 'DELETE') { setTemplates((l) => l.filter((t) => t.id !== p.old.id)); return; }
        const row = p.new as Template;
        setTemplates((l) => (row.map_id === viewMapRef.current ? upsert(l, row) : l.filter((t) => t.id !== row.id)));
      }),
      // o mestre ocultou um modelo: o jogador não recebe esse UPDATE (deixou de poder ver a linha), então relê
      canal.on('bc:anotacoes-recarregar', (p: { map_id?: string }) => {
        if (!isGmRef.current && p.map_id === viewMapRef.current) anotacoesDepois();
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [canal, loadMembers, loadRoom, loadMaps, tokensDepois, paredesDepois, anotacoesDepois, recarregarNevoa, recarregarVisao]);

  // ───────────── ações ─────────────
  // Cada ação “crua” (inserir/remover/alterar) só fala com o banco e atualiza a lista na hora (otimista);
  // as ações do usuário chamam as cruas e registram o desfazer. Desfazer/refazer chamam só as cruas.

  // o servidor valida o caminho (paredes e portas) e devolve onde o token parou; `livre` (só o mestre) atravessa paredes
  async function moverToken(id: string, x: number, y: number, livre: boolean) {
    const antes = atual.current.tokens.find((t) => t.id === id);
    setTokens((l) => l.map((t) => (t.id === id ? { ...t, x, y } : t)));
    const { data, error } = await supabase.rpc('move_token', { t: id, tx: x, ty: y, livre });
    if (error) {
      setError(errorText(error));
      if (antes) setTokens((l) => l.map((t) => (t.id === id ? antes : t)));
      return null;
    }
    const r = data as { x: number; y: number; blocked: boolean };
    setTokens((l) => l.map((t) => (t.id === id ? { ...t, x: r.x, y: r.y } : t)));
    if (r.blocked) setNotice('Uma parede ou porta fechada bloqueou o caminho.');
    return { x: r.x, y: r.y };
  }

  async function moveToken(id: string, x: number, y: number, livre = false) {
    const antes = atual.current.tokens.find((t) => t.id === id);
    const r = await moverToken(id, x, y, livre);
    if (r && antes && (antes.x !== r.x || antes.y !== r.y)) {
      const de = { x: antes.x, y: antes.y };
      // desfazer volta pelo mesmo caminho: o mestre sem paredes; o jogador num movimento normal (pode ser barrado)
      registrar({ rotulo: 'mover token', desfazer: () => moverToken(id, de.x, de.y, isGmRef.current), refazer: () => moverToken(id, r.x, r.y, isGmRef.current) });
    }
    return r;
  }

  async function mudarTamanhoToken(id: string, size: number) {
    const antes = atual.current.tokens.find((t) => t.id === id);
    if (!antes || antes.size === size) return;
    const aplicar = async (v: number) => {
      setTokens((l) => l.map((t) => (t.id === id ? { ...t, size: v } : t)));
      const { error } = await supabase.from('tokens').update({ size: v }).eq('id', id);
      if (error) { setError(errorText(error)); loadTokens(); }
    };
    await aplicar(size);
    registrar({ rotulo: 'redimensionar token', desfazer: () => aplicar(antes.size), refazer: () => aplicar(size) });
  }

  // paredes
  async function inserirParede(row: Wall) {
    setWalls((l) => upsert(l, row));
    const { id, room_id, map_id, kind, points, closed, filled, blocks_move, blocks_light, visible } = row;
    const { error } = await supabase.from('walls').insert({ id, room_id, map_id, kind, points, closed, filled, blocks_move, blocks_light, visible });
    if (error) { setError(errorText(error)); setWalls((l) => l.filter((x) => x.id !== row.id)); return false; }
    return true;
  }
  async function removerParede(id: string) {
    setWalls((l) => l.filter((w) => w.id !== id));
    const { error } = await supabase.from('walls').delete().eq('id', id);
    if (error) { setError(errorText(error)); loadWalls(); return false; }
    return true;
  }
  async function alterarParede(id: string, patch: ParedePatch) {
    setWalls((l) => l.map((w) => (w.id === id ? { ...w, ...patch } : w)));
    const { error } = await supabase.from('walls').update(patch).eq('id', id);
    if (error) { setError(errorText(error)); loadWalls(); return false; }
    return true;
  }

  async function createWall(w: NovaParede) {
    if (!viewMap) return;
    const row: Wall = { id: crypto.randomUUID(), room_id: roomId, map_id: viewMap.id, blocks_move: true, blocks_light: true, visible: false, ...w };
    if (await inserirParede(row)) registrar({ rotulo: 'criar parede', desfazer: () => removerParede(row.id), refazer: () => inserirParede(row) });
  }

  async function updateWall(id: string, patch: ParedePatch) {
    const antes = atual.current.walls.find((w) => w.id === id);
    if (!(await alterarParede(id, patch)) || !antes) return;
    const volta = Object.fromEntries(Object.keys(patch).map((k) => [k, antes[k as keyof ParedePatch]])) as ParedePatch;
    registrar({ rotulo: 'visible' in patch ? 'parede visível' : 'editar parede', desfazer: () => alterarParede(id, volta), refazer: () => alterarParede(id, patch) });
  }

  // portas
  async function inserirPorta(row: Door) {
    setDoors((l) => upsert(l, row));
    const { id, room_id, map_id, points, open } = row;
    const { error } = await supabase.from('doors').insert({ id, room_id, map_id, points, open });
    if (error) { setError(errorText(error)); setDoors((l) => l.filter((x) => x.id !== row.id)); return false; }
    return true;
  }
  async function removerPorta(id: string) {
    setDoors((l) => l.filter((d) => d.id !== id));
    const { error } = await supabase.from('doors').delete().eq('id', id);
    if (error) { setError(errorText(error)); loadWalls(); return false; }
    return true;
  }

  async function createDoor(points: [P, P]) {
    if (!viewMap) return;
    const row: Door = { id: crypto.randomUUID(), room_id: roomId, map_id: viewMap.id, points, open: false };
    if (await inserirPorta(row)) registrar({ rotulo: 'criar porta', desfazer: () => removerPorta(row.id), refazer: () => inserirPorta(row) });
  }

  async function setDoorOpen(d: Door, open: boolean) {
    setDoors((l) => l.map((x) => (x.id === d.id ? { ...x, open } : x)));
    const { error } = await supabase.from('doors').update({ open }).eq('id', d.id);
    if (error) { setError(errorText(error)); loadWalls(); }
  }

  // luzes
  async function inserirLuz(row: Light) {
    setLights((l) => upsert(l, row));
    const { error } = await supabase.from('lights').insert(row);
    if (error) { setError(errorText(error)); setLights((l) => l.filter((x) => x.id !== row.id)); return false; }
    return true;
  }
  async function removerLuz(id: string) {
    setLights((l) => l.filter((x) => x.id !== id));
    const { error } = await supabase.from('lights').delete().eq('id', id);
    if (error) { setError(errorText(error)); loadLights(); return false; }
    return true;
  }

  async function createLight(x: number, y: number) {
    if (!viewMap) return;
    const id = crypto.randomUUID();
    const row: Light = { id, room_id: roomId, map_id: viewMap.id, x, y, radius: 4, angle: 360, direction: 0, color: '#ffd27a', enabled: true };
    setSel({ kind: 'light', id });
    setPainel('luz');
    if (await inserirLuz(row)) {
      // desfazer/refazer usa a luz como estiver na hora (o painel pode ter mudado raio e cor)
      let ultima = row;
      registrar({
        rotulo: 'criar luz',
        desfazer: () => { ultima = atual.current.lights.find((l) => l.id === id) ?? ultima; return removerLuz(id); },
        refazer: () => inserirLuz(ultima),
      });
    }
  }

  async function updateLight(id: string, patch: LuzPatch & { x?: number; y?: number }) {
    setLights((l) => l.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const { error } = await supabase.from('lights').update(patch).eq('id', id);
    if (error) { setError(errorText(error)); loadLights(); return false; }
    return true;
  }

  async function moveLight(id: string, x: number, y: number) {
    const antes = atual.current.lights.find((l) => l.id === id);
    if (!(await updateLight(id, { x, y })) || !antes) return;
    registrar({ rotulo: 'mover luz', desfazer: () => updateLight(id, { x: antes.x, y: antes.y }), refazer: () => updateLight(id, { x, y }) });
  }

  // desenhos
  async function inserirDesenhos(rows: Drawing[]) {
    if (!rows.length) return true;
    setDrawings((l) => rows.reduce(upsert, l));
    const { error } = await supabase.from('drawings').insert(rows.map(({ id, room_id, map_id, points, color, width, publico }) => ({ id, room_id, map_id, points, color, width, publico })));
    if (error) { setError(errorText(error)); const ids = new Set(rows.map((r) => r.id)); setDrawings((l) => l.filter((x) => !ids.has(x.id))); return false; }
    return true;
  }
  async function removerDesenhos(ids: string[]) {
    if (!ids.length) return true;
    const set = new Set(ids);
    setDrawings((l) => l.filter((d) => !set.has(d.id)));
    const { error } = await supabase.from('drawings').delete().in('id', ids);
    if (error) { setError(errorText(error)); loadAnotacoes(); return false; }
    return true;
  }

  async function createDrawing(d: NovoDesenho) {
    if (!viewMap) return;
    const row: Drawing = { id: crypto.randomUUID(), room_id: roomId, map_id: viewMap.id, author: userId, ...d };
    if (await inserirDesenhos([row])) registrar({ rotulo: 'criar desenho', desfazer: () => removerDesenhos([row.id]), refazer: () => inserirDesenhos([row]) });
  }

  /** jogador: apaga os próprios traços; mestre: todos os traços deste mapa */
  async function apagarDesenhos() {
    const alvo = atual.current.drawings.filter((d) => isGm || d.author === userId);
    if (!alvo.length) return;
    const ids = alvo.map((d) => d.id);
    if (sel?.kind === 'drawing' && ids.includes(sel.id)) setSel(null);
    if (await removerDesenhos(ids)) {
      setNotice(`${ids.length} desenho${ids.length > 1 ? 's apagados' : ' apagado'} (Ctrl+Z desfaz).`);
      // ao refazer pelo desfazer, traços de outras pessoas voltam com o mestre como autor
      registrar({ rotulo: 'apagar desenhos', desfazer: () => inserirDesenhos(alvo), refazer: () => removerDesenhos(ids) });
    }
  }

  // modelos de área
  async function inserirModelo(row: Template) {
    setTemplates((l) => upsert(l, row));
    const { id, room_id, map_id, kind, x, y, size, direction, color, publico } = row;
    const { error } = await supabase.from('templates').insert({ id, room_id, map_id, kind, x, y, size, direction, color, publico });
    if (error) { setError(errorText(error)); setTemplates((l) => l.filter((t) => t.id !== row.id)); return false; }
    return true;
  }
  async function removerModelo(id: string) {
    setTemplates((l) => l.filter((t) => t.id !== id));
    const { error } = await supabase.from('templates').delete().eq('id', id);
    if (error) { setError(errorText(error)); loadAnotacoes(); return false; }
    return true;
  }
  async function alterarModelo(id: string, patch: ModeloPatch) {
    setTemplates((l) => l.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    const { error } = await supabase.from('templates').update(patch).eq('id', id);
    if (error) { setError(errorText(error)); loadAnotacoes(); return false; }
    // ocultar: avisa os jogadores para relerem (eles não recebem o UPDATE de uma linha que deixaram de ver)
    if (patch.publico === false && viewMap) canal.send('anotacoes-recarregar', { map_id: viewMap.id });
    return true;
  }

  async function createTemplate(m: NovoModelo) {
    if (!viewMap) return;
    const row: Template = { id: crypto.randomUUID(), room_id: roomId, map_id: viewMap.id, author: userId, publico: true, ...m };
    if (await inserirModelo(row)) registrar({ rotulo: 'criar modelo', desfazer: () => removerModelo(row.id), refazer: () => inserirModelo(row) });
  }

  async function updateTemplate(id: string, patch: ModeloPatch, rotulo: string) {
    const antes = atual.current.templates.find((t) => t.id === id);
    if (!(await alterarModelo(id, patch)) || !antes) return;
    const volta = Object.fromEntries(Object.keys(patch).map((k) => [k, antes[k as keyof ModeloPatch]])) as ModeloPatch;
    registrar({ rotulo, desfazer: () => alterarModelo(id, volta), refazer: () => alterarModelo(id, patch) });
  }

  async function deleteSel() {
    if (!sel) return;
    const id = sel.id;
    const a = atual.current;
    let acao: Acao | null = null;
    if (sel.kind === 'light') {
      const row = a.lights.find((x) => x.id === id);
      setPainel(null);
      if (row) acao = { rotulo: 'apagar luz', desfazer: () => inserirLuz(row), refazer: () => removerLuz(id) };
    } else if (sel.kind === 'wall') {
      const row = a.walls.find((x) => x.id === id);
      if (row) acao = { rotulo: 'apagar parede', desfazer: () => inserirParede(row), refazer: () => removerParede(id) };
    } else if (sel.kind === 'door') {
      const row = a.doors.find((x) => x.id === id);
      if (row) acao = { rotulo: 'apagar porta', desfazer: () => inserirPorta(row), refazer: () => removerPorta(id) };
    } else if (sel.kind === 'drawing') {
      const row = a.drawings.find((x) => x.id === id);
      if (row) acao = { rotulo: 'apagar desenho', desfazer: () => inserirDesenhos([row]), refazer: () => removerDesenhos([id]) };
    } else if (sel.kind === 'template') {
      const row = a.templates.find((x) => x.id === id);
      if (row) acao = { rotulo: 'apagar modelo', desfazer: () => inserirModelo(row), refazer: () => removerModelo(id) };
    }
    if (!acao) return;
    setSel(null);
    const ok = await acao.refazer();
    if (ok) registrar(acao);
  }

  async function setActive(mapId: string | null) {
    const { data, error } = await supabase.from('rooms').update({ active_map: mapId }).eq('id', roomId).select(ROOM_COLS).single();
    if (error) { setError(errorText(error)); return; }
    setRoom(data);
    canal.send('sala-alterada', {});
    if (mapId) setNotice('Os jogadores agora veem este mapa.');
  }

  async function setGrid(mapId: string, grid: Grid) {
    setMaps((l) => l.map((m) => (m.id === mapId ? { ...m, grid } : m)));
    const { error } = await supabase.from('maps').update({ grid }).eq('id', mapId);
    if (error) setError(errorText(error));
  }

  if (missing) {
    return (
      <main className="pagina">
        <p className="erro" role="alert">Esta sala não existe ou você ainda não participa dela.</p>
        <p className="dica">O endereço da sala só abre para quem já entrou nela. {COMO_PEDIR_CONVITE} Depois, abra o link ou cole-o em “Entrar com convite”.</p>
        <a className="btn" href="#/">Ir para as salas</a>
      </main>
    );
  }
  if (!room) return <main className="pagina"><p className="dica">Carregando sala…</p></main>;

  const selected = sel?.kind === 'token' ? tokens.find((t) => t.id === sel.id) ?? null : null;
  const selWall = sel?.kind === 'wall' ? walls.find((w) => w.id === sel.id) ?? null : null;
  const selDoor = sel?.kind === 'door' ? doors.find((d) => d.id === sel.id) ?? null : null;
  const selLight = sel?.kind === 'light' ? lights.find((l) => l.id === sel.id) ?? null : null;
  const toggle = (p: Painel) => setPainel((cur) => (cur === p ? null : p));
  const tokenPainel = painel === 'token' && isGm && viewMap && (novoToken || selected);
  // HUD → mapa: clicar no personagem seleciona o token ligado a ele (se estiver visível neste mapa)
  function escolherPersonagem(rcId: string) {
    const t = tokens.find((x) => x.room_character_id === rcId);
    if (t) { setSel({ kind: 'token', id: t.id }); setNovoToken(false); }
    else setNotice(isGm ? 'Nenhum token deste mapa está ligado a este personagem (Editar token → Personagem).' : 'O token deste personagem não está visível agora.');
  }

  return (
    <div className="sala">
      <header className="sala-topo">
        <a href={href({ name: 'lobby' })} className="btn btn-mini">← Salas</a>
        <h1 className="sala-nome">{room.name}</h1>
        <span className={`conexao conexao-${canal.conn}`} role="status" aria-live="polite">{CONN_TXT[canal.conn]}</span>
        {viewMap && isGm && viewMap.id !== room.active_map && <span className="selo">Prévia (jogadores não veem)</span>}
        <div className="ferramentas" role="toolbar" aria-label="Painéis">
          {isGm && viewMap?.ready && (
            <button type="button" className="btn btn-mini" onClick={() => { setNovoToken(true); setSel(null); setPainel('token'); }}>+ Token</button>
          )}
          {isGm && selected && (
            <button type="button" className="btn btn-mini" aria-pressed={painel === 'token' && !novoToken}
              onClick={() => { setNovoToken(false); setPainel(painel === 'token' && !novoToken ? null : 'token'); }}>Editar token</button>
          )}
          {isGm && <button type="button" className="btn btn-mini" aria-pressed={painel === 'mapas'} onClick={() => toggle('mapas')}>Mapas</button>}
          <button type="button" className="btn btn-mini" aria-pressed={painel === 'fichas'} onClick={() => toggle('fichas')}>Personagens</button>
          <button type="button" className="btn btn-mini" aria-pressed={painel === 'chat'} onClick={() => toggle('chat')}>
            Chat{chat.naoLidas > 0 && <span className="contador" aria-label={`${chat.naoLidas} não lidas`}>{chat.naoLidas > 99 ? '99+' : chat.naoLidas}</span>}
          </button>
          <button type="button" className="btn btn-mini" aria-pressed={painel === 'sala'} onClick={() => toggle('sala')}
            aria-label={`Sala: ${canal.online.size} de ${members.length} online`}>Sala ({canal.online.size}/{members.length})</button>
        </div>
      </header>

      <div className="avisos" aria-live="polite">
        {error && <p className="erro" role="alert">{error}</p>}
        {notice && <p className="aviso-info" role="status">{notice}</p>}
      </div>

      <div className="sala-corpo">
        <div className="sala-mesa">
        {viewMap?.ready ? (
          <Mesa key={viewMap.id} map={viewMap} tokens={tokens} walls={walls} doors={doors} lights={lights} visao={visao} userId={userId} isGm={isGm} sel={sel}
            onSelect={(s) => {
              setSel(s);
              if (s) setNovoToken(false);
              if (s && (s.kind === 'wall' || s.kind === 'door') && isGm) setPainel('parede');
              else if (s?.kind === 'light' && isGm) setPainel('luz');
              else if (painel === 'parede' || painel === 'luz') setPainel(null);
            }}
            onMove={moveToken} onWall={createWall} onDoor={createDoor} onToggleDoor={(d) => setDoorOpen(d, !d.open)}
            onDeleteSel={deleteSel} onLight={createLight} onMoveLight={moveLight} canal={canal} nevoa={nevoa} centerRef={centerRef} snaps={snaps}
            drawings={drawings} templates={templates} meuNome={me?.display_name ?? 'Participante'}
            onResizeToken={mudarTamanhoToken} onDrawing={createDrawing} onApagarDesenhos={apagarDesenhos}
            onTemplate={createTemplate} onUpdateTemplate={updateTemplate} />
        ) : (
          <div className="mesa-vazia">
            {isGm
              ? <><p>Nenhum mapa pronto para mostrar.</p><button type="button" className="btn btn-primario" onClick={() => setPainel('mapas')}>Enviar um mapa</button></>
              : <p>O mestre ainda não mostrou um mapa.</p>}
          </div>
        )}
          {dados3d.ligado && <div ref={dados3d.host} className="dados-palco" />}
        </div>

        <HudFichas fichas={fichas} members={members} userId={userId} abertas={canal.fichas}
          destaque={selected?.room_character_id ?? null} onEscolher={escolherPersonagem} />

        {painel && (
          <aside className="sala-lateral" aria-label="Painel lateral">
            {painel === 'fichas' && <PainelFichas fichas={fichas} members={members} userId={userId} isGm={isGm} abertas={canal.fichas} />}
            {painel === 'chat' && <PainelChat chat={chat} members={members} userId={userId} isGm={isGm} online={canal.online} dados3d={dados3d.ligado} onDados3d={dados3d.alternar} />}
            {painel === 'sala' && <PainelSala room={room} members={members} online={canal.online} userId={userId} isGm={isGm} onMembers={loadMembers}
              onRenamed={(r) => { setRoom((cur) => (cur ? { ...cur, name: r } : cur)); canal.send('sala-alterada', {}); }}
              onError={setError} onNotice={setNotice} />}
            {painel === 'mapas' && isGm && <PainelMapas roomId={roomId} maps={maps} activeId={room.active_map} viewId={viewMapId}
              onView={setPreviewMap} onActivate={setActive} onGrid={setGrid} />}
            {tokenPainel && <PainelToken key={novoToken ? 'novo' : selected?.id} roomId={roomId} map={viewMap} token={novoToken ? null : selected}
              members={members} fichas={[...fichas.fichas.values()]} center={() => centerRef.current}
              onDone={(id) => { setNovoToken(false); setSel(id ? { kind: 'token', id } : null); setPainel(null); }}
              onHiddenChanged={() => canal.send('tokens-recarregar', {})} />}
            {painel === 'token' && !tokenPainel && <p className="dica painel-lateral">Selecione um token no mapa.</p>}
            {painel === 'parede' && isGm && (selWall || selDoor) && (
              <PainelParede wall={selWall} door={selDoor} onWall={updateWall} onDoor={setDoorOpen} onDelete={deleteSel}
                onClose={() => { setSel(null); setPainel(null); }} />
            )}
            {painel === 'luz' && isGm && selLight && viewMap && (
              <PainelLuz key={selLight.id} light={selLight} darkness={viewMap.darkness} onChange={updateLight} onDelete={deleteSel}
                onClose={() => { setSel(null); setPainel(null); }} />
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

// ───────────── painel “Sala”: participantes, convite, opções ─────────────
function PainelSala({ room, members, online, userId, isGm, onMembers, onRenamed, onError, onNotice }: {
  room: Room; members: Member[]; online: Set<string>; userId: string; isGm: boolean;
  onMembers: () => void; onRenamed: (name: string) => void; onError: (m: string) => void; onNotice: (m: string) => void;
}) {
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<Pending>(null);
  const [editing, setEditing] = useState(false);
  const isOwner = room.owner === userId;

  useEffect(() => {
    if (!isGm) { setCode(''); return; }
    supabase.rpc('room_invite', { r: room.id }).then(({ data }) => setCode((data as string) ?? ''));
  }, [isGm, room.id]);

  async function rename(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('nome') ?? '').trim();
    if (!name) return;
    const { error } = await supabase.from('rooms').update({ name }).eq('id', room.id).select('id').single();
    if (error) { onError(errorText(error)); return; }
    setEditing(false);
    onRenamed(name);
  }

  async function setRole(member: Member, role: Role) {
    const { error } = await supabase.rpc('set_member_role', { r: room.id, member: member.user_id, new_role: role });
    if (error) onError(errorText(error)); else onMembers();
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(inviteLink(code));
      onNotice('Link de convite copiado.');
    } catch {
      onNotice(`Copie o link: ${inviteLink(code)}`);
    }
  }

  async function confirmPending() {
    const p = pending;
    if (!p) return;
    if (p.kind === 'remover') {
      const { error } = await supabase.from('room_members').delete().eq('room_id', room.id).eq('user_id', p.member.user_id);
      if (error) onError(errorText(error)); else onMembers();
    } else if (p.kind === 'sair') {
      const { error } = await supabase.from('room_members').delete().eq('room_id', room.id).eq('user_id', userId);
      if (error) onError(errorText(error)); else go({ name: 'lobby' });
    } else if (p.kind === 'excluir') {
      // apaga os arquivos antes (o banco apaga mapas e tokens em cascata, mas não o Storage)
      const { data: ms } = await supabase.from('maps').select('id, levels').eq('room_id', room.id);
      for (const m of ms ?? []) await apagarArquivosDoMapa(room.id, m.id, m.levels);
      const { data: imgs } = await supabase.storage.from('tokens').list(room.id, { limit: 1000 });
      if (imgs?.length) await supabase.storage.from('tokens').remove(imgs.map((f) => `${room.id}/${f.name}`));
      const { error } = await supabase.from('rooms').delete().eq('id', room.id);
      if (error) onError(errorText(error)); else go({ name: 'lobby' });
    } else if (p.kind === 'novo-convite') {
      const { data, error } = await supabase.rpc('regenerate_invite', { r: room.id });
      if (error) onError(errorText(error)); else { setCode(data as string); onNotice('Novo código gerado. O link antigo deixou de funcionar.'); }
    }
  }

  const dialog = pending && {
    remover: { title: 'Remover participante', message: `Remover ${pending.kind === 'remover' ? pending.member.display_name : ''} da sala? A pessoa poderá voltar apenas com um novo convite.`, confirmLabel: 'Remover', danger: true },
    sair: { title: 'Sair da sala', message: 'Você deixará de ver esta sala. Para voltar, precisará de um convite.', confirmLabel: 'Sair', danger: true },
    excluir: { title: 'Excluir sala', message: `Excluir "${room.name}" para todos os participantes? Mapas e tokens também serão apagados. Esta ação não pode ser desfeita.`, confirmLabel: 'Excluir sala', danger: true },
    'novo-convite': { title: 'Gerar novo convite', message: 'O código e o link atuais deixarão de funcionar. Quem já entrou continua na sala.', confirmLabel: 'Gerar novo', danger: false },
  }[pending.kind];

  return (
    <div className="painel-lateral">
      <h2>Sala</h2>
      {isGm && (editing ? (
        <form className="renomear" onSubmit={rename}>
          <label htmlFor="nome" className="sr-only">Nome da sala</label>
          <input id="nome" name="nome" defaultValue={room.name} required maxLength={80} autoFocus autoComplete="off" />
          <button className="btn btn-primario btn-mini">Salvar</button>
          <button type="button" className="btn btn-mini" onClick={() => setEditing(false)}>Cancelar</button>
        </form>
      ) : <button type="button" className="btn btn-mini" onClick={() => setEditing(true)}>Renomear sala</button>)}

      <h3 id="t-participantes">Participantes ({members.length})</h3>
      <ul className="lista-membros" aria-labelledby="t-participantes">
        {members.map((m) => (
          <li key={m.user_id}>
            <span className={`presenca${online.has(m.user_id) ? ' on' : ''}`} role="img" aria-label={online.has(m.user_id) ? 'online' : 'fora da sala'}
              title={online.has(m.user_id) ? 'Com a sala aberta' : 'Fora da sala'} />
            <span className="nome-membro">{m.display_name}{m.user_id === userId && ' (você)'}</span>
            <span className={m.role === 'gm' ? 'selo selo-mestre' : 'selo'}>{m.role === 'gm' ? 'Mestre' : 'Jogador'}</span>
            {isGm && m.user_id !== room.owner && m.user_id !== userId && (
              <span className="acoes-membro">
                {m.role === 'player'
                  ? <button className="btn btn-mini" onClick={() => setRole(m, 'gm')}>Tornar mestre</button>
                  : <button className="btn btn-mini" onClick={() => setRole(m, 'player')}>Tornar jogador</button>}
                <button className="btn btn-mini btn-perigo" onClick={() => setPending({ kind: 'remover', member: m })}>Remover</button>
              </span>
            )}
          </li>
        ))}
      </ul>

      {isGm && (
        <>
          <h3>Convite</h3>
          <p className="dica">Envie o link para os jogadores. Quem abrir entra como jogador.</p>
          <p className="codigo" aria-label="Código do convite">{code || '…'}</p>
          <div className="acoes">
            <button className="btn btn-primario btn-mini" onClick={copyLink} disabled={!code}>Copiar link</button>
            <button className="btn btn-mini" onClick={() => setPending({ kind: 'novo-convite' })}>Gerar novo código</button>
          </div>
        </>
      )}

      <h3>Opções</h3>
      <div className="acoes">
        {isOwner
          ? <button className="btn btn-perigo btn-mini" onClick={() => setPending({ kind: 'excluir' })}>Excluir sala</button>
          : <button className="btn btn-perigo btn-mini" onClick={() => setPending({ kind: 'sair' })}>Sair da sala</button>}
      </div>

      <ConfirmDialog open={!!pending} title={dialog?.title ?? ''} message={dialog?.message ?? ''}
        confirmLabel={dialog?.confirmLabel ?? 'OK'} danger={dialog?.danger}
        onConfirm={confirmPending} onClose={() => setPending(null)} />
    </div>
  );
}
