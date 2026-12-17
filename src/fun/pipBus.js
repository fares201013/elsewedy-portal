import { useEffect, useState } from 'react';

/*
  Tiny bus so Pip (mounted once for the whole site) knows who you are and
  which page you're on. Pages call setPipContext; Pip listens.
    role: 'guest' | 'employee' | 'manager' | 'supplier'
    page: 'landing' | 'gate' | the portal page id
*/
let current = { role: null, page: null };

export function setPipContext(next) {
  if (next.role === current.role && next.page === current.page) return;
  current = { role: next.role, page: next.page };
  window.dispatchEvent(new CustomEvent('pip-context', { detail: current }));
}

export function usePipContext() {
  const [ctx, setCtx] = useState(current);
  useEffect(() => {
    const on = (e) => setCtx(e.detail);
    window.addEventListener('pip-context', on);
    setCtx(current);
    return () => window.removeEventListener('pip-context', on);
  }, []);
  return ctx;
}
