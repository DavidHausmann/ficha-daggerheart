(() => {
  'use strict';
  if (window.__dhOwlbear) return;

  const LINK_PREFIX = 'dh3d:link:';
  const VIS_PREFIX = 'dh3d:vis:';
  const COLLAPSE_KEY = 'dh3d:bridge:collapsed';

  let activeId = '';
  let activeName = '';
  let activeLink = null;
  let online = false;
  let pairing = false;
  let message = '';
  let messageTone = '';
  let collapsed = localStorage.getItem(COLLAPSE_KEY) === '1';
  let pollTimer = 0;
  let deliveryStream = null;
  let pollLink = null;
  let seen = new Set();

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignora */
    }
  }

  function removeKey(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignora */
    }
  }

  function fromBase64Url(code) {
    const normalized = String(code || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  function parseCode(text) {
    let payload;
    try {
      payload = JSON.parse(fromBase64Url(text));
    } catch {
      throw new Error('Código inválido.');
    }
    if (!payload || payload.v !== 2) throw new Error('Código de versão incompatível.');
    for (const field of ['relay', 'control', 'roomCode', 'playerId', 'token', 'rollInbox', 'deliveryTopic']) {
      if (!payload[field]) throw new Error(`Código incompleto (${field}).`);
    }
    if (payload.expiresAt && payload.expiresAt < Date.now()) {
      throw new Error('Código expirado. Gere outro na extensão.');
    }
    return { ...payload, relay: relayBase(payload.relay) };
  }

  function randomId() {
    return `roll-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function relayBase(value) {
    const text = String(value || '').trim();
    const knownNtfy = /^(?:https?:\/\/)?ntfy\.sh\/?$/i.test(text);
    let url;
    try { url = new URL(knownNtfy ? 'https://ntfy.sh' : text); } catch {
      throw new Error('Endereço inválido. No Owlbear, use o endereço HTTPS do relé (ex.: https://ntfy.sh) e gere outro código.');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('O código precisa de um relé HTTPS. Confira o endereço no Owlbear e gere outro código.');
    }
    return url.href.replace(/\/+$/, '');
  }

  async function relayFetch(url, options) {
    if (window.fichaApp?.owlbearFetch) {
      return window.fichaApp.owlbearFetch({
        url,
        method: options?.method || 'GET',
        body: options?.body,
      });
    }
    const response = await fetch(url, options);
    return { ok: response.ok, status: response.status, text: await response.text() };
  }

  async function post(topic, payload, relay) {
    relay = relayBase(relay);
    const url = `${relay}/${encodeURIComponent(topic)}`;
    const result = await relayFetch(url, { method: 'POST', body: JSON.stringify(payload) });
    if (!result.ok) throw new Error(`Relay HTTP ${result.status}.`);
    return result;
  }

  async function poll(topic, relay, since) {
    relay = relayBase(relay);
    const url = `${relay}/${encodeURIComponent(topic)}/json?poll=1&since=${encodeURIComponent(since)}`;
    const result = await relayFetch(url, { method: 'GET' });
    if (!result.ok) throw new Error(`Relay HTTP ${result.status}.`);
    const messages = [];
    for (const line of String(result.text || '').split('\n')) {
      if (!line.trim()) continue;
      try {
        messages.push(JSON.parse(line));
      } catch {
        /* ignora */
      }
    }
    return messages;
  }

  function parseActiveId() {
    if (location.pathname === '/mestre') {
      const campaign = document.querySelector('[data-dh3d-campaign-id]');
      return campaign?.dataset.dh3dCampaignId
        ? `escudo:${campaign.dataset.dh3dCampaignId}`
        : '';
    }
    const match = location.pathname.match(/\/personagem\/([^/]+)\/ficha/);
    return match ? decodeURIComponent(match[1]) : '';
  }

  function isMasterId(id) {
    return id.startsWith('escudo:');
  }

  function loadCharacter(id) {
    if (isMasterId(id)) {
      const campaign = document.querySelector('[data-dh3d-campaign-id]');
      return Promise.resolve({ nome: campaign?.dataset.dh3dCampaignName || 'Escudo do Mestre' });
    }
    return new Promise((resolve) => {
      if (!id) {
        resolve(null);
        return;
      }
      let request;
      try {
        request = indexedDB.open('ficha-daggerheart');
      } catch {
        resolve(null);
        return;
      }
      request.onerror = () => resolve(null);
      request.onsuccess = () => {
        const db = request.result;
        try {
          if (!db.objectStoreNames.contains('personagens')) {
            db.close();
            resolve(null);
            return;
          }
          const tx = db.transaction('personagens', 'readonly');
          const get = tx.objectStore('personagens').get(id);
          get.onsuccess = () => {
            const value = get.result || null;
            db.close();
            resolve(value);
          };
          get.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      };
    });
  }

  function getLink(id) {
    return id ? readJson(LINK_PREFIX + id, null) : null;
  }

  function setLink(id, link) {
    if (id) writeJson(LINK_PREFIX + id, link);
  }

  function clearLink(id) {
    if (id) removeKey(LINK_PREFIX + id);
  }

  function getVisibility(id) {
    return localStorage.getItem(VIS_PREFIX + id) === 'private' ? 'private' : 'public';
  }

  function setVisibility(id, value) {
    if (!id) return;
    localStorage.setItem(VIS_PREFIX + id, value === 'private' ? 'private' : 'public');
  }

  function resolveExpression(expr) {
    if (typeof window.__dhNt === 'function') {
      try {
        return window.__dhNt(expr, { proficiencia: 1, patamar: 1, nivel: 1 }, false, () => 0).expressao;
      } catch {
        /* cai no fallback */
      }
    }
    return String(expr)
      .replace(/\{proficiencia\}/g, '1')
      .replace(/\{patamar\}/g, '1')
      .replace(/\{nivel\}/g, '1');
  }


  function describeDice(expression) {
    const dice = [];
    for (const match of String(expression).replace(/\s/g, '').matchAll(/([+-]?)(\d*)d(\d+)/g)) {
      const sides = Number(match[3]);
      const sign = match[1] === '-' ? -1 : 1;
      const count = Math.min(17, Number(match[2] || 1));
      for (let index = 0; index < count; index += 1) dice.push({ role: 'extra', sides, sign });
    }
    return dice;
  }

  async function responseTopic(token, rollId) {
    const input = new TextEncoder().encode('dh3d-physics-v1:' + token + ':' + rollId);
    const digest = await crypto.subtle.digest('SHA-256', input);
    const hex = Array.from(new Uint8Array(digest).slice(0, 24), (byte) => byte.toString(16).padStart(2, '0'));
    return 'dh3d-roll-' + hex.join('');
  }

  const rolling = new Set();

  async function physicalRoll(character, link, action, plan, evaluate, notify) {
    if (!plan.dice.length) return evaluate();
    if (rolling.has(character.id)) {
      notify('A rolagem anterior ainda está no mapa.');
      return null;
    }
    if (plan.dice.length > 16 || plan.dice.some(({ sides }) => ![4, 6, 8, 10, 12, 20].includes(sides))) {
      notify('A mesa aceita até 16 dados D4, D6, D8, D10, D12 ou D20 por lançamento.');
      return null;
    }
    rolling.add(character.id);
    let answerStream;
    try {
      const suffix = crypto.getRandomValues(new Uint32Array(2));
      const started = Date.now();
      const rollId = 'physics-' + started.toString(36) + '-' + Array.from(suffix, (value) => value.toString(36)).join('-');
      const topic = await responseTopic(link.linkToken, rollId);
      const request = {
        type: 'physics-request',
        v: 2,
        rollId,
        linkToken: link.linkToken,
        playerId: link.playerId,
        characterId: character.id,
        action,
        visibility: getVisibility(character.id),
        ...plan,
      };
      notify('Rolando no mapa do Owlbear…');
      const incoming = [];
      answerStream = subscribeRelay(link.relay, topic, '1m', (envelope) => incoming.push(envelope));
      if (answerStream) answerStream.onerror = () => answerStream.close();
      await post(link.rollInbox, request, link.relay);
      let nextPoll = Date.now() + (answerStream ? 3500 : 1800);
      let readError = '';
      const deadline = started + 35000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (getLink(character.id)?.linkToken !== link.linkToken) throw new Error('O vínculo da rolagem foi encerrado.');
        const messages = incoming.splice(0);
        if (!messages.length && answerStream?.readyState !== 1 && Date.now() >= nextPoll) {
          nextPoll = Date.now() + 5500;
          try {
            messages.push(...await poll(topic, link.relay, '1m'));
            readError = '';
          } catch (error) {
            readError = String(error.message || error);
            if (readError.includes('429')) nextPoll = Date.now() + 11000;
          }
        }
        for (const envelope of messages) {
          if (envelope.event !== 'message') continue;
          let result;
          try {
            result = JSON.parse(envelope.message);
          } catch {
            continue;
          }
          if (result?.type !== 'physics-result' || result.rollId !== rollId) continue;
          if (result.error) throw new Error(String(result.error));
          if (!Array.isArray(result.dice) || result.dice.length !== plan.dice.length ||
              !result.dice.every((die, index) => die && die.role === plan.dice[index].role &&
                die.sides === plan.dice[index].sides && die.sign === plan.dice[index].sign &&
                Number.isInteger(die.face) && die.face >= 1 && die.face <= die.sides)) continue;
          let index = 0;
          // Feed the physical faces back through the Ficha's existing rules and log format.
          const resolved = evaluate(() => {
            const die = result.dice[index++];
            if (!die) throw new Error('A mesa devolveu menos dados que a Ficha esperava.');
            return (die.face - 0.5) / die.sides;
          });
          if (index !== plan.dice.length || resolved.total !== result.total) {
            throw new Error('A Ficha e a mesa divergiram no cálculo da rolagem.');
          }
          return { ...resolved, atorOwlbearId: rollId };
        }
      }
      throw new Error(readError ? 'Falha ao consultar o relé (' + readError + ').' : 'O relé recebeu o pedido, mas a mesa não devolveu as faces. Confira se a sala do mestre está aberta.');
    } catch (error) {
      notify(error.message || 'Falha ao receber a rolagem do Owlbear.');
      return null;
    } finally {
      answerStream?.close();
      rolling.delete(character.id);
    }
  }

  function rollDuality(R, character, evaluate, notify) {
    const link = getLink(character.id);
    if (!link) return evaluate();
    const dice = [
      { role: 'hope', sides: 12, sign: 1 }, { role: 'fear', sides: 12, sign: 1 },
      ...(R.dados || []).flatMap((expression) => describeDice(resolveExpression(expression))),
    ];
    return physicalRoll(character, link, R.nome || 'Teste', { dice, modifier: R.total, pick: 'sum' }, evaluate, notify);
  }

  function rollWeapon(character, evaluate, notify) {
    const link = getLink(character.id);
    if (!link) return evaluate();
    const sample = evaluate(() => 0);
    const dice = describeDice(sample.expressao);
    return physicalRoll(character, link, character.action || 'Dano', { dice, modifier: sample.bonus, pick: 'sum' }, evaluate, notify);
  }

  function rollMaster(action, advantage, evaluate, notify) {
    const id = parseActiveId();
    const link = isMasterId(id) ? getLink(id) : null;
    if (!link) return evaluate();
    const sample = evaluate(() => 0);
    const pick = advantage > 0 ? 'max' : advantage < 0 ? 'min' : 'sum';
    const dice = sample.dice ? sample.dice.map(({ role, sides, sign }) => ({ role, sides, sign })) :
      Array.from({ length: pick === 'sum' ? 1 : 2 }, () => ({ role: 'gm', sides: 20, sign: 1 }));
    const base = sample.dice ? dice.reduce((sum, die) => sum + die.sign, 0) : 1;
    return physicalRoll({ id }, link, action, { dice, modifier: sample.total - base, pick }, evaluate, notify);
  }

  function subscribeRelay(relay, topic, since, receive) {
    if (typeof EventSource !== 'function') return null;
    let stream;
    try {
      stream = new EventSource(relayBase(relay) + '/' + encodeURIComponent(topic) + '/sse?since=' + encodeURIComponent(since));
    } catch {
      return null;
    }
    stream.onmessage = ({ data }) => {
      let envelope;
      try { envelope = JSON.parse(data); } catch { return; }
      if (envelope?.event === 'message') receive(envelope);
    };
    return stream;
  }

  function stopPolling() {
    deliveryStream?.close();
    deliveryStream = null;
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = 0;
    pollLink = null;
  }

  function handleDelivery(payload, current) {
    if (pairing && payload?.type === 'pair-confirmed' && payload.link) {
      const link = { ...payload.link, relay: current.relay };
      if (
        pollLink !== current ||
        activeId !== current.characterId ||
        link.characterId !== current.characterId ||
        link.playerId !== current.playerId ||
        link.roomCode !== current.roomCode ||
        link.deliveryTopic !== current.deliveryTopic ||
        link.rollInbox !== current.rollInbox ||
        typeof link.linkToken !== 'string' || !link.linkToken ||
        link.role !== current.role
      ) return;
      setLink(current.characterId, link);
      activeLink = link;
      online = true;
      pairing = false;
      message = 'Ficha vinculada.';
      messageTone = 'ok';
      return;
    }
    if (payload?.type === 'link-revoked') {
      if (activeLink?.characterId === payload.characterId) {
        clearLink(activeId);
        activeLink = null;
        stopPolling();
        online = false;
        message = 'Vínculo revogado. Gere um novo código.';
        messageTone = 'bad';
      }
    }
  }

  function startPolling(link) {
    stopPolling();
    if (!link?.deliveryTopic) return;
    pollLink = link;
    seen = new Set();
    online = false;
    render();

    const receive = (envelope) => {
      if (pollLink !== link || envelope.event !== 'message' || typeof envelope.message !== 'string') return;
      if (envelope.id && seen.has(envelope.id)) return;
      if (envelope.id) {
        seen.add(envelope.id);
        if (seen.size > 300) seen.delete(seen.values().next().value);
      }
      let payload;
      try { payload = JSON.parse(envelope.message); } catch { return; }
      handleDelivery(payload, link);
      render();
    };
    const fallback = async () => {
      if (pollLink !== link) return;
      try {
        const messages = await poll(link.deliveryTopic, link.relay, '10m');
        if (pollLink !== link) return;
        online = true;
        for (const envelope of messages) receive(envelope);
      } catch {
        if (pollLink === link) online = false;
      } finally {
        if (pollLink === link) {
          render();
          pollTimer = setTimeout(fallback, pairing ? 4000 : 25000);
        }
      }
    };
    const stream = subscribeRelay(link.relay, link.deliveryTopic, '10m', receive);
    if (!stream) {
      void fallback();
      return;
    }
    deliveryStream = stream;
    stream.onopen = () => {
      if (pollLink !== link) return;
      online = true;
      render();
    };
    stream.onerror = () => {
      if (pollLink !== link || deliveryStream !== stream) return;
      stream.close();
      deliveryStream = null;
      online = false;
      render();
      void fallback();
    };
  }

  async function pair() {
    if (pairing || activeLink) return;
    if (!activeId) {
      message = 'Abra um personagem antes de vincular.';
      messageTone = 'bad';
      render();
      return;
    }
    const id = activeId;
    const expectedRole = isMasterId(id) ? 'gm' : 'player';
    let code;
    try {
      code = parseCode(codeInput.value);
      if ((code.role === 'gm' ? 'gm' : 'player') !== expectedRole) {
        throw new Error(expectedRole === 'gm'
          ? 'Use o código de Conectar Escudo do Mestre.'
          : 'Abra o Escudo do Mestre para usar esse código.');
      }
    } catch (error) {
      message = error.message;
      messageTone = 'bad';
      render();
      return;
    }

    stopPolling();
    const pendingLink = {
      relay: code.relay,
      roomCode: code.roomCode,
      playerId: code.playerId,
      playerName: code.playerName,
      characterId: id,
      role: expectedRole,
      rollInbox: code.rollInbox,
      deliveryTopic: code.deliveryTopic,
      linkToken: '',
    };
    pollLink = pendingLink;
    pairing = true;
    online = false;
    message = 'Enviando o código ao relé.';
    messageTone = 'busy';
    render();

    const current = () => pollLink === pendingLink && activeId === id;
    let timeout;
    let phase = 'O relé demorou a responder ao envio.';
    const confirmation = async () => {
      const character = await loadCharacter(id);
      if (!current()) return;
      await post(code.control, {
        type: 'pair-claim',
        v: 2,
        token: code.token,
        playerId: code.playerId,
        playerName: code.playerName,
        characterId: id,
        characterName: character?.nome || activeName || 'Personagem',
        rollInbox: code.rollInbox,
        deliveryTopic: code.deliveryTopic,
        timestamp: Date.now(),
      }, pendingLink.relay);
      if (!current()) return;
      phase = 'O código chegou ao relé, mas a mesa não confirmou. Confira se a sala do mestre está aberta e gere outro código.';
      message = 'Código enviado. Aguardando confirmação do Owlbear.';
      render();
      let interval = 1800;
      // The HTTPS check can see the cached confirmation even if an event stream opens silently.
      while (current() && pairing) {
        const envelopes = await poll(pendingLink.deliveryTopic, pendingLink.relay, '10m');
        if (!current()) return;
        online = true;
        for (const envelope of envelopes) {
          if (envelope.event !== 'message' || typeof envelope.message !== 'string') continue;
          let payload;
          try { payload = JSON.parse(envelope.message); } catch { continue; }
          handleDelivery(payload, pendingLink);
          if (!pairing) return;
        }
        render();
        await new Promise((resolve) => setTimeout(resolve, interval));
        interval = Math.min(5000, interval + 1000);
      }
    };

    try {
      await Promise.race([
        confirmation(),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(phase)), 20000); }),
      ]);
      if (current() && activeLink) startPolling(activeLink);
    } catch (error) {
      if (!current()) return;
      const detail = String(error?.message || error);
      message = detail.includes('HTTP 429')
        ? 'O relé atingiu o limite de pedidos (HTTP 429). Aguarde um pouco e tente novamente.'
        : detail;
      messageTone = 'bad';
      online = false;
      pairing = false;
      stopPolling();
      render();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function reconnect() {
    if (!activeLink) return;
    message = 'Reconectando…';
    messageTone = 'busy';
    startPolling(activeLink);
  }

  async function unlink() {
    if (!activeLink) return;
    try {
      await post(
        activeLink.rollInbox,
        {
          type: 'link-revoke',
          v: 2,
          linkToken: activeLink.linkToken,
          playerId: activeLink.playerId,
          characterId: activeLink.characterId,
          timestamp: Date.now(),
        },
        activeLink.relay
      );
    } catch {
      /* segue local */
    }
    clearLink(activeId);
    activeLink = null;
    stopPolling();
    online = false;
    message = 'Ficha desvinculada.';
    messageTone = 'ok';
    render();
  }

  let host;
  let codeInput;
  let pairButton;
  let statusLine;
  let characterLine;
  let linkWrap;
  let codeWrap;
  let visibilitySelect;
  let reconnectButton;
  let unlinkButton;
  let messageLine;
  let body;
  let dot;

  function render() {
    if (!host) return;
    const hasCharacter = Boolean(activeId);
    const hasLink = Boolean(activeLink);
    characterLine.textContent = hasCharacter
      ? `${isMasterId(activeId) ? 'Escudo do Mestre' : 'Personagem'}: ${activeName || activeId}`
      : 'Abra uma ficha ou o Escudo do Mestre para vincular.';
    codeWrap.style.display = hasCharacter && !hasLink ? 'grid' : 'none';
    linkWrap.style.display = hasLink ? 'grid' : 'none';
    pairButton.disabled = pairing || !hasCharacter;
    pairButton.textContent = pairing ? 'Pareando…' : 'Vincular';
    if (hasLink) {
      statusLine.textContent = `Sala ${activeLink.roomCode} · Vinculado · ${online ? 'Online' : 'Offline'}`;
      statusLine.style.color = online ? '#4fbf8f' : '#ef8a92';
      visibilitySelect.value = getVisibility(activeId);
    } else {
      statusLine.textContent = online ? 'Relay conectado.' : 'Relay offline.';
      statusLine.style.color = online ? '#c9a15a' : '#9a958c';
    }
    messageLine.textContent = message;
    messageLine.style.color =
      messageTone === 'bad' ? '#ef8a92' : messageTone === 'ok' ? '#4fbf8f' : '#c9a15a';
    dot.style.background = hasLink ? (online ? '#4fbf8f' : '#ef8a92') : online ? '#c9a15a' : '#6b6b72';
    body.style.display = collapsed ? 'none' : 'grid';
  }

  function refreshActive() {
    const id = parseActiveId();
    if (id === activeId) {
      if (isMasterId(id)) {
        const name = document.querySelector('[data-dh3d-campaign-id]')?.dataset.dh3dCampaignName;
        if (name !== activeName) {
          activeName = name || '';
          render();
        }
      }
      return;
    }
    activeId = id;
    activeName = '';
    activeLink = id ? getLink(id) : null;
    if (!id) {
      stopPolling();
      online = false;
      pairing = false;
      render();
      return;
    }
    loadCharacter(id).then((character) => {
      if (activeId !== id) return;
      activeName = character?.nome || '';
      render();
    });
    if (activeLink) startPolling(activeLink);
    else {
      stopPolling();
      online = false;
    }
    pairing = false;
    render();
  }

  function boot() {
    if (document.getElementById('dh3d-bridge')) return;
    host = document.createElement('div');
    host.id = 'dh3d-bridge';
    host.innerHTML = `
      <style>
        #dh3d-bridge {
          position: fixed;
          right: 16px;
          bottom: 16px;
          z-index: 2147483647;
          width: 300px;
          max-width: calc(100vw - 32px);
          border-radius: 12px;
          border: 1px solid #2b2b35;
          background: #17171d;
          color: #efe9dd;
          box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
          font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
          font-size: 12px;
          line-height: 1.4;
        }
        #dh3d-bridge * { box-sizing: border-box; }
        #dh3d-bridge button {
          font: inherit;
          cursor: pointer;
          border-radius: 8px;
          border: 1px solid #2b2b35;
          background: #1f1f27;
          color: #efe9dd;
          padding: 7px 10px;
        }
        #dh3d-bridge button:hover { border-color: #c9a15a; }
        #dh3d-bridge button:disabled { opacity: 0.55; cursor: default; }
        #dh3d-toggle {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 8px;
          border: 0 !important;
          border-radius: 12px 12px 0 0 !important;
          background: #101014 !important;
          padding: 9px 12px !important;
          text-align: left;
          font-weight: 700;
          letter-spacing: 0.02em;
        }
        #dh3d-dot {
          width: 9px;
          height: 9px;
          border-radius: 999px;
          background: #6b6b72;
          margin-left: auto;
          box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.05);
        }
        #dh3d-body {
          display: grid;
          gap: 8px;
          padding: 12px;
        }
        #dh3d-character { color: #9a958c; }
        #dh3d-code-wrap { display: grid; gap: 6px; }
        #dh3d-code {
          width: 100%;
          min-height: 64px;
          resize: vertical;
          border-radius: 8px;
          border: 1px solid #2b2b35;
          background: #0b0b0f;
          color: #efe9dd;
          padding: 8px;
          font-family: ui-monospace, Consolas, monospace;
          font-size: 10px;
          line-height: 1.4;
          word-break: break-all;
        }
        #dh3d-link-wrap { display: grid; gap: 6px; }
        #dh3d-status { font-weight: 700; }
        #dh3d-bridge select {
          width: 100%;
          font: inherit;
          border-radius: 8px;
          border: 1px solid #2b2b35;
          background: #0b0b0f;
          color: #efe9dd;
          padding: 7px 8px;
        }
        #dh3d-message { min-height: 16px; color: #c9a15a; }
        #dh3d-row { display: flex; gap: 6px; }
        #dh3d-row button { flex: 1; }
      </style>
      <button id="dh3d-toggle" type="button"><span>Owlbear 3D</span><span id="dh3d-dot"></span></button>
      <div id="dh3d-body">
        <div id="dh3d-character"></div>
        <div id="dh3d-code-wrap">
          <textarea id="dh3d-code" placeholder="Cole aqui o código gerado na extensão do Owlbear"></textarea>
          <button id="dh3d-pair" type="button">Vincular</button>
        </div>
        <div id="dh3d-link-wrap">
          <div id="dh3d-status"></div>
          <label>Visibilidade
            <select id="dh3d-visibility">
              <option value="public">Pública</option>
              <option value="private">Privada</option>
            </select>
          </label>
          <div id="dh3d-row">
            <button id="dh3d-reconnect" type="button">Tentar reconectar</button>
            <button id="dh3d-unlink" type="button">Desvincular</button>
          </div>
        </div>
        <div id="dh3d-message"></div>
      </div>
    `;
    document.body.append(host);

    codeInput = host.querySelector('#dh3d-code');
    pairButton = host.querySelector('#dh3d-pair');
    statusLine = host.querySelector('#dh3d-status');
    characterLine = host.querySelector('#dh3d-character');
    linkWrap = host.querySelector('#dh3d-link-wrap');
    codeWrap = host.querySelector('#dh3d-code-wrap');
    visibilitySelect = host.querySelector('#dh3d-visibility');
    reconnectButton = host.querySelector('#dh3d-reconnect');
    unlinkButton = host.querySelector('#dh3d-unlink');
    messageLine = host.querySelector('#dh3d-message');
    body = host.querySelector('#dh3d-body');
    dot = host.querySelector('#dh3d-dot');

    host.querySelector('#dh3d-toggle').addEventListener('click', () => {
      collapsed = !collapsed;
      localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
      render();
    });
    pairButton.addEventListener('click', pair);
    reconnectButton.addEventListener('click', reconnect);
    unlinkButton.addEventListener('click', unlink);
    visibilitySelect.addEventListener('change', () => {
      setVisibility(activeId, visibilitySelect.value);
      message = visibilitySelect.value === 'private' ? 'Rolagens privadas.' : 'Rolagens públicas.';
      messageTone = 'ok';
      render();
    });

    refreshActive();
    setInterval(refreshActive, 500);
  }

  window.__dhOwlbear = {
    version: 2,
    rollDuality,
    rollWeapon,
    rollMaster,
    getLink,
    getVisibility,
    setVisibility,
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
