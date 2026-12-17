import { useMemo, useState } from 'react';
import { keyOf } from './ratings.js';

/*
  Supplier ratings: staff rate each delivered order (overall, product quality, on-time),
  suppliers are ranked best first, and a product search shows who already supplied it
  and how well, so the next purchase can go to someone proven.
*/

const DONE = ['Received / Completed', 'Delivered'];
const MEDALS = ['🥇', '🥈', '🥉'];

function Stars({ value, size = 14 }) {
  const v = Math.round((value || 0) * 2) / 2;
  return (
    <span className="rt-stars" style={{ fontSize: size }} aria-label={`${(value || 0).toFixed(1)} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={v >= i ? 'on' : v >= i - 0.5 ? 'half' : ''}>★</i>
      ))}
    </span>
  );
}

function StarInput({ label, value, onChange }) {
  const [hover, setHover] = useState(0);
  return (
    <div className="rt-input" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={value === i}
            aria-label={`${i} star${i > 1 ? 's' : ''}`}
            className={(hover || value) >= i ? 'on' : ''}
            onMouseEnter={() => setHover(i)}
            onClick={() => onChange(i)}
          >★</button>
        ))}
      </div>
    </div>
  );
}

function RateForm({ order, existing, onSave, onCancel }) {
  const [stars, setStars] = useState(existing?.stars || 0);
  const [quality, setQuality] = useState(existing?.quality || 0);
  const [onTime, setOnTime] = useState(existing?.on_time || 0);
  const [comment, setComment] = useState(existing?.comment || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ready = stars && quality && onTime;

  async function save() {
    if (!ready) { setError('Give all three ratings first.'); return; }
    setBusy(true); setError('');
    try { await onSave({ stars, quality, onTime, comment }); } catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <div className="rt-form">
      <StarInput label="Overall" value={stars} onChange={setStars} />
      <StarInput label="Product quality" value={quality} onChange={setQuality} />
      <StarInput label="On-time delivery" value={onTime} onChange={setOnTime} />
      <textarea
        rows={2}
        dir="auto"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder={`How was the ${order.product || 'product'}? (optional)`}
      />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="rt-form-actions">
        <button type="button" className="button button-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="button" className="button button-primary" onClick={save} disabled={busy || !ready}>{busy ? 'Saving…' : existing ? 'Update rating' : 'Save rating'}</button>
      </div>
    </div>
  );
}

export default function SupplierRatings({ data, money, notify }) {
  const { loading, error, orders, quotes, ratings, me, summary, rate } = data;
  const [query, setQuery] = useState('');
  const [rating, setRating] = useState(null); // order id being rated
  const [openSupplier, setOpenSupplier] = useState(null);

  // every supplier we know: from orders, quotations and ratings
  const suppliers = useMemo(() => {
    const map = new Map();
    const add = (name) => {
      const k = keyOf(name);
      if (!k) return null;
      if (!map.has(k)) map.set(k, { key: k, name, products: new Map(), delivered: 0, offers: 0 });
      return map.get(k);
    };
    orders.forEach((o) => {
      const s = add(o.supplierName); if (!s) return;
      if (DONE.includes(o.status)) s.delivered += 1;
      if (o.product) s.products.set(keyOf(o.product), { name: o.product, bought: (s.products.get(keyOf(o.product))?.bought || 0) + (DONE.includes(o.status) ? 1 : 0), offered: s.products.get(keyOf(o.product))?.offered || 0 });
    });
    quotes.forEach((q) => {
      const s = add(q.supplierName); if (!s) return;
      s.offers += 1;
      const p = q.product || q.requestTitle;
      if (p) {
        const cur = s.products.get(keyOf(p)) || { name: p, bought: 0, offered: 0 };
        s.products.set(keyOf(p), { ...cur, offered: cur.offered + 1 });
      }
    });
    ratings.forEach((r) => add(r.supplier_name));
    return [...map.values()].map((s) => ({ ...s, rating: summary.get(s.key) || null, products: [...s.products.values()] }));
  }, [orders, quotes, ratings, summary]);

  const q = query.trim().toLowerCase();
  const words = q.split(/\s+/).filter(Boolean);
  const matches = (text) => words.every((w) => String(text || '').toLowerCase().includes(w));

  const ranked = useMemo(() => {
    let list = suppliers;
    if (words.length) list = list.filter((s) => matches(s.name) || s.products.some((p) => matches(p.name)));
    return [...list].sort((a, b) => ((b.rating?.avg || 0) - (a.rating?.avg || 0)) || ((b.rating?.count || 0) - (a.rating?.count || 0)) || (b.delivered - a.delivered));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppliers, q]);

  const toRate = orders.filter((o) => DONE.includes(o.status));
  const mine = (id) => ratings.find((r) => r.order_id === id && r.rated_by === me);
  const pending = toRate.filter((o) => !mine(o.id));

  if (loading) return <div className="card rt-empty"><p>Loading supplier ratings…</p></div>;
  if (error) return <div className="card rt-empty"><p>Could not load ratings: {error}</p></div>;

  return (
    <div className="rt">
      {pending.length > 0 && (
        <section className="card rt-todo">
          <header>
            <h2>Rate your deliveries</h2>
            <p>You tried these products yourself. A quick rating helps everyone pick the right supplier next time.</p>
          </header>
          <ul>
            {pending.map((o) => (
              <li key={o.id}>
                <div className="rt-todo-row">
                  <div>
                    <strong>{o.product || 'Order'}</strong>
                    <small>{o.supplierName} · {o.id} · {money(o.total, o.currency)}</small>
                  </div>
                  {rating !== o.id && <button type="button" className="button button-primary" onClick={() => setRating(o.id)}>★ Rate</button>}
                </div>
                {rating === o.id && (
                  <RateForm
                    order={o}
                    onCancel={() => setRating(null)}
                    onSave={async (v) => { await rate(o.id, v); setRating(null); notify?.(`Thanks! ${o.supplierName} got ${v.stars}★ for ${o.id}.`); }}
                  />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card rt-board">
        <header className="rt-board-head">
          <div>
            <h2>Supplier leaderboard</h2>
            <p>Ranked by the ratings Elsewedy staff gave after receiving and using the products.</p>
          </div>
          <label className="rt-search">
            <span className="sr-only">Search by product or supplier</span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Need something again? e.g. laptops, cables…" />
          </label>
        </header>

        {words.length > 0 && ranked.length > 0 && (
          <p className="rt-hint">
            {ranked.filter((s) => s.products.some((p) => matches(p.name))).length} supplier(s) already offered or delivered “{query.trim()}”. The best rated is first.
          </p>
        )}
        {!ranked.length && <p className="rt-hint">No supplier has offered “{query.trim()}” yet.</p>}

        <ol className="rt-list">
          {ranked.map((s, i) => {
            const r = s.rating;
            const hit = words.length ? s.products.filter((p) => matches(p.name)) : [];
            const open = openSupplier === s.key;
            return (
              <li key={s.key} className={`rt-card ${i === 0 && r ? 'is-top' : ''}`}>
                <button type="button" className="rt-card-main" onClick={() => setOpenSupplier(open ? null : s.key)} aria-expanded={open}>
                  <span className="rt-rank">{r && i < 3 ? MEDALS[i] : `#${i + 1}`}</span>
                  <span className="rt-name">
                    <strong>{s.name}</strong>
                    <small>{s.delivered} delivered · {s.offers} offer{s.offers === 1 ? '' : 's'}</small>
                  </span>
                  <span className="rt-score">
                    {r ? <><Stars value={r.avg} /><b>{r.avg.toFixed(1)}</b><small>{r.count} rating{r.count === 1 ? '' : 's'}</small></> : <small className="rt-new">No ratings yet</small>}
                  </span>
                </button>
                {hit.length > 0 && (
                  <p className="rt-hit">
                    {hit.map((p) => (
                      <span key={p.name}>{p.name}{p.bought ? ` · bought ${p.bought}×` : ''}{p.offered ? ` · offered ${p.offered}×` : ''}</span>
                    ))}
                  </p>
                )}
                {open && (
                  <div className="rt-detail">
                    {r && (
                      <div className="rt-bars">
                        {[['Overall', r.avg], ['Product quality', r.quality], ['On-time delivery', r.onTime]].map(([label, v]) => (
                          <div key={label} className="rt-bar">
                            <span>{label}</span>
                            <i><b style={{ width: `${(v / 5) * 100}%` }} className={v >= 4 ? 'g' : v >= 3 ? 'y' : 'r'} /></i>
                            <em>{v.toFixed(1)}</em>
                          </div>
                        ))}
                      </div>
                    )}
                    {s.products.length > 0 && (
                      <p className="rt-products"><b>Products:</b> {s.products.map((p) => p.name).join(' · ')}</p>
                    )}
                    {r?.list.slice(0, 4).map((x) => (
                      <blockquote key={x.id} className="rt-review">
                        <Stars value={x.stars} size={12} />
                        {x.comment && <p dir="auto">“{x.comment}”</p>}
                        <small>{x.rater_name || 'Elsewedy staff'} ({x.rater_role === 'manager' ? 'admin' : 'employee'}) · {x.product || x.order_id} · {new Date(x.created_at).toLocaleDateString()}</small>
                      </blockquote>
                    ))}
                    {!r && <p className="rt-hint">Nobody has rated {s.name} yet. Ratings appear here once an order from them is received and rated.</p>}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {toRate.some((o) => mine(o.id)) && (
        <section className="card rt-mine">
          <h2>Your ratings</h2>
          <ul>
            {toRate.filter((o) => mine(o.id)).map((o) => {
              const x = mine(o.id);
              return (
                <li key={o.id}>
                  <div className="rt-todo-row">
                    <div>
                      <strong>{o.product || 'Order'}</strong>
                      <small>{o.supplierName} · {o.id}</small>
                    </div>
                    <Stars value={x.stars} />
                    {rating !== o.id && <button type="button" className="ai-link" onClick={() => setRating(o.id)}>Edit</button>}
                  </div>
                  {rating === o.id && (
                    <RateForm order={o} existing={x} onCancel={() => setRating(null)} onSave={async (v) => { await rate(o.id, v); setRating(null); notify?.('Rating updated.'); }} />
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

export { Stars };
