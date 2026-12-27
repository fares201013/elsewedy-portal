import { useCallback, useEffect, useState } from 'react';
import './negotiate.css';
import { supabase } from '../lib/supabase.js';
import { callAI } from './aiClient.js';

/*
  Volt Negotiator: client helpers.
  The table quote_negotiations is read-only for users (RLS: staff see all,
  a supplier sees his own). Every change goes through the `ai` Edge Function,
  which checks the role, the 3-round limit and the price limits in code.
*/

export const NEG_MAX_ROUNDS = 3;
// quotations that can still be negotiated: not accepted, not rejected, not being screened
export const NEG_OPEN = ['Submitted', 'Approved by AI', 'Approved by Admin', 'On Hold'];

export const NEG_STATUS = {
  awaiting_supplier: { label: 'Waiting for supplier', tone: 'warn' },
  supplier_countered: { label: 'Supplier countered', tone: 'warn' },
  accepted: { label: 'Agreed · waiting for revised PDF', tone: 'ok' },
  resubmitted: { label: 'Agreed · revised PDF sent', tone: 'ok' },
  declined: { label: 'Supplier declined', tone: 'bad' },
  closed: { label: 'Closed', tone: 'mute' },
};

export const negotiate = (step, body) => callAI({ action: 'negotiate', step, ...body });

export function useNegotiations() {
  const [rows, setRows] = useState([]);
  const load = useCallback(async () => {
    const { data } = await supabase.from('quote_negotiations').select('*').order('updated_at', { ascending: false });
    setRows(data || []);
  }, []);
  useEffect(() => {
    load();
    const channel = supabase
      .channel(`negotiations-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quote_negotiations' }, load)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [load]);
  const byQuote = Object.fromEntries(rows.map((r) => [r.quotation_id, r]));
  return { rows, byQuote, reload: load };
}

// Money saved = first price minus final price, only for quotations that were accepted.
// Read straight from the database columns (status, total) so it is always the source of truth.
export function useNegotiationSavings() {
  const [state, setState] = useState({ saved: 0, deals: 0, open: 0 });
  const load = useCallback(async () => {
    const { data } = await supabase.from('quote_negotiations').select('status, original, quotations(status, total)');
    let saved = 0;
    let deals = 0;
    let open = 0;
    for (const r of data || []) {
      if (['awaiting_supplier', 'supplier_countered'].includes(r.status)) open += 1;
      const q = r.quotations;
      if (!q || q.status !== 'Accepted' || !['accepted', 'resubmitted'].includes(r.status)) continue;
      const diff = Number(r.original?.price) - Number(q.total);
      if (diff > 0) { saved += diff; deals += 1; }
    }
    setState({ saved, deals, open });
  }, []);
  useEffect(() => {
    load();
    const channel = supabase
      .channel(`neg-savings-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'quote_negotiations' }, load)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'quotations' }, load)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [load]);
  return state;
}

export const terms = (o, money) => o ? [
  money(o.price),
  o.deliveryDays ? `${o.deliveryDays} days` : null,
  o.warrantyMonths != null ? `${o.warrantyMonths}-month warranty` : null,
].filter(Boolean).join(' · ') : '';
