// Sonda da Etapa 0 (só na cópia de teste). Captura o que a ficha entrega ao painel de combate.
(() => {
  const combat = window.__dhCombat;
  if (!combat) { console.warn('[probe] __dhCombat ausente'); return; }
  const original = combat.panel;
  window.__probe = { renders: 0, last: null, rules: null };
  combat.panel = (React, render, rules) => {
    window.__probe.rules = rules;
    const Inner = original(React, render, rules);
    return function ProbePanel(props) {
      window.__probe.renders++;
      window.__probe.last = { p: props.p, d: props.d, c: props.c, at: Date.now() };
      return Inner(props);
    };
  };
})();
