// Regras puras do Conector (sem DOM nem rede): transformar o resultado que a FICHA calculou em dados para a mesa,
// montar o snapshot mínimo e achar o que mudou entre dois snapshots. A ficha é a fonte da verdade:
// aqui nada é recalculado; só se lê o que ela devolveu e se confere que a soma bate.

export interface Dado { d: number; f: number; s?: 1 | -1; k?: string; x?: boolean }
export interface Rolagem { dice: Dado[]; modifier: number; total: number; formula: string; meta: Record<string, unknown> }

export const LADOS = [2, 3, 4, 6, 8, 10, 12, 20, 100];

/** "2d6-1d4+3" → um item por dado, na ordem em que a ficha rola. */
export function descreverDados(expr: string): { lados: number; sinal: 1 | -1 }[] {
  const out: { lados: number; sinal: 1 | -1 }[] = [];
  for (const m of String(expr).replace(/\s/g, '').replace(/−/g, '-').matchAll(/([+-]?)(\d*)d(\d+)/gi)) {
    const n = Math.min(60, Number(m[2] || 1));
    for (let i = 0; i < n; i++) out.push({ lados: Number(m[3]), sinal: m[1] === '-' ? -1 : 1 });
  }
  return out;
}

const soma = (ds: Dado[]) => ds.reduce((a, x) => a + (x.x ? 0 : (x.s ?? 1) * x.f), 0);

function conferir(r: Rolagem): Rolagem {
  if (!r.dice.length) throw new Error('A rolagem não tem dados para enviar à mesa.');
  const fora = r.dice.find((x) => !LADOS.includes(x.d) || !Number.isInteger(x.f) || x.f < 1 || x.f > x.d);
  if (fora) throw new Error(`A mesa não tem o dado d${fora.d}.`);
  if (soma(r.dice) + r.modifier !== r.total) throw new Error('As faces não somam o total calculado pela ficha.');
  return r;
}

function formulaDe(dice: Dado[], modifier: number): string {
  const grupos: string[] = [];
  let i = 0;
  while (i < dice.length) {
    let j = i;
    while (j < dice.length && dice[j].d === dice[i].d && (dice[j].s ?? 1) === (dice[i].s ?? 1) && dice[j].k === dice[i].k) j++;
    const sinal = (dice[i].s ?? 1) < 0 ? '-' : grupos.length ? '+' : '';
    grupos.push(`${sinal}${j - i}d${dice[i].d}`);
    i = j;
  }
  return grupos.join('') + (modifier ? (modifier > 0 ? `+${modifier}` : `${modifier}`) : '');
}

/** Resultado de `rules.rollAction` (Dualidade): { esperanca, medo, extras, modificador, resultado, total }. */
export function deDualidade(res: { esperanca: number; medo: number; extras?: number[]; modificador: number; resultado: string; total: number },
  plano: { lados: number; sinal: 1 | -1 }[]): Rolagem {
  const extras = res.extras ?? [];
  if (extras.length !== plano.length) throw new Error('A ficha rolou dados extras diferentes do esperado.');
  const dice: Dado[] = [
    { d: 12, f: res.esperanca, k: 'hope' },
    { d: 12, f: res.medo, k: 'fear' },
    ...extras.map((v, i) => ({ d: plano[i].lados, f: Math.abs(v), s: (v < 0 ? -1 : 1) as 1 | -1 })),
  ];
  const com = res.resultado === 'critico' ? 'Sucesso crítico' : res.resultado === 'medo' ? 'com Medo' : 'com Esperança';
  const formula = '2d12' + (extras.length ? formulaDe(dice.slice(2), 0).replace(/^(?=\d)/, '+') : '') +
    (res.modificador ? (res.modificador > 0 ? `+${res.modificador}` : `${res.modificador}`) : '');
  return conferir({ dice, modifier: res.modificador, total: res.total, formula, meta: { com, resultado: res.resultado } });
}

/** Resultado de `rules.rollDamage` ou `__dhNt`: { dados (com sinal), expressao, bonus, total }. */
export function deExpressao(res: { dados: number[]; expressao: string; bonus: number; total: number }): Rolagem {
  const plano = descreverDados(res.expressao);
  if (plano.length !== res.dados.length) throw new Error('A ficha rolou dados diferentes da expressão.');
  const dice: Dado[] = res.dados.map((v, i) => ({ d: plano[i].lados, f: Math.abs(v), s: (v < 0 ? -1 : 1) as 1 | -1 }));
  return conferir({ dice, modifier: res.bonus, total: res.total, formula: res.expressao.replace(/\s/g, ''), meta: {} });
}

/**
 * Rolagens do Escudo do Mestre. Ou a ficha devolve os dados (`dice`), ou só o d20 mantido (`d20`, vantagem
 * com dois d20): aí as faces saem dos números aleatórios que o Conector entregou, na ordem (1 + ⌊r·20⌋).
 */
export function doMestre(res: { total: number; d20?: number; critico?: boolean; dice?: { sides: number; sign: number; face: number; role?: string }[];
  dados?: number[]; expressao?: string; bonus?: number }, vantagem: number, sorteados: number[]): Rolagem {
  if (Array.isArray(res.dice) && res.dice.length) {
    const dice: Dado[] = res.dice.map((x) => ({ d: x.sides, f: x.face, s: (x.sign < 0 ? -1 : 1) as 1 | -1 }));
    const modifier = res.total - soma(dice);
    return conferir({ dice, modifier, total: res.total, formula: formulaDe(dice, modifier), meta: {} });
  }
  if (typeof res.d20 === 'number') {
    const n = vantagem ? 2 : 1;
    if (sorteados.length < n) throw new Error('A ficha não usou os dados esperados.');
    const faces = sorteados.slice(0, n).map((r) => 1 + Math.floor(r * 20));
    if (!faces.includes(res.d20)) throw new Error('O d20 da ficha não confere.');
    const mantido = faces.indexOf(res.d20);
    const dice: Dado[] = faces.map((f, i) => ({ d: 20, f, ...(n === 2 && i !== mantido ? { x: true } : {}) }));
    const modifier = res.total - res.d20;
    const formula = (n === 2 ? `2d20${vantagem > 0 ? 'kh' : 'kl'}1` : '1d20') + (modifier ? (modifier > 0 ? `+${modifier}` : `${modifier}`) : '');
    return conferir({ dice, modifier, total: res.total, formula,
      meta: { ...(res.critico ? { com: 'Crítico (20 natural)' } : {}), ...(n === 2 ? { com: vantagem > 0 ? 'vantagem' : 'desvantagem' } : {}) } });
  }
  if (Array.isArray(res.dados) && typeof res.expressao === 'string') {
    return deExpressao({ dados: res.dados, expressao: res.expressao, bonus: res.bonus ?? 0, total: res.total });
  }
  throw new Error('Formato de rolagem do mestre desconhecido.');
}

// ───────────────────────── snapshot mínimo (§5.1) ─────────────────────────

export interface Recurso { max: number; atual: number }
export interface Snapshot {
  nome: string;
  nivel: number;
  classe: string | null;
  subclasse: string | null;
  evasao: number;
  limiarMaior: number;
  limiarGrave: number;
  pv: Recurso;        // atual = PV marcados
  estresse: Recurso;  // atual = Estresse marcado
  esperanca: Recurso; // atual = Esperança disponível
  armadura: Recurso;  // atual = espaços marcados
  condicoes: string[];
  forma: string | null;
  retrato?: string | null;
}

const total = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'total' in v && typeof (v as { total: unknown }).total === 'number') return (v as { total: number }).total;
  return 0;
};
const nomeDe = (v: unknown): string | null => {
  if (typeof v === 'string') return v.slice(0, 80);
  if (v && typeof v === 'object' && 'nome' in v) return String((v as { nome: unknown }).nome).slice(0, 80);
  return null;
};
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);

/** p = personagem salvo na ficha; d = valores calculados que a ficha entrega ao painel de combate. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function snapshotDe(p: any, d: any): Snapshot {
  const e = p?.estado ?? {};
  return {
    nome: String(p?.nome || 'Personagem').slice(0, 80),
    nivel: int(p?.nivel),
    classe: nomeDe(d?.classe) ?? nomeDe(d?.nomeClasse),
    subclasse: nomeDe(d?.subclasse),
    evasao: int(total(d?.evasao)),
    limiarMaior: int(total(d?.limiarMaior)),
    limiarGrave: int(total(d?.limiarGrave)),
    pv: { max: int(total(d?.pvMax)), atual: int(e.pvMarcados) },
    estresse: { max: int(total(d?.estresseMax)), atual: int(e.estresseMarcado) },
    esperanca: { max: int(total(d?.esperancaMax)), atual: int(e.esperanca) },
    armadura: { max: int(total(d?.espacosArmadura)), atual: int(e.armaduraMarcada) },
    condicoes: (Array.isArray(e.condicoes) ? e.condicoes : []).slice(0, 20).map((c: unknown) => (nomeDe(c) ?? String(c)).slice(0, 40)),
    forma: d?.formaBestial ? nomeDe(d.formaBestial) : null,
  };
}

export type Campo = 'pv' | 'estresse' | 'esperanca' | 'armadura' | 'condicoes' | 'forma' | 'nivel';
export interface Mudanca { field: Campo; before: unknown; after: unknown }

/** O que mudou nos campos que entram no log (PV, Estresse, Esperança, Armadura, condições, forma, nível). */
export function diferencas(a: Snapshot, b: Snapshot): Mudanca[] {
  const out: Mudanca[] = [];
  for (const k of ['pv', 'estresse', 'esperanca', 'armadura'] as const) {
    if (a[k].atual !== b[k].atual) out.push({ field: k, before: a[k].atual, after: b[k].atual });
  }
  const ca = [...a.condicoes].sort().join('|'), cb = [...b.condicoes].sort().join('|');
  if (ca !== cb) out.push({ field: 'condicoes', before: a.condicoes, after: b.condicoes });
  if (a.forma !== b.forma) out.push({ field: 'forma', before: a.forma, after: b.forma });
  if (a.nivel !== b.nivel) out.push({ field: 'nivel', before: a.nivel, after: b.nivel });
  return out;
}

/** Texto da causa a partir de um registro novo do painel de combate (owlbear-combate.js). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function causaDoRegistro(r: any): string {
  const gasto = r?.hopeSpent ? ` · gastou ${r.hopeSpent} Esperança${r.experience ? ` (Experiência ${r.experience})` : ''}${r.feature ? ` (${r.feature})` : ''}` : '';
  if (r?.kind === 'attack') {
    const res = r.result?.resultado === 'critico' ? 'crítico' : r.result?.resultado === 'medo' ? 'com Medo' : 'com Esperança';
    return `${r.title}: ${r.result?.total ?? '?'} ${res}${gasto}`.slice(0, 200);
  }
  if (r?.kind === 'damage') return `${r.title}: ${r.total} de dano${gasto}`.slice(0, 200);
  if (r?.kind === 'shape') return `${r.title}: ${r.description ?? ''}`.slice(0, 200);
  return String(r?.title ?? 'ação da ficha').slice(0, 200);
}
