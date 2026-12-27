import { useState } from 'react';
import { negotiate, NEG_MAX_ROUNDS, NEG_STATUS, terms } from './negotiate.js';
import './ai.css';
import './negotiate.css';

/*
  Admin side of the Volt Negotiator, shown under an open quotation.
  1. "Ask Volt" gets a suggested counter-offer (price, delivery, warranty, reasons, message).
  2. The admin edits anything and presses Send: nothing reaches the supplier before that.
  3. If Volt is unavailable, the same form is filled with a safe default to edit by hand.
  The server re-checks every number, so the form is only a convenience.
*/
export default function NegotiationPanel({ q, neg, money, notify, Button, onChange }) {
  const [draft, setDraft] = useState(null); // { price, deliveryDays, warrantyMonths, message, reasons }
  const [info, setInfo] = useState(null); // { bounds, round, ai, error, reason }
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const status = neg ? NEG_STATUS[neg.status] : null;
  const canOffer = !neg || (neg.status === 'supplier_countered' && neg.round < NEG_MAX_ROUNDS);
  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));

  async function ask() {
    setBusy('suggest'); setErr('');
    try {
      const r = await negotiate('suggest', { quotationId: q.id });
      setInfo(r);
      if (r.possible) setDraft({ ...r.suggestion, source: r.ai ? 'volt' : 'manual' });
    } catch (e) {
      setErr(e.message);
    } finally { setBusy(''); }
  }

  async function send() {
    setBusy('send'); setErr('');
    try {
      await negotiate('send', { quotationId: q.id, ...draft, reasons: draft.reasons, source: draft.source });
      notify?.(`Counter-offer sent to ${q.supplierName}.`);
      setDraft(null); setInfo(null);
      await onChange?.();
    } catch (e) {
      setErr(e.message);
    } finally { setBusy(''); }
  }

  async function close() {
    setBusy('close'); setErr('');
    try { await negotiate('close', { quotationId: q.id }); notify?.('Negotiation closed.'); await onChange?.(); } catch (e) { setErr(e.message); } finally { setBusy(''); }
  }

  const b = info?.bounds;
  const priceOk = draft && (b ? Number(draft.price) >= b.floor && Number(draft.price) <= b.ceiling : Number(draft.price) > 0);

  return (
    <div className="ng-panel">
      <div className="ng-head">
        <span className="ai-spark">✦</span>
        <div>
          <strong>Volt Negotiator</strong>
          <small>
            {neg ? <>Round {neg.round} of {NEG_MAX_ROUNDS} · <span className={`ai-badge ${status.tone}`}>{status.label}</span></>
              : 'Ask Volt for a counter-offer. Nothing is sent until you approve it.'}
          </small>
        </div>
      </div>

      {neg && (
        <ol className="ng-timeline">
          <li><b>Supplier's first offer</b><span>{terms(neg.original, money)}</span></li>
          {(neg.history || []).filter((h) => ['offer', 'counter', 'accept', 'decline', 'resubmit', 'close'].includes(h.type)).map((h, i) => (
            <li key={i} className={`ng-${h.type}`}>
              <b>{{ offer: `Elsewedy offer · round ${h.round}`, counter: `Supplier counter · round ${h.round}`, accept: 'Supplier accepted', decline: 'Supplier declined', resubmit: 'Revised PDF uploaded', close: 'Closed by admin' }[h.type]}</b>
              <span>{h.price ? terms(h, money) : ''}{h.type === 'offer' && h.source === 'volt' ? ' · drafted by Volt' : ''}</span>
            </li>
          ))}
          {neg.status === 'supplier_countered' && neg.counter?.note && <li className="ng-note">“{neg.counter.note}”</li>}
        </ol>
      )}

      {canOffer && !draft && (
        <div className="ng-actions">
          <Button variant="outline" onClick={ask} disabled={busy === 'suggest'}>
            {busy === 'suggest' ? 'Volt is thinking…' : neg ? 'Ask Volt for the next offer' : 'Negotiate with Volt'}
          </Button>
          <Button variant="outline" onClick={() => setDraft({ price: '', deliveryDays: '', warrantyMonths: '', message: '', source: 'manual' })} disabled={!!busy}>
            Write the offer myself
          </Button>
          {neg && <Button variant="danger-outline" onClick={close} disabled={!!busy}>Close negotiation</Button>}
        </div>
      )}
      {neg?.status === 'awaiting_supplier' && (
        <div className="ng-actions">
          <p className="ai-waiting">Waiting for {q.supplierName} to accept, counter or decline.</p>
          <Button variant="danger-outline" onClick={close} disabled={!!busy}>Close negotiation</Button>
        </div>
      )}
      {neg?.status === 'supplier_countered' && neg.round >= NEG_MAX_ROUNDS && (
        <p className="ai-waiting">All {NEG_MAX_ROUNDS} rounds are used. Decide on the quotation normally.</p>
      )}

      {info && !info.possible && <p className="ng-stop">✋ {info.reason}</p>}

      {draft && (
        <div className="ng-form">
          {info && !info.ai && <p className="ai-error">Volt is not available right now ({info.error}). The form has a safe starting point: write the offer yourself.</p>}
          {info?.rewrote && <p className="ai-note">Volt's message mentioned {info.rewrote.join(' and ')}, so it was replaced with a neutral one.</p>}
          <div className="ng-grid">
            <label>
              <span>Total price (EGP)</span>
              <input type="number" value={draft.price ?? ''} onChange={set('price')} min={b?.floor} max={b?.ceiling} />
              {b ? <small className={priceOk ? '' : 'ng-bad'}>Allowed: {money(b.floor)} – {money(b.ceiling)}</small>
                : <small>Max 15% under the supplier's first price, never above the budget.</small>}
            </label>
            <label>
              <span>Delivery (days)</span>
              <input type="number" value={draft.deliveryDays ?? ''} onChange={set('deliveryDays')} min="1" max="365" />
            </label>
            <label>
              <span>Warranty (months)</span>
              <input type="number" value={draft.warrantyMonths ?? ''} onChange={set('warrantyMonths')} min="0" max="120" />
            </label>
          </div>
          {draft.reasons && (
            <ul className="ng-reasons">
              <li><b>Price:</b> {draft.reasons.price}</li>
              <li><b>Delivery:</b> {draft.reasons.delivery}</li>
              <li><b>Warranty:</b> {draft.reasons.warranty}</li>
            </ul>
          )}
          <label className="ng-msg">
            <span>Message to the supplier (English)</span>
            <textarea rows={6} value={draft.message || ''} onChange={set('message')} />
            <small>Never include other suppliers' names or prices: the server blocks it.</small>
          </label>
          <div className="ng-actions">
            <Button variant="outline" onClick={() => { setDraft(null); setInfo(null); }} disabled={!!busy}>Cancel</Button>
            <Button variant="success" onClick={send} disabled={!priceOk || !String(draft.message || '').trim() || busy === 'send'}>
              {busy === 'send' ? 'Sending…' : 'Approve & send to supplier'}
            </Button>
          </div>
        </div>
      )}
      {err && <p className="ai-error">{err}</p>}
    </div>
  );
}
