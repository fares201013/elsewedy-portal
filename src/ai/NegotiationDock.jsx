import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { useNegotiations } from './negotiate.js';
import SupplierNegotiation from './SupplierNegotiation.jsx';
import './ai.css';
import './negotiate.css';

/*
  Supplier inbox for the Volt Negotiator, mounted once in main.jsx next to Volt and Sparky,
  so a counter-offer is visible on every supplier page.
  It shows only for supplier accounts, and RLS returns only that supplier's negotiations.
*/
const Button = ({ children, variant = 'primary', onClick, disabled }) => (
  <button type="button" className={`button button-${variant}`} onClick={onClick} disabled={disabled}>{children}</button>
);
const SHOW = ['awaiting_supplier', 'accepted', 'supplier_countered', 'resubmitted'];
const ACTION = ['awaiting_supplier', 'accepted'];

export default function NegotiationDock() {
  const [role, setRole] = useState(null);
  const [open, setOpen] = useState(false);
  const { rows, reload } = useNegotiations();

  useEffect(() => {
    const check = async () => {
      const { data } = await supabase.auth.getUser();
      if (!data?.user) { setRole(null); return; }
      const { data: p } = await supabase.from('profiles').select('role').eq('id', data.user.id).maybeSingle();
      setRole(p?.role || null);
      reload();
    };
    check();
    const { data: sub } = supabase.auth.onAuthStateChange(() => { check(); });
    return () => sub.subscription.unsubscribe();
  }, [reload]);

  if (role !== 'supplier') return null;
  // recent ones only: everything still open, plus finished deals from the last 2 days
  const recent = (r) => ACTION.includes(r.status) || Date.now() - new Date(r.updated_at).getTime() < 2 * 864e5;
  const list = rows.filter((r) => SHOW.includes(r.status) && recent(r));
  const todo = list.filter((r) => ACTION.includes(r.status)).length;
  if (!list.length) return null;

  return (
    <aside className="ng-dock" aria-label="Counter-offers from Elsewedy">
      {open && (
        <div className="ng-dock-body">
          <div className="ng-dock-title"><span>Volt Negotiator</span><button type="button" aria-label="Close" onClick={() => setOpen(false)}>×</button></div>
          {list.map((n) => <SupplierNegotiation key={n.id} neg={n} Button={Button} onChange={reload} />)}
        </div>
      )}
      <button type="button" className="ng-dock-pill" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        ✦ {todo ? 'Counter-offer from Elsewedy' : 'Negotiations'} {todo > 0 && <b>{todo}</b>}
      </button>
    </aside>
  );
}
