import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import './notify.css';

/*
  Bell + pop-up toasts, fed by the `notifications` table.
  The database writes a row for every action that concerns this user
  (new request, approval, quotation, admin review, purchase order, delivery);
  Realtime pushes it here the moment it happens.
*/

const ago = (iso) => {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString();
};

export default function Notifications({ go, pageMap = {}, Icon }) {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [toasts, setToasts] = useState([]);
  const wrap = useRef(null);

  useEffect(() => {
    let channel;
    let alive = true;
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth?.user?.id;
      if (!uid || !alive) return;
      const { data } = await supabase
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(40);
      if (alive) setItems(data || []);
      channel = supabase
        .channel(`notifications-${uid}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` }, ({ new: n }) => {
          setItems((list) => (list.some((x) => x.id === n.id) ? list : [n, ...list].slice(0, 40)));
          setToasts((t) => [...t, n].slice(-3));
          window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== n.id)), 6000);
        })
        .subscribe();
    })();
    return () => {
      alive = false;
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const unread = items.filter((n) => !n.read_at).length;

  async function markAll() {
    const ids = items.filter((n) => !n.read_at).map((n) => n.id);
    if (!ids.length) return;
    const at = new Date().toISOString();
    setItems((list) => list.map((n) => (n.read_at ? n : { ...n, read_at: at })));
    await supabase.from('notifications').update({ read_at: at }).in('id', ids);
  }

  async function openItem(n) {
    setOpen(false);
    setToasts((t) => t.filter((x) => x.id !== n.id));
    if (!n.read_at) {
      const at = new Date().toISOString();
      setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read_at: at } : x)));
      supabase.from('notifications').update({ read_at: at }).eq('id', n.id);
    }
    const page = pageMap[n.page] || n.page;
    if (page && go) go(page, n.record_id || undefined);
  }

  return (
    <div className="notice-wrap ntf-wrap" ref={wrap}>
      <button className="icon-button" onClick={() => setOpen((o) => !o)} aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} aria-expanded={open}>
        <Icon name="bell" size={18} />
        {unread > 0 && <i>{unread > 9 ? '9+' : unread}</i>}
      </button>

      {open && (
        <div className="ntf-panel" role="dialog" aria-label="Notifications">
          <header>
            <strong>Notifications</strong>
            {unread > 0 && <button type="button" onClick={markAll}>Mark all as read</button>}
          </header>
          {!items.length && <p className="ntf-empty">Nothing yet. You&apos;ll see every update on your requests, quotations and orders here.</p>}
          <ul>
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" className={n.read_at ? '' : 'unread'} onClick={() => openItem(n)}>
                  <span className="ntf-title">{n.title}</span>
                  {n.body && <span className="ntf-body">{n.body}</span>}
                  <span className="ntf-time">{ago(n.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="ntf-toasts" aria-live="polite">
        {toasts.map((n) => (
          <div className="ntf-toast" key={n.id}>
            <button type="button" className="ntf-toast-main" onClick={() => openItem(n)}>
              <span className="ntf-title">{n.title}</span>
              {n.body && <span className="ntf-body">{n.body}</span>}
            </button>
            <button type="button" className="ntf-x" aria-label="Dismiss" onClick={() => setToasts((t) => t.filter((x) => x.id !== n.id))}>✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}
