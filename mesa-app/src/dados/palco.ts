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
const PERMANECE_MS = 2600;
const SUMIR_MS = 500;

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
    const chao = new Mesh(new PlaneGeometry(80, 80), new ShadowMaterial({ opacity: 0.35 }));
    chao.rotation.x = -Math.PI / 2; chao.receiveShadow = true;
    this.cena.add(chao);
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
    if (!this.rodando) this.renderer.render(this.cena, this.camera);
  }

  /**
   * Enfileira uma rolagem; as rolagens não se atropelam. Com a aba escondida não enfileira (o navegador pausa a
   * animação e, ao voltar, tocaria tudo em sequência); a fila guarda no máximo 3. O resultado está sempre no log.
   */
  rolar(dados: DadoPedido[], seed: number) {
    if (!dados.length || document.hidden) return;
    this.fila.push({ dados, seed });
    if (this.fila.length > 3) this.fila.splice(1, this.fila.length - 3);
    if (!this.rodando) void this.proxima();
  }

  private limpar() {
    for (const a of this.ativos) { this.cena.remove(a.grupo); a.grupo.traverse((o) => { const m = o as Mesh; m.geometry?.dispose(); }); a.materiais.forEach((m) => { (m as MeshStandardMaterial).map?.dispose(); m.dispose(); }); }
    this.ativos = [];
  }

  private async proxima(): Promise<void> {
    const item = this.fila[0];
    if (!item) { this.rodando = false; this.limpar(); this.renderer.render(this.cena, this.camera); return; }
    this.rodando = true;
    this.limpar();
    let plano;
    try { plano = planejar(item.dados, item.seed >>> 0, this.area); }
    catch (e) { console.warn('[dados 3D]', e); this.fila.shift(); return this.proxima(); }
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
    await new Promise<void>((res) => {
      const tick = (agora: number) => {
        const t = agora - inicio;
        const q = plano.quadros[Math.min(plano.quadros.length - 1, Math.floor((t / 1000) * QUADROS_POR_S))];
        this.ativos.forEach((a, i) => { const s = q[i]; a.grupo.position.set(s[0], s[1], s[2]); a.grupo.quaternion.set(s[3], s[4], s[5], s[6]); });
        // depois de parar, fica um pouco à vista e some
        const sumindo = t - fimAnim - PERMANECE_MS;
        if (sumindo > 0) {
          const op = Math.max(0, 1 - sumindo / SUMIR_MS);
          this.ativos.forEach((a, i) => a.materiais.forEach((m) => { m.opacity = (item.dados[i].descartado ? 0.45 : 1) * op; }));
        }
        this.renderer.render(this.cena, this.camera);
        if (sumindo < SUMIR_MS) requestAnimationFrame(tick); else res();
      };
      requestAnimationFrame(tick);
    });
    if (import.meta.env.DEV) {
      // conferência em desenvolvimento: o que cada dado mostrou ao parar, lido da posição final + correção
      const fim = plano.quadros[plano.quadros.length - 1];
      const w = window as unknown as { __mesaDados?: unknown[] };
      (w.__mesaDados ??= []).push({ ms: Math.round(fimAnim), tentativa: plano.tentativa,
        dados: item.dados.map((d, i) => ({ d: d.lados, pedido: d.valor, mostrado: valorMostrado(d.lados, fim[i], plano.correcoes[i]).valor })) });
    }
    this.fila.shift();
    return this.proxima();
  }

  destruir() {
    this.fila = [];
    this.obs.disconnect();
    this.limpar();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
