// Motor dos dados físicos: sólidos, física (cannon-es) e o "plano" que faz o dado parar na face recebida.
// Sem DOM: dá para rodar em teste (Node) e na mesa.
//
// Como a face sai certa sem giro no fim: a trajetória é simulada antes, sem mostrar; vê-se qual face ficou para
// cima e escolhe-se uma ROTAÇÃO DE SIMETRIA do próprio sólido que leva a face recebida até ela. Essa rotação é
// aplicada ao modelo visual desde o primeiro quadro: o sólido é idêntico, só os números mudam de lugar.
import { Matrix4, Quaternion, Vector3 } from 'three';
import * as CANNON from 'cannon-es';

export type Estilo = 'esperanca' | 'medo' | 'd20' | 'd10' | 'padrao';
/** descartado: o d20 que não conta na vantagem/desvantagem (aparece mais apagado) */
export interface DadoPedido { lados: number; valor: number; estilo: Estilo; descartado?: boolean }

export interface Face { idx: number[]; normal: Vector3; center: Vector3 }
/** o que se lê: a face de cima (ou, no D4, o vértice de cima) */
export interface Valor { value: number; dir: Vector3; face?: Face }
export interface Modelo { lados: number; V: Vector3[]; faces: Face[]; valores: Valor[]; sym: Quaternion[] }

const PHI = (1 + Math.sqrt(5)) / 2;

function casco(verts: number[][]): { V: Vector3[]; faces: Face[] } {
  const V = verts.map((v) => new Vector3(v[0], v[1], v[2]));
  const faces: Face[] = [];
  const vistos = new Set<string>();
  for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++) for (let k = j + 1; k < V.length; k++) {
    const n = new Vector3().subVectors(V[j], V[i]).cross(new Vector3().subVectors(V[k], V[i]));
    if (n.lengthSq() < 1e-10) continue;
    n.normalize();
    const d = n.dot(V[i]);
    let pos = 0, neg = 0;
    for (const p of V) { const s = n.dot(p) - d; if (s > 1e-6) pos++; else if (s < -1e-6) neg++; }
    if (pos && neg) continue;
    if (pos) n.negate();
    const dd = n.dot(V[i]);
    const idx = V.map((p, m) => (Math.abs(n.dot(p) - dd) < 1e-6 ? m : -1)).filter((m) => m >= 0);
    const chave = idx.join(',');
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const c = idx.reduce((a, m) => a.add(V[m]), new Vector3()).divideScalar(idx.length);
    const t = new Vector3().subVectors(V[idx[0]], c).normalize();
    const b = new Vector3().crossVectors(n, t);
    idx.sort((a, m) => {
      const pa = new Vector3().subVectors(V[a], c), pm = new Vector3().subVectors(V[m], c);
      return Math.atan2(pa.dot(b), pa.dot(t)) - Math.atan2(pm.dot(b), pm.dot(t));
    });
    faces.push({ idx, normal: n.clone(), center: c });
  }
  return { V, faces };
}

function verticesD10(): number[][] {
  // trapezoedro pentagonal: ápices ±h e anel em zigue-zague; 'a' resolvido para as faces ficarem planas
  const h = 1, r = 1;
  const anel = (a: number) => Array.from({ length: 10 }, (_, i) => [r * Math.cos(i * Math.PI / 5), i % 2 ? -a : a, r * Math.sin(i * Math.PI / 5)]);
  const plana = (a: number) => {
    const R = anel(a).map((p) => new Vector3(p[0], p[1], p[2]));
    const T = new Vector3(0, h, 0);
    const n = new Vector3().subVectors(R[0], T).cross(new Vector3().subVectors(R[1], T)).normalize();
    return n.dot(new Vector3().subVectors(R[2], T));
  };
  let lo = 0.001, hi = 0.9;
  for (let it = 0; it < 80; it++) { const mid = (lo + hi) / 2; if (plana(lo) * plana(mid) <= 0) hi = mid; else lo = mid; }
  const a = (lo + hi) / 2;
  return [[0, h, 0], [0, -h, 0], ...anel(a)];
}

const cubo = () => [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z])));
const FORMAS: Record<string, () => number[][]> = {
  d4: () => [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
  d6: cubo,
  d8: () => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
  d10: verticesD10,
  d12: () => [
    ...cubo(),
    ...[-1, 1].flatMap((a) => [-1, 1].map((b) => [0, a / PHI, b * PHI])),
    ...[-1, 1].flatMap((a) => [-1, 1].map((b) => [a / PHI, b * PHI, 0])),
    ...[-1, 1].flatMap((a) => [-1, 1].map((b) => [a * PHI, 0, b / PHI])),
  ],
  d20: () => [
    ...[-1, 1].flatMap((a) => [-1, 1].map((b) => [0, a, b * PHI])),
    ...[-1, 1].flatMap((a) => [-1, 1].map((b) => [a, b * PHI, 0])),
    ...[-1, 1].flatMap((a) => [-1, 1].map((b) => [a * PHI, 0, b])),
  ],
  // moeda: prisma de 24 lados, baixo
  d2: () => Array.from({ length: 24 }, (_, i) => [[Math.cos(i * Math.PI / 12), 0.12, Math.sin(i * Math.PI / 12)], [Math.cos(i * Math.PI / 12), -0.12, Math.sin(i * Math.PI / 12)]]).flat(),
};
export const LADOS_3D = [2, 3, 4, 6, 8, 10, 12, 20];
const ESCALA: Record<number, number> = { 2: 1.0, 3: 0.62, 4: 0.85, 6: 0.62, 8: 0.95, 10: 0.92, 12: 0.62, 20: 0.62 };

const MODELOS = new Map<number, Modelo>();
export function modelo(lados: number): Modelo {
  const pronto = MODELOS.get(lados);
  if (pronto) return pronto;
  if (!LADOS_3D.includes(lados)) throw new Error(`Sem modelo 3D para d${lados}`);
  const forma = lados === 3 ? 'd6' : `d${lados}`;
  const { V, faces } = casco(FORMAS[forma]().map((p) => p.map((x) => x * ESCALA[lados])));
  let valores: Valor[];
  if (lados === 4) {
    // D4 se lê pelo vértice de cima: cada vértice tem um número, repetido nas três faces que o tocam
    valores = V.map((v, i) => ({ value: i + 1, dir: v.clone().normalize() }));
  } else {
    let comValor = faces;
    if (lados === 2) comValor = faces.filter((f) => Math.abs(f.normal.y) > 0.99).sort((a, b) => b.normal.y - a.normal.y);
    // D3 = D6 com 1..3 duas vezes (faces opostas com o mesmo número não importam: só a de cima conta)
    valores = comValor.map((f, i) => ({ value: lados === 3 ? (i % 3) + 1 : i + 1, dir: f.normal.clone(), face: f }));
  }
  // rotações de simetria do sólido (levam o conjunto de vértices nele mesmo)
  const sym: Quaternion[] = [];
  const f0 = faces[0];
  const base = (f: Face, vi: number) => {
    const t = new Vector3().subVectors(V[vi], f.center).projectOnPlane(f.normal).normalize();
    return new Matrix4().makeBasis(t, new Vector3().crossVectors(f.normal, t), f.normal);
  };
  const F0inv = base(f0, f0.idx[0]).clone().invert();
  for (const f of faces) {
    if (f.idx.length !== f0.idx.length || Math.abs(f.center.length() - f0.center.length()) > 1e-4) continue;
    for (const vi of f.idx) {
      const R = base(f, vi).multiply(F0inv);
      if (V.every((p) => V.some((q) => p.clone().applyMatrix4(R).distanceTo(q) < 1e-3))) sym.push(new Quaternion().setFromRotationMatrix(R));
    }
  }
  const m = { lados, V, faces, valores, sym };
  MODELOS.set(lados, m);
  return m;
}

/** RNG determinístico a partir do seed gravado com a rolagem. */
export function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const PASSO = 1 / 120;
/** quadros guardados a cada 2 passos: 60 por segundo */
export const QUADROS_POR_S = 60;
export interface Area { x: number; z: number }
/** posição + quaternion de cada dado, por quadro */
export type Quadro = number[][];

function mundo(area: Area) {
  const dadoMat = new CANNON.Material('dado');
  const mesaMat = new CANNON.Material('mesa');
  const w = new CANNON.World({ gravity: new CANNON.Vec3(0, -32, 0), allowSleep: true });
  w.defaultContactMaterial.friction = 0.3;
  w.addContactMaterial(new CANNON.ContactMaterial(dadoMat, mesaMat, { friction: 0.35, restitution: 0.42 }));
  w.addContactMaterial(new CANNON.ContactMaterial(dadoMat, dadoMat, { friction: 0.2, restitution: 0.5 }));
  const chao = new CANNON.Body({ mass: 0, material: mesaMat, shape: new CANNON.Plane() });
  chao.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  w.addBody(chao);
  const parede = (x: number, z: number, rot: number) => {
    const b = new CANNON.Body({ mass: 0, material: mesaMat, shape: new CANNON.Plane() });
    b.position.set(x, 0, z); b.quaternion.setFromEuler(0, rot, 0); w.addBody(b);
  };
  parede(-area.x, 0, Math.PI / 2); parede(area.x, 0, -Math.PI / 2); parede(0, -area.z, 0); parede(0, area.z, Math.PI);
  return { w, dadoMat };
}

/** teto da animação simulada: 2,6 s (o que não assentou até lá é descartado em favor de outra tentativa) */
const PASSOS_MAX = Math.round(3.0 / PASSO);
/** orçamento de planejamento: tempo de parede e tentativas (a 1ª tentativa sempre roda) */
/** referência de custo para os testes; o corte é só por número de tentativas (determinístico: todos veem o mesmo arremesso) */
export const ORCAMENTO_MS = 120;
export const TENTATIVAS_MAX = 6;

function simular(dados: DadoPedido[], seed: number, area: Area) {
  const rand = mulberry32(seed);
  const { w, dadoMat } = mundo(area);
  const lado = rand() < 0.5 ? -1 : 1;
  // arremesso proporcional à área: numa tela pequena os dados não ficam quicando de parede em parede
  const forca = Math.min(1, Math.max(0.6, area.x / 7));
  const corpos = dados.map((d, i) => {
    const m = modelo(d.lados);
    const shape = new CANNON.ConvexPolyhedron({ vertices: m.V.map((v) => new CANNON.Vec3(v.x, v.y, v.z)), faces: m.faces.map((f) => f.idx) });
    const b = new CANNON.Body({ mass: 1, shape, material: dadoMat, allowSleep: true, sleepSpeedLimit: 0.12, sleepTimeLimit: 0.25, linearDamping: 0.22, angularDamping: 0.32 });
    b.position.set(lado * (area.x - 1.2), 2.5 + rand() * 2 + i * 0.4, (rand() - 0.5) * 2 * Math.max(0.5, area.z - 1.5));
    const q = new CANNON.Quaternion(); q.setFromEuler(rand() * 6.28, rand() * 6.28, rand() * 6.28); b.quaternion.copy(q);
    b.velocity.set(-lado * (9 + rand() * 7) * forca, -2 - rand() * 3, (rand() - 0.5) * 8 * forca);
    b.angularVelocity.set((rand() - 0.5) * 30, (rand() - 0.5) * 30, (rand() - 0.5) * 30);
    w.addBody(b);
    return b;
  });
  const quadros: Quadro[] = [];
  let calmo = 0;
  for (let s = 0; s < PASSOS_MAX; s++) {
    w.step(PASSO);
    // assentamento: depois de ~0,8 s o dado perde energia mais depressa (para de "deslizar" e para cedo)
    if (s > 100) for (const b of corpos) { b.velocity.scale(0.95, b.velocity); b.angularVelocity.scale(0.95, b.angularVelocity); }
    if (s % 2 === 0) quadros.push(corpos.map((b) => [b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]));
    // repouso: todos quase parados por ~0,15 s seguidos
    const parado = corpos.every((b) => b.velocity.length() < 0.3 && b.angularVelocity.length() < 0.6);
    calmo = parado ? calmo + 1 : 0;
    if (s > 50 && calmo >= 18) break;
  }
  const ultimo = corpos.map((b) => [b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w]);
  quadros.push(ultimo);
  const cima = corpos.map((b, i) => {
    const q = new Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    let melhor: { v: Valor; y: number } | null = null;
    for (const v of modelo(dados[i].lados).valores) { const y = v.dir.clone().applyQuaternion(q).y; if (!melhor || y > melhor.y) melhor = { v, y }; }
    return melhor!;
  });
  return { quadros, cima };
}

export interface Plano { seed: number; tentativa: number; quadros: Quadro[]; correcoes: Quaternion[] }

/** Acha uma trajetória em que todos assentam e a simetria que mostra o valor recebido em cada dado. */
export function planejar(dados: DadoPedido[], seed0: number, area: Area): Plano {
  const corrigir = (sim: ReturnType<typeof simular>) => dados.map((d, i) => {
    const m = modelo(d.lados);
    const alvo = sim.cima[i].v.dir;
    for (const w of m.valores.filter((v) => v.value === d.valor)) {
      for (const q of m.sym) if (w.dir.clone().applyQuaternion(q).distanceTo(alvo) < 1e-3) return q;
    }
    return null;
  });
  let reserva: (Plano & { pior: number }) | null = null;
  for (let tentativa = 0; tentativa < TENTATIVAS_MAX; tentativa++) {
    const seed = (seed0 + tentativa * 7919) >>> 0;
    const sim = simular(dados, seed, area);
    const pior = Math.min(...sim.cima.map((u) => u.y));
    const correcoes = corrigir(sim);
    if (!correcoes.every(Boolean)) continue;
    const plano = { seed, tentativa, quadros: sim.quadros, correcoes: correcoes as Quaternion[] };
    if (pior >= 0.93) return plano;
    // dado encostado ou inclinado: tenta outra trajetória, mas guarda a melhor
    if (!reserva || pior > reserva.pior) reserva = { ...plano, pior };
  }
  // nenhuma assentou por completo (ou o orçamento de tempo acabou): a melhor serve; o valor de cima continua o recebido
  if (reserva) return reserva;
  throw new Error('Não achei uma trajetória para estes dados.');
}

/** Lê no modelo (posição final + correção) qual valor ficou para cima: a conferência dos testes. */
export function valorMostrado(lados: number, quadroFinal: number[], correcao: Quaternion): { valor: number; alinhamento: number } {
  const q = new Quaternion(quadroFinal[3], quadroFinal[4], quadroFinal[5], quadroFinal[6]).multiply(correcao);
  let melhor = { valor: 0, alinhamento: -2 };
  for (const v of modelo(lados).valores) {
    const y = v.dir.clone().applyQuaternion(q).y;
    if (y > melhor.alinhamento) melhor = { valor: v.value, alinhamento: y };
  }
  return melhor;
}

/** Dados de uma rolagem da mesa ({d, f, k, x}) → o que o palco anima. d100 não tem sólido próprio: fica só no log. */
export function pedidosDe(dice: { d: number; f: number; k?: string; x?: boolean }[], max = 12): DadoPedido[] {
  return dice
    .filter((x) => LADOS_3D.includes(x.d))
    .slice(0, max)
    .map((x) => ({
      lados: x.d, valor: x.f, descartado: !!x.x,
      estilo: x.k === 'hope' ? 'esperanca' : x.k === 'fear' ? 'medo' : x.d === 20 ? 'd20' : x.d === 10 ? 'd10' : 'padrao',
    }));
}
