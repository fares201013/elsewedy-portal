import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';

/*
  Supplier ratings from the `supplier_ratings` table (staff only, after delivery),
  plus the delivered orders and the products each supplier has offered.
*/
export const keyOf = (name) => String(name || '').trim().toLowerCase();

export function summarize(ratings) {
  const map = new Map();
  ratings.forEach((r) => {
    const k = keyOf(r.supplier_name);
    if (!map.has(k)) map.set(k, { name: r.supplier_name, list: [] });
    map.get(k).list.push(r);
  });
  const out = new Map();
  map.forEach(({ name, list }, k) => {
    const avg = (f) => list.reduce((s, r) => s + Number(r[f] || 0), 0) / list.length;
    out.set(k, {
      name,
      count: list.length,
      avg: avg('stars'),
      quality: avg('quality'),
      onTime: avg('on_time'),
      list: [...list].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
    });
  });
  return out;
}

export function useSupplierData() {
  const [state, setState] = useState({ loading: true, ratings: [], orders: [], quotes: [], me: null, error: '' });

  const load = useCallback(async () => {
    try {
      const [{ data: auth }, r, o, q] = await Promise.all([
        supabase.auth.getUser(),
        supabase.from('supplier_ratings').select('*').order('created_at', { ascending: false }),
        supabase.from('purchase_orders').select('id, status, payload, created_at').order('created_at', { ascending: false }),
        supabase.from('quotations').select('id, supplier_name, status, payload, request_id').order('created_at', { ascending: false }),
      ]);
      const err = r.error || o.error || q.error;
      setState({
        loading: false,
        ratings: r.data || [],
        orders: (o.data || []).map((x) => ({ ...x.payload, id: x.id, status: x.status || x.payload?.status, createdAt: x.created_at })),
        quotes: (q.data || []).map((x) => ({ ...x.payload, id: x.id, supplierName: x.supplier_name || x.payload?.supplierName, status: x.status })),
        me: auth?.user?.id || null,
        error: err ? err.message : '',
      });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e.message }));
    }
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`ratings-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'supplier_ratings' }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  async function rate(orderId, { stars, quality, onTime, comment }) {
    const row = { order_id: orderId, stars, quality, on_time: onTime, comment: comment?.trim() || null, supplier_name: '-', rated_by: state.me };
    const existing = state.ratings.find((r) => r.order_id === orderId && r.rated_by === state.me);
    const res = existing
      ? await supabase.from('supplier_ratings').update(row).eq('id', existing.id)
      : await supabase.from('supplier_ratings').insert(row);
    if (res.error) throw new Error(res.error.message);
    await load();
  }

  return { ...state, reload: load, rate, summary: summarize(state.ratings) };
}
