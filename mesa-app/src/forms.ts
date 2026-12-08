// Mantém aria-invalid em sincronia com :user-invalid (o CSS mostra o erro só depois da interação).
// Cada campo aponta para a mensagem de erro em data-error; o id entra no aria-describedby só enquanto o erro aparece.
function sync(el: Element) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return;
  let invalid = false;
  try { invalid = el.matches(':user-invalid'); } catch { invalid = !el.validity.valid && el.dataset.touched === '1'; }
  el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((id) => id && id !== errorId);
  if (invalid) ids.push(errorId);
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' ')); else el.removeAttribute('aria-describedby');
}

export function installAriaValidation() {
  for (const type of ['input', 'change', 'blur', 'invalid']) {
    document.addEventListener(type, (e) => {
      const t = e.target as HTMLElement;
      if (type === 'blur' || type === 'invalid') t.dataset.touched = '1';
      queueMicrotask(() => sync(t));
    }, true);
  }
}
