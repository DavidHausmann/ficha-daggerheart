(() => {
  'use strict';

  const SPELLS = {
    'vicious-entangle': { expression: '1d8+1', damageType: 'físico', damageCost: 0 },
    'conjure-swarm': { expression: '2d8+3', damageType: 'mágico', damageCost: 1, mode: 'Vaga-lumes de Fogo' },
  };
  const TRAITS = {
    agilidade: 'Agilidade', forca: 'Força', acuidade: 'Acuidade',
    instinto: 'Instinto', presenca: 'Presença', conhecimento: 'Conhecimento',
  };

  function profiles(character, stats, catalog, rules) {
    if (stats.formaBestial) {
      const shape = stats.formaBestial;
      if (!shape.ataque || !shape.ataqueCalc) return [];
      return [{
        id: 'shape:' + shape.forma.id, name: shape.nome, trait: shape.ataque.traco,
        attack: shape.ataqueCalc, dice: stats.testes.ataque.dados,
        expression: shape.dano.replace(/\s+(?:fís|mág)$/u, ''),
        damageType: shape.ataque.tipo === 'fisico' ? 'físico' : 'mágico', damageCost: 0,
      }];
    }
    const weapons = [stats.primaria, stats.secundaria].filter(Boolean).map((weapon, index) => ({
      id: 'weapon:' + (weapon.item.id || index),
      name: weapon.arma.nome, trait: weapon.arma.traco, attack: weapon.ataque, dice: weapon.dadosAtaque,
      expression: weapon.dano.replace(/\s+(?:fís|mág)$/u, ''),
      damageType: weapon.arma.dano.tipo === 'fisico' ? 'físico' : 'mágico', damageCost: 0,
      unavailable: weapon.arma.dano.tipo === 'magico' && !stats.tracoConjuracao
        ? 'Esta arma exige um traço de Conjuração.' : '',
    }));
    if (!stats.tracoConjuracao) return weapons;
    const spells = character.cartas
      .filter((card) => card.local === 'ativas' && (card.deNivel ?? 0) <= character.nivel && SPELLS[card.cartaId])
      .flatMap((card) => {
        const definition = catalog.cartas.find((item) => item.id === card.cartaId);
        if (!definition) return [];
        const spell = SPELLS[card.cartaId];
        const attack = rules.prepareSpell(stats);
        return [{
          ...spell, id: 'card:' + card.id, cardId: card.cartaId, spell: true,
          name: (card.nomePersonalizado || definition.nome) + (spell.mode ? ' · ' + spell.mode : ''),
          trait: stats.tracoConjuracao, attack, dice: attack.dados,
        }];
      });
    return [...weapons, ...spells];
  }

  function hopeFeatures(stats, character, catalog) {
    const knownAttacks = new Set(character.cartas.filter((card) => SPELLS[card.cartaId]).map((card) => card.id));
    const seen = new Set();
    return stats.habilidades.flatMap(({ habilidade, origem, oculta }) => {
      if (!habilidade || oculta || seen.has(habilidade.id) || knownAttacks.has(habilidade.id) ||
          habilidade.id === 'druida-esperanca' || origem.includes('(Cofre)')) return [];
      if (stats.formaBestial && origem === 'Carta de domínio') {
        const card = character.cartas.find((item) => item.id === habilidade.id);
        if (catalog.cartas.find((item) => item.id === card?.cartaId)?.tipo === 'magia') return [];
      }
      const costs = (habilidade.efeitos ?? []).flatMap((effect) =>
        effect.tipo === 'custo' && effect.recurso === 'esperanca' && effect.quantidade > 0 ? [effect.quantidade] : []);
      if (!costs.length) return [];
      seen.add(habilidade.id);
      return [{ id: habilidade.id, name: habilidade.nome, costs: [...new Set(costs)] }];
    });
  }

  function spendHope(character, stats, amount, rules) {
    if (!Number.isSafeInteger(amount) || amount < 0 || character.estado.esperanca < amount) {
      throw new Error('Esperança insuficiente ou custo inválido.');
    }
    rules.setResource(character, stats, 'esperanca', character.estado.esperanca - amount);
  }

  function logEntry(character, record) {
    const history = character.registroCombateOwlbear ?? [];
    if (history.some((item) => item.id === record.id)) return;
    character.registroCombateOwlbear = [{ ...record, at: new Date().toISOString() }, ...history].slice(0, 30);
  }

  function outcome(result, difficulty) {
    if (result.resultado === 'critico') return 'hit';
    if (difficulty === null) return 'pending';
    return result.total >= difficulty ? 'hit' : 'miss';
  }

  function criticalBonus(expression) {
    return Array.from(expression.matchAll(/([+-]?)(\d*)d(\d+)/gi), ([, sign, count, sides]) =>
      Number(count || 1) * (sign === '-' ? -1 : Number(sides))).reduce((sum, value) => sum + value, 0);
  }

  function labelWithNote(title, note) {
    const clean = note.trim().replace(/\s+/g, ' ');
    return clean ? title + ' · ' + clean.slice(0, Math.max(0, 116 - title.length)) : title;
  }

  function prepareAttack(character, stats, catalog, rules, input) {
    const profile = profiles(character, stats, catalog, rules).find((item) => item.id === input.profileId);
    if (!profile || profile.unavailable) throw new Error(profile?.unavailable || 'Selecione uma arma ou carta disponível.');
    const experience = input.experienceId ? stats.experiencias.find((item) => item.id === input.experienceId) : null;
    if (input.experienceId && !experience) throw new Error('A Experiência escolhida não está disponível.');
    const feature = input.featureId ? hopeFeatures(stats, character, catalog).find((item) => item.id === input.featureId) : null;
    const featureCost = input.featureCost;
    if (input.featureId && (!feature?.costs.includes(featureCost) || !input.confirmFeature)) {
      throw new Error('Confirme com o mestre a habilidade e o gasto de Esperança.');
    }
    const cost = Number(Boolean(experience)) + (feature ? featureCost : 0);
    if (cost > character.estado.esperanca) throw new Error('Esperança insuficiente para esta ação.');
    const difficulty = input.difficulty === '' ? null : Number(input.difficulty);
    if (difficulty !== null && (!Number.isSafeInteger(difficulty) || difficulty < 1)) {
      throw new Error('A Dificuldade deve ser um número inteiro a partir de 1.');
    }
    const dice = [...(profile.dice ?? [])];
    if (input.advantage === 'yes') dice.push('1d6');
    if (input.advantage === 'no') dice.push('-1d6');
    return {
      profile, experience, feature, cost, difficulty, dice,
      modifier: profile.attack.total + (experience?.total.total ?? 0),
      description: input.description.trim().slice(0, 100),
    };
  }

  function actor(character) { return { id: character.id, name: character.nome }; }

  async function resolveAttack({ character, stats, catalog, rules, bridge, change, notify }, input) {
    const prep = prepareAttack(character, stats, catalog, rules, input);
    const title = labelWithNote('Ataque: ' + prep.profile.name, prep.description);
    const result = await bridge.rollDuality({ nome: title, total: prep.modifier, dados: prep.dice },
      actor(character), (rng) => rules.rollAction(prep.modifier, prep.dice, rng), notify);
    if (!result) return null;
    const id = result.atorOwlbearId || crypto.randomUUID();
    const record = {
      id, kind: 'attack', title, result, status: outcome(result, prep.difficulty), difficulty: prep.difficulty,
      profile: prep.profile, experience: prep.experience?.nome, feature: prep.feature?.name, hopeSpent: prep.cost,
      description: prep.description, destination: result.atorOwlbearId ? 'Owlbear' : 'Ficha',
    };
    await change((current, fresh) => {
      if (current.registroCombateOwlbear?.some((item) => item.id === id)) return;
      spendHope(current, fresh, prep.cost, rules);
      const before = current.estado.esperanca;
      const stress = current.estado.estresseMarcado;
      if (result.resultado !== 'medo') rules.setResource(current, fresh, 'esperanca', before + 1);
      if (result.resultado === 'critico') rules.setResource(current, fresh, 'estresse', stress - 1);
      record.hopeGained = current.estado.esperanca - before;
      record.stressCleared = stress - current.estado.estresseMarcado;
      logEntry(current, record);
    });
    return record;
  }

  async function resolveDamage({ character, rules, bridge, change, notify }, attack, extraTarget) {
    const live = character.registroCombateOwlbear?.find((item) => item.id === attack.id);
    if (!live || live.status !== 'hit' || live.damageId) throw new Error('Confirme um acerto que ainda não teve dano rolado.');
    const { profile } = live;
    const cost = profile.damageCost + (extraTarget ? 1 : 0);
    if (cost > character.estado.esperanca) throw new Error('Esperança insuficiente para esse efeito.');
    const critical = live.result.resultado === 'critico' ? criticalBonus(profile.expression) : 0;
    const expression = profile.expression + (critical ? (critical < 0 ? '' : '+') + critical : '');
    const title = labelWithNote('Dano ' + profile.damageType + ': ' + profile.name, live.description);
    const result = await bridge.rollWeapon({ ...actor(character), action: title },
      (rng) => rules.rollDamage(expression, rng), notify);
    if (!result) return null;
    const id = result.atorOwlbearId || crypto.randomUUID();
    const record = {
      id, kind: 'damage', title, parentId: live.id, total: result.total, faces: result.dados,
      expression, hopeSpent: cost, extraTarget,
      destination: result.atorOwlbearId ? 'Owlbear' : 'Ficha',
    };
    await change((current, fresh) => {
      if (current.registroCombateOwlbear?.some((item) => item.id === id)) return;
      const original = current.registroCombateOwlbear?.find((item) => item.id === live.id);
      if (original?.status !== 'hit' || original.damageId) throw new Error('Este ataque já foi resolvido.');
      spendHope(current, fresh, cost, rules);
      original.damageId = id;
      logEntry(current, record);
    });
    return record;
  }

  function summary(entry) {
    const cost = entry.hopeSpent ? ' · −' + entry.hopeSpent + ' Esperança' : '';
    if (entry.kind === 'damage') {
      return entry.expression + ' = ' + entry.total + cost +
        (entry.extraTarget ? ' · imobilização extra a aplicar' : '');
    }
    if (entry.kind === 'shape') return entry.description;
    const { result } = entry;
    const label = result.resultado === 'critico' ? 'crítico' : 'com ' + (result.resultado === 'medo' ? 'Medo' : 'Esperança');
    return result.total + ' ' + label + cost + (entry.hopeGained ? ' · +' + entry.hopeGained + ' Esperança' : '') +
      (entry.stressCleared ? ' · limpou 1 Estresse' : '');
  }

  function panel(React, render, rules) {
    const h = render.jsx;
    const many = render.jsxs;
    const field = (label, control) => many('label', { children: [h('span', { children: label }), control] });
    const option = (value, name, disabled) => h('option', { value, disabled, children: name }, value);
    const button = (text, handler, disabled, accent = false) => h('button', {
      type: 'button', className: 'btn ' + (accent ? 'btn-primario' : 'btn-claro'),
      onClick: handler, disabled, children: text,
    });
    return function PainelCombate(props) {
      const { p: character, d: stats, c: catalog, alterarCombate, avisar } = props;
      const [draft, setDraft] = React.useState({
        profileId: '', experienceId: '', featureId: '', featureCost: 0, confirmFeature: false,
        advantage: '', description: '', difficulty: '',
      });
      const [status, setStatus] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const busyRef = React.useRef(false);
      const [shapeOpen, setShapeOpen] = React.useState(false);
      const [extraTarget, setExtraTarget] = React.useState(false);
      const weapons = profiles(character, stats, catalog, rules);
      const available = weapons.find((item) => item.id === draft.profileId && !item.unavailable) ||
        weapons.find((item) => !item.unavailable);
      const availableFeatures = hopeFeatures(stats, character, catalog);
      const feature = availableFeatures.find((item) => item.id === draft.featureId);
      const choices = { ...draft, profileId: available?.id || '', featureId: feature?.id || '' };
      const history = character.registroCombateOwlbear ?? [];
      const latest = history.find((item) => item.kind === 'attack');
      const damage = latest?.damageId ? history.find((item) => item.id === latest.damageId) : null;
      const bridge = window.__dhOwlbear;
      const context = { character, stats, catalog, rules, bridge, change: alterarCombate, notify: setStatus };
      let preview;
      try { preview = prepareAttack(character, stats, catalog, rules, choices); } catch {}
      const set = (key) => (event) => { const value = event.target.value; setDraft((old) => ({ ...old, [key]: value })); };
      const select = (value, handler, options) => h('select', {
        className: 'campo', value, onChange: handler, disabled: busy, children: options,
      });
      const run = async (callback) => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setStatus('');
        try { await callback(); } catch (error) { setStatus(error.message || 'Falha ao concluir a ação.'); }
        finally { busyRef.current = false; setBusy(false); }
      };
      const roll = () => run(async () => {
        const record = await resolveAttack(context, choices);
        if (!record) return;
        setExtraTarget(false);
        setDraft((old) => ({ ...old, experienceId: '', featureId: '', featureCost: 0, confirmFeature: false }));
        setStatus(record.destination + ' · ' + summary(record));
      });
      const mark = (hit) => run(async () => {
        await alterarCombate((current) => {
          const record = current.registroCombateOwlbear?.find((item) => item.id === latest.id);
          if (record?.status === 'pending') record.status = hit ? 'hit' : 'miss';
        });
      });
      const rollDamage = () => run(async () => {
        const record = await resolveDamage(context, latest, latest.profile.cardId === 'vicious-entangle' && extraTarget);
        if (record) setStatus(record.destination + ' · ' + summary(record));
      });
      const beast = stats.habilidades.some(({ habilidade }) => habilidade?.id === 'druida-forma-bestial');
      const changeShape = (shape, method) => run(async () => {
        let changed;
        await alterarCombate((current, fresh) => {
          const previousHope = current.estado.esperanca;
          const previousStress = current.estado.estresseMarcado;
          const selected = rules.describeShape(catalog, shape);
          if (!selected || selected.pendente) throw new Error(selected?.pendente || 'Escolha uma forma válida.');
          if (method.evolucao && !fresh.habilidades.some(({ habilidade }) => habilidade?.id === 'druida-esperanca')) {
            throw new Error('A habilidade Evolução não está disponível.');
          }
          const extra = selected.forma.hibrida?.estresseExtra ?? 0;
          const stressCost = method.gratis ? 0 : extra + (method.evolucao ? 0 : 1);
          if (previousStress + stressCost > fresh.estresseMax.total) throw new Error('Estresse insuficiente para entrar na forma.');
          const error = rules.changeShape(current, catalog, fresh, shape, method);
          if (error) throw new Error(error);
          changed = 'Entrou em ' + selected.nome + (stressCost ? ' · marcou ' + stressCost + ' Estresse' : '') +
            (previousHope !== current.estado.esperanca ? ' · gastou ' + (previousHope - current.estado.esperanca) + ' Esperança' : '');
          logEntry(current, { id: crypto.randomUUID(), kind: 'shape', title: 'Forma Bestial', description: changed, destination: 'Ficha' });
        });
        setShapeOpen(false);
        setStatus(changed);
        avisar(changed);
      });

      return many('div', { className: 'dh-combate', children: [
        many('details', { open: undefined, children: [
          h('summary', { children: '⚔ Preparar ataque' }),
          many('div', { className: 'dh-combate-grid', children: [
            field('Arma, forma ou carta', select(available?.id || '', set('profileId'),
              weapons.length ? weapons.map((item) => option(item.id, item.name + (item.unavailable ? ' · exige Conjuração' : ''), !!item.unavailable))
                : [option('', 'Sem ataque disponível')])),
            field('Experiência', select(draft.experienceId, set('experienceId'), [
              option('', 'Nenhuma'),
              ...stats.experiencias.map((item) => option(item.id, item.nome + ' (' + (item.total.total >= 0 ? '+' : '') +
                item.total.total + ' · 1 Esperança)')),
            ])),
            availableFeatures.length > 0 && field('Habilidade de Esperança', select(feature?.id || '', (event) => {
              const value = event.target.value;
              const current = availableFeatures.find((item) => item.id === value);
              setDraft((old) => ({ ...old, featureId: value, featureCost: current?.costs[0] ?? 0, confirmFeature: false }));
            }, [option('', 'Nenhuma'), ...availableFeatures.map((item) => option(item.id, item.name))])),
            feature && field('Gasto da habilidade', select(draft.featureCost, (event) => {
              const value = Number(event.target.value);
              setDraft((old) => ({ ...old, featureCost: value, confirmFeature: false }));
            }, feature.costs.map((cost) => option(cost, cost + ' Esperança')))),
            field('Vantagem', select(draft.advantage, set('advantage'),
              [option('', 'Normal'), option('yes', 'Vantagem (+1d6)'), option('no', 'Desvantagem (−1d6)')])),
            field('Dificuldade (opcional)', h('input', {
              className: 'campo', type: 'number', min: 1, step: 1, disabled: busy,
              value: draft.difficulty, onChange: set('difficulty'),
            })),
            field('Descrição (opcional)', h('input', {
              className: 'campo', disabled: busy, maxLength: 100, placeholder: 'Ex.: de cima da árvore',
              value: draft.description, onChange: set('description'),
            })),
          ] }),
          feature && many('label', { className: 'dh-combate-check', children: [
            h('input', { type: 'checkbox', checked: draft.confirmFeature, disabled: busy, onChange: (event) => {
              const checked = event.target.checked;
              setDraft((old) => ({ ...old, confirmFeature: checked }));
            } }),
            'Confirmo o gasto com o mestre. O efeito da habilidade é aplicado à parte.',
          ] }),
          available && h('p', { className: 'dica', children:
            (TRAITS[available.trait] || 'Traço da Ficha') + ' · Ataque ' +
            (preview?.modifier ?? available.attack.total) + ' · Dano ' + available.expression +
            ' ' + available.damageType + (preview?.cost ? ' · Custo do ataque: ' + preview.cost + ' Esperança' : '') }),
          many('div', { className: 'dh-combate-botoes', children: [
            button('Rolar ataque', roll, busy || !available, true),
            beast && button(stats.formaBestial ? 'Trocar Forma Bestial' : 'Entrar em Forma Bestial',
              () => setShapeOpen(true), busy),
            stats.formaBestial && button('Sair da forma', () => run(async () => {
              await alterarCombate((current) => {
                const from = current.estado.formaBestial;
                if (!from) return;
                const name = rules.describeShape(catalog, from)?.nome || 'Forma Bestial';
                rules.leaveShape(current);
                logEntry(current, { id: crypto.randomUUID(), kind: 'shape', title: 'Saiu de ' + name,
                  description: 'Forma encerrada', destination: 'Ficha' });
              });
              setStatus('Forma encerrada.');
            }), busy),
          ] }),
          h('small', { children: bridge.getLink(character.id)?.rcId ? 'Mesa vinculada · a ficha rola e envia o resultado à mesa' : bridge.getLink(character.id) ? 'Owlbear vinculado · as faces voltam da mesa'
            : 'Sem vínculo com o Owlbear · rolagem local' }),
          h('p', { className: 'dh-combate-status', role: 'status', children: busy && !status ? 'Processando…' : status }),
          latest && many('div', { className: 'dh-combate-resultado', children: [
            h('strong', { children: latest.title }),
            h('p', { children: summary(latest) + ' · ' + (latest.status === 'hit' ? 'Acerto' :
              latest.status === 'miss' ? 'Falha' : 'Aguardando o mestre confirmar o acerto') }),
            latest.status === 'pending' && many('div', { className: 'dh-combate-botoes', children: [
              button('Confirmar acerto', () => mark(true), busy), button('Confirmar falha', () => mark(false), busy),
            ] }),
            latest.status === 'hit' && !damage && many('div', { children: [
              latest.profile.cardId === 'vicious-entangle' && many('label', { className: 'dh-combate-check', children: [
                h('input', { type: 'checkbox', checked: extraTarget, disabled: busy,
                  onChange: (event) => setExtraTarget(event.target.checked) }),
                'Imobilizar outro alvo elegível (+1 Esperança)',
              ] }),
              button('Rolar dano' + (latest.profile.damageCost ? ' · ' + latest.profile.damageCost + ' Esperança' : ''),
                rollDamage, busy, true),
            ] }),
            damage && h('p', { children: damage.title + ' · ' + summary(damage) }),
          ] }),
        ] }),
        history.length > 0 && many('details', { children: [
          h('summary', { children: 'Histórico de combate da Ficha' }),
          h('ul', { children: history.map((entry) => many('li', { children: [
            h('strong', { children: entry.title }), ' · ' + summary(entry),
          ] }, entry.id)) }),
        ] }),
        shapeOpen && h(rules.shapePicker, { ...props, fechar: () => setShapeOpen(false), aoConfirmar: changeShape }),
      ] });
    };
  }

  window.__dhCombat = { panel, profiles, prepareAttack, resolveAttack, resolveDamage };
})();
