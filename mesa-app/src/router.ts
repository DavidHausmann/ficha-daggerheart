import { useEffect, useState } from 'react';

// Rotas por hash (#/…): o GitHub Pages serve /mesa/index.html sem precisar de fallback de rotas.
export type Route =
  | { name: 'lobby' }
  | { name: 'sala'; id: string }
  | { name: 'convite'; code: string }
  | { name: 'perfil' };

export function parse(hash: string): Route {
  const path = hash.replace(/^#\/?/, '');
  const [first, second] = path.split('/');
  if (first === 'sala' && second) return { name: 'sala', id: decodeURIComponent(second) };
  if (first === 'convite' && second) return { name: 'convite', code: decodeURIComponent(second) };
  if (first === 'perfil') return { name: 'perfil' };
  return { name: 'lobby' };
}

export function href(route: Route): string {
  switch (route.name) {
    case 'sala': return `#/sala/${encodeURIComponent(route.id)}`;
    case 'convite': return `#/convite/${encodeURIComponent(route.code)}`;
    case 'perfil': return '#/perfil';
    default: return '#/';
  }
}

export function go(route: Route) {
  location.hash = href(route);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parse(location.hash));
    addEventListener('hashchange', onChange);
    return () => removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function inviteLink(code: string): string {
  return `${location.origin}${import.meta.env.BASE_URL}${href({ name: 'convite', code })}`;
}
