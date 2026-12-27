import { useRef, useState } from 'react';
import { negotiate, NEG_MAX_ROUNDS, terms } from './negotiate.js';
import { uploadQuotePdf } from './aiClient.js';
import './ai.css';
import './negotiate.css';

/*
  Supplier side of the Volt Negotiator (one card per negotiation, shown in the NegotiationDock).
  RLS returns only this supplier's own negotiations.
  - Open offer: Accept, Counter (not in the last round) or Decline.
  - Agreed: upload the revised PDF; the agreed numbers are filled in for him,
    and Volt screens the new PDF like any other quotation.
*/
const fmt = (n) => `EGP ${Math.round(Number(n) || 0).toLocaleString('en-US')}`;

export default function SupplierNegotiation({ neg, Button, notify, onChange }) {
  const quote = neg ? { id: neg.quotation_id, requestId: neg.request_id } : null;
  const [mode, setMode] = useState('');
  const [form, setForm] = useState({ price: '', deliveryDays: '', warrantyMonths: '', note: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState('');
  const fileRef = useRef(null);
  if (!neg) return null;

  const offer = neg.offer || {};
  const lastRound = neg.round >= NEG_MAX_ROUNDS;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function run(fn, done) {
    setBusy(true); setErr('');
    try { await fn(); setMode(''); await onChange?.(); if (done) notify?.(done); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  const respond = (choice, extra = {}) => run(() => negotiate('respond', { quotationId: quote.id, choice, ...extra }),
    { accept: 'You accepted the offer. Upload the revised PDF next.', counter: 'Your counter-offer was sent.', decline: 'You declined the offer.' }[choice]);
  async function resubmit(file) {
    await run(async () => {
      const filePath = await uploadQuotePdf(file, quote.requestId);
      const r = await negotiate('resubmit', { quotationId: quote.id, filePath });
      setResult(r.status);
    });
  }

  return (
    <div className="ng-panel ng-supplier">
      <div className="ng-head">
        <span className="ai-spark">✦</span>
        <div>
          <strong>Counter-offer from Elsewedy · {neg.quotation_id}</strong>
          <small>Request {neg.request_id} · round {neg.round} of {NEG_MAX_ROUNDS} · your first offer: {fmt(neg.original?.price)}</small>
        </div>
      </div>

      {neg.status === 'awaiting_supplier' && (
        <>
          <div className="ng-offer">
            <span><small>Price</small><b>{fmt(offer.price)}</b></span>
            {offer.deliveryDays && <span><small>Delivery</small><b>{offer.deliveryDays} days</b></span>}
            {offer.warrantyMonths != null && <span><small>Warranty</small><b>{offer.warrantyMonths} months</b></span>}
          </div>
          {offer.message && <p className="ng-letter">{offer.message}</p>}
          {!mode && (
            <div className="ng-actions">
              <Button variant="danger-outline" onClick={() => respond('decline')} disabled={busy}>Decline</Button>
              {!lastRound && <Button variant="outline" onClick={() => { setForm({ price: offer.price, deliveryDays: offer.deliveryDays || '', warrantyMonths: offer.warrantyMonths ?? '', note: '' }); setMode('counter'); }} disabled={busy}>Counter</Button>}
              <Button variant="success" onClick={() => respond('accept')} disabled={busy}>Accept</Button>
            </div>
          )}
          {lastRound && <p className="ai-note">This is the last round: you can accept or decline.</p>}
          {mode === 'counter' && (
            <div className="ng-form">
              <div className="ng-grid">
                <label><span>Your price (EGP)</span><input type="number" value={form.price} onChange={set('price')} /></label>
                <label><span>Delivery (days)</span><input type="number" value={form.deliveryDays} onChange={set('deliveryDays')} /></label>
                <label><span>Warranty (months)</span><input type="number" value={form.warrantyMonths} onChange={set('warrantyMonths')} /></label>
              </div>
              <label className="ng-msg"><span>Note to Elsewedy (optional)</span><textarea rows={3} value={form.note} onChange={set('note')} /></label>
              <div className="ng-actions">
                <Button variant="outline" onClick={() => setMode('')} disabled={busy}>Cancel</Button>
                <Button variant="primary" onClick={() => respond('counter', form)} disabled={busy || !(Number(form.price) > 0)}>Send counter-offer</Button>
              </div>
            </div>
          )}
        </>
      )}

      {neg.status === 'supplier_countered' && (
        <p className="ai-waiting">You countered with {terms(neg.counter, fmt)}. Waiting for Elsewedy's answer.</p>
      )}
      {neg.status === 'accepted' && (
        <div className="ng-form">
          <p className="ai-approved">Agreed: {terms(neg.agreed, fmt)}. Upload a revised quotation PDF with these terms; Volt will check it again.</p>
          <div className="ng-offer">
            <span><small>Agreed price</small><b>{fmt(neg.agreed?.price)}</b></span>
            {neg.agreed?.deliveryDays && <span><small>Delivery</small><b>{neg.agreed.deliveryDays} days</b></span>}
            {neg.agreed?.warrantyMonths != null && <span><small>Warranty</small><b>{neg.agreed.warrantyMonths} months</b></span>}
          </div>
          <input ref={fileRef} type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && resubmit(e.target.files[0])} />
          <div className="ng-actions">
            <Button variant="primary" onClick={() => fileRef.current?.click()} disabled={busy}>{busy ? 'Volt is checking…' : 'Upload revised PDF'}</Button>
          </div>
        </div>
      )}
      {neg.status === 'resubmitted' && <p className="ai-approved">Revised PDF sent at {terms(neg.agreed, fmt)}. Volt checked it like a new quotation{result ? `: ${result}` : ''}.</p>}
      {neg.status === 'declined' && <p className="ai-note">You declined. Your original quotation stays under review.</p>}
      {neg.status === 'closed' && <p className="ai-note">Elsewedy closed this negotiation. Your original quotation stays under review.</p>}
      {err && <p className="ai-error">{err}</p>}
    </div>
  );
}
