// Palco dos dados 3D: um canvas transparente sobre o mapa (sem modal), que só desenha enquanto há dados na mesa.
import {
  BufferGeometry, CanvasTexture, DirectionalLight, EdgesGeometry, Float32BufferAttribute, Group, HemisphereLight,
  LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, PerspectiveCamera, Plane, PlaneGeometry, Raycaster,
  Scene, ShadowMaterial, Vector2, Vector3, WebGLRenderer, type Material,
} from 'three';
import { modelo, planejar, QUADROS_POR_S, valorMostrado, type Area, type DadoPedido, type Estilo, type Modelo } from './motor';

const ESTILOS: Record<Estilo, { corpo: string; tinta: string; aspereza: number; metal: number }> = {
  esperanca: { corpo: '#f2e9d6', tinta: '#b8901f', aspereza: 0.35, metal: 0.05 },
  medo: { corpo: '#8f1414', tinta: '#0d0d0d', aspereza: 0.4, metal: 0.05 },
  // D20 e D10 do mestre: paleta provisória até recebermos o "D20 art"
  d20: { corpo: '#2b2340', tinta: '#e8c76a', aspereza: 0.3, metal: 0.25 },
  d10: { corpo: '#2b2340', tinta: '#e8c76a', aspereza: 0.3, metal: 0.25 },
  padrao: { corpo: '#d9d4ca', tinta: '#1d1d1d', aspereza: 0.45, metal: 0 },
};
const PERMANECE_MS = 1200;
const SUMIR_MS = 350;
/** quando chega uma rolagem nova no meio de outra, a atual some depressa (e leva a sombra junto) */
const SUMIR_RAPIDO_MS = 200;
const SOMBRA = 0.35;

function texturaNumero(texto: string, corpo: string, tinta: string, px: number) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.font = `bold ${px}px Georgia, serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = corpo; g.strokeText(texto, 64, 68);
  g.fillStyle = tinta; g.fillText(texto, 64, 68);
  if (texto === '6' || texto === '9') g.fillRect(40, 108, 48, 6); // distingue 6 de 9
  const t = new CanvasTexture(c);
  t.anisotropy = 4;
  return t;
}

/** D4: em cada face, os números dos três vértices, cada um junto do seu vértice e "em pé" para ele. */
function decalD4(m: Modelo, faceIdx: number, corpo: string, tinta: string) {
  const f = m.faces[faceIdx];
  const t = new Vector3().subVectors(m.V[f.idx[0]], f.center).normalize();
  const b = new Vector3().crossVectors(f.normal, t);
  const raio = Math.max(...f.idx.map((k) => m.V[k].distanceTo(f.center)));
  const uv = (p: Vector3) => { const d = new Vector3().subVectors(p, f.center); return [0.5 + d.dot(t) / (2 * raio), 0.5 + d.dot(b) / (2 * raio)]; };
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.font = 'bold 58px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const k of f.idx) {
    const [u, v] = uv(m.V[k]);
    const x = (0.5 + (u - 0.5) * 0.55) * 256, y = (1 - (0.5 + (v - 0.5) * 0.55)) * 256;
    g.save();
    g.translate(x, y);
    g.rotate(Math.atan2(x - 128, -(y - 128))); // topo do número aponta para o vértice
    g.lineWidth = 6; g.strokeStyle = corpo; g.strokeText(String(m.valores[k].value), 0, 0);
    g.fillStyle = tinta; g.fillText(String(m.valores[k].value), 0, 0);
    g.restore();
  }
  const geo = new BufferGeometry();
  const pos: number[] = [], uvs: number[] = [];
  for (const k of f.idx) { const p = m.V[k].clone().addScaledVector(f.normal, 0.004); pos.push(p.x, p.y, p.z); uvs.push(...uv(m.V[k])); }
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2]);
  geo.computeVertexNormals();
  const tex = new CanvasTexture(c);
  tex.anisotropy = 4;
  return new Mesh(geo, new MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.3, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 }));
}

function malha(m: Modelo, estilo: Estilo) {
  const st = ESTILOS[estilo];
  const geo = new BufferGeometry();
  const pos: number[] = [];
  for (const f of m.faces) for (let i = 1; i < f.idx.length - 1; i++) for (const k of [f.idx[0], f.idx[i], f.idx[i + 1]]) pos.push(m.V[k].x, m.V[k].y, m.V[k].z);
  geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const corpo = new Mesh(geo, new MeshStandardMaterial({ color: st.corpo, roughness: st.aspereza, metalness: st.metal, flatShading: true, transparent: true }));
  corpo.castShadow = true;
  corpo.add(new LineSegments(new EdgesGeometry(geo, 10), new LineBasicMaterial({ color: st.tinta, transparent: true, opacity: 0.55 })));
  if (m.lados === 4) {
    m.faces.forEach((_, i) => corpo.add(decalD4(m, i, st.corpo, st.tinta)));
    return corpo;
  }
  for (const v of m.valores) {
    const f = v.face!;
    const menor = Math.min(...f.idx.map((k) => m.V[k].distanceTo(f.center)));
    // D10: a face é uma pipa; o número vai maior e um pouco para a parte larga
    const fator = m.lados === 2 ? 1.3 : m.lados === 10 ? 1.75 : 1.15;
    const plano = new Mesh(new PlaneGeometry(menor * fator, menor * fator),
      new MeshStandardMaterial({ map: texturaNumero(String(v.value), st.corpo, st.tinta, m.lados === 10 ? 84 : 76), transparent: true, roughness: 0.3, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 }));
    const centro = f.center.clone();
    if (m.lados === 10) {
      // desloca do centro da pipa em direção ao vértice do anel mais distante do ápice (parte larga)
      const apice = f.idx.map((k) => m.V[k]).reduce((a, p) => (Math.abs(p.y) > Math.abs(a.y) ? p : a));
      centro.addScaledVector(new Vector3().subVectors(f.center, apice).projectOnPlane(f.normal), 0.18);
    }
    plano.position.copy(centro).addScaledVector(f.normal, 0.003);
    plano.lookAt(plano.position.clone().add(f.normal));
    corpo.add(plano);
  }
  return corpo;
}

interface EmCena { grupo: Group; materiais: Material[] }

export class Palco {
  private renderer: WebGLRenderer;
  private cena = new Scene();
  private camera = new PerspectiveCamera(36, 1, 0.1, 100);
  private area: Area = { x: 7, z: 4.5 };
  private ativos: EmCena[] = [];
  private fila: { dados: DadoPedido[]; seed: number }[] = [];
  private rodando = false;
  private obs: ResizeObserver;
  private chao: Mesh;
  /** a animação atual precisa sumir já (chegou rolagem nova) */
  private rapido = false;
  /** encerra a animação em curso (aba escondida, contexto perdido, destruir) */
  private cancelarAnim: (() => void) | null = null;
  private destruido = false;
  /** contexto WebGL perdido: sem animação (o resultado continua no log) até restaurar */
  perdido = false;

  constructor(private host: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    const el = this.renderer.domElement;
    el.className = 'dados-3d';
    el.setAttribute('aria-hidden', 'true');
    host.append(el);
    this.camera.position.set(0, 18, 6);
    this.camera.lookAt(0, 0, 0);
    this.cena.add(new HemisphereLight('#fff6e6', '#3a2f22', 1.1));
    const sol = new DirectionalLight('#ffffff', 2.2);
    sol.position.set(-5, 12, 6); sol.castShadow = true;
    Object.assign(sol.shadow.camera, { left: -14, bottom: -14, right: 14, top: 14 });
    this.cena.add(sol);
    const chao = new Mesh(new PlaneGeometry(80, 80), new ShadowMaterial({ opacity: SOMBRA }));
    chao.rotation.x = -Math.PI / 2; chao.receiveShadow = true;
    this.cena.add(chao);
    this.chao = chao;
    el.addEventListener('webglcontextlost', this.aoPerderContexto);
    el.addEventListener('webglcontextrestored', this.aoRestaurarContexto);
    document.addEventListener('visibilitychange', this.aoMudarVisibilidade);
    this.obs = new ResizeObserver(() => this.medir());
    this.obs.observe(host);
    this.medir();
  }

  /** área de rolagem = o que a câmera enxerga do chão, com margem */
  private medir() {
    const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight);
    this.renderer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const ray = new Raycaster(), chao = new Plane(new Vector3(0, 1, 0), 0), p = new Vector3();
    let x = Infinity, z = Infinity;
    for (const [nx, ny] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ray.setFromCamera(new Vector2(nx, ny), this.camera);
      if (ray.ray.intersectPlane(chao, p)) { x = Math.min(x, Math.abs(p.x)); z = Math.min(z, Math.abs(p.z)); }
    }
    this.area = { x: Math.max(2.5, Math.min(12, x - 0.9)), z: Math.max(2, Math.min(8, z - 0.9)) };
    if (!this.rodando) this.quadroLimpo();
  }

  private aoPerderContexto = (e: Event) => {
    e.preventDefault(); // permite a restauração
    this.perdido = true;
    this.fila = [];
    this.cancelarAnim?.();
  };
  private aoRestaurarContexto = () => { this.perdido = false; };
  /** aba escondida: o navegador pausa o rAF; descarta o que estava na tela e na fila, em vez de retomar um quadro congelado */
  private aoMudarVisibilidade = () => {
    if (!document.hidden) return;
    this.fila = [];
    this.cancelarAnim?.();
    if (!this.rodando) this.quadroLimpo();
  };

  /** Sem dados e sem sombra: limpa a cena e o canvas, para não sobrar quadro antigo. */
  private quadroLimpo() {
    try {
      this.limpar();
      this.chao.visible = false;
      this.renderer.render(this.cena, this.camera);
      this.renderer.clear();
    } catch { /* contexto perdido: nada a desenhar */ }
  }

  /**
   * Toca uma rolagem. Com a aba escondida não anima (o resultado está no log). Se chegar outra com uma em curso,
   * a atual some depressa e só a mais nova segue (a fila guarda no máximo 1).
   */
  rolar(dados: DadoPedido[], seed: number) {
    if (!dados.length || document.hidden || this.perdido || this.destruido) return;
    this.fila = [{ dados, seed }];
    if (this.rodando) this.rapido = true;
    else void this.proxima();
  }

  private limpar() {
    for (const a of this.ativos) { this.cena.remove(a.grupo); a.grupo.traverse((o) => { const m = o as Mesh; m.geometry?.dispose(); }); a.materiais.forEach((m) => { (m as MeshStandardMaterial).map?.dispose(); m.dispose(); }); }
    this.ativos = [];
  }

  /** Toca a fila até esvaziar; qualquer erro (ou perda de contexto) é engolido e a fila segue. */
  private async proxima(): Promise<void> {
    if (this.rodando) return;
    this.rodando = true;
    try {
      while (!this.destruido) {
        const item = this.fila.shift();
        if (!item) break;
        this.rapido = false;
        try { await this.tocar(item); }
        catch (e) { console.warn('[dados 3D]', e); }
        finally { this.limpar(); }
      }
    } finally {
      this.rodando = false;
      this.rapido = false;
      this.cancelarAnim = null;
      if (!this.destruido) {
        this.quadroLimpo(); // fim: nenhum dado nem sombra fica desenhado
        if (this.fila.length && !document.hidden && !this.perdido) void this.proxima();
      }
    }
  }

  private async tocar(item: { dados: DadoPedido[]; seed: number }): Promise<void> {
    if (this.perdido || document.hidden) return;
    this.limpar();
    const plano = planejar(item.dados, item.seed >>> 0, this.area);
    this.chao.visible = true;
    (this.chao.material as ShadowMaterial).opacity = SOMBRA;
    this.ativos = item.dados.map((d, i) => {
      const grupo = new Group();
      const m = malha(modelo(d.lados), d.estilo);
      m.quaternion.copy(plano.correcoes[i]); // simetria fixa desde o 1º quadro
      grupo.add(m);
      this.cena.add(grupo);
      const materiais: Material[] = [];
      grupo.traverse((o) => { const mm = (o as Mesh).material as Material | undefined; if (mm) materiais.push(mm); });
      if (d.descartado) materiais.forEach((mm) => { mm.opacity = 0.45; });
      return { grupo, materiais };
    });
    const inicio = performance.now();
    const fimAnim = (plano.quadros.length / QUADROS_POR_S) * 1000;
    let completa = false;
    await new Promise<void>((res) => {
      let acabou = false, inicioRapido = -1;
      const fim = () => { if (!acabou) { acabou = true; res(); } };
      this.cancelarAnim = () => { completa = false; fim(); };
      // qualquer erro num quadro encerra esta rolagem (antes a promessa nunca resolvia e a fila de dados travava)
      const tick = (agora: number) => {
        try { quadro(agora); } catch (e) { console.warn('[dados 3D] quadro', e); fim(); }
      };
      const quadro = (agora: number) => {
        if (acabou) return;
        // o carimbo do requestAnimationFrame é o início do quadro e pode vir ANTES de `inicio` (performance.now()):
        // sem o piso em 0 o índice dava -1, o quadro vinha undefined e a animação morria no primeiro tick
        const t = Math.max(0, agora - inicio);
        const q = plano.quadros[Math.max(0, Math.min(plano.quadros.length - 1, Math.floor((t / 1000) * QUADROS_POR_S)))];
        if (q) this.ativos.forEach((a, i) => { const s = q[i]; if (s) { a.grupo.position.set(s[0], s[1], s[2]); a.grupo.quaternion.set(s[3], s[4], s[5], s[6]); } });
        // depois de parar, fica um pouco à vista e some; a sombra some junto com os dados
        const sumindo = t - fimAnim - PERMANECE_MS;
        let op = sumindo > 0 ? Math.max(0, 1 - sumindo / SUMIR_MS) : 1;
        if (this.rapido) {
          if (inicioRapido < 0) inicioRapido = agora;
          op = Math.min(op, Math.max(0, 1 - (agora - inicioRapido) / SUMIR_RAPIDO_MS));
        }
        if (op < 1) {
          this.ativos.forEach((a, i) => a.materiais.forEach((m) => { m.opacity = (item.dados[i].descartado ? 0.45 : 1) * op; }));
          (this.chao.material as ShadowMaterial).opacity = SOMBRA * op;
        }
        this.renderer.render(this.cena, this.camera);
        if (op > 0) requestAnimationFrame(tick); else { completa = !this.rapido; fim(); }
      };
      requestAnimationFrame(tick);
    });
    this.cancelarAnim = null;
    if (completa && import.meta.env.DEV) {
      // conferência em desenvolvimento: o que cada dado mostrou ao parar, lido da posição final + correção
      const fim = plano.quadros[plano.quadros.length - 1];
      const w = window as unknown as { __mesaDados?: unknown[] };
      (w.__mesaDados ??= []).push({ ms: Math.round(fimAnim), tentativa: plano.tentativa,
        dados: item.dados.map((d, i) => ({ d: d.lados, pedido: d.valor, mostrado: valorMostrado(d.lados, fim[i], plano.correcoes[i]).valor })) });
    }
  }

  destruir() {
    this.destruido = true;
    this.fila = [];
    this.cancelarAnim?.();
    this.obs.disconnect();
    document.removeEventListener('visibilitychange', this.aoMudarVisibilidade);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.aoPerderContexto);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.aoRestaurarContexto);
    this.limpar();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
