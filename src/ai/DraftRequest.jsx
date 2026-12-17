import { useEffect, useRef, useState } from 'react';
import { callAI, uploadQuotePdf } from './aiClient.js';
import './ai.css';

/*
  Volt fills the whole request form, from either (or both):
   - a short description in Arabic or English
   - a request PDF (RFQ / BOM / spec sheet) the employee uploads
  The uploaded PDF also becomes the request's attachment (optional for employees).
*/
const UNITS = ['Piece', 'Box', 'Set', 'Meter', 'Service'];
const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High', critical: 'Urgent', urgent: 'Urgent' };
const CATEGORIES = ['Electrical Supplies', 'IT Equipment', 'Office Supplies', 'Network Equipment', 'Operations'];

export default function DraftRequest({ onApply, pdf, onPdf }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(''); // '' | 'upload' | 'draft'
  const [error, setError] = useState('');
  const [assumptions, setAssumptions] = useState([]);
  const [advice, setAdvice] = useState('');
  const fileInput = useRef(null);

  // Coming from the Volt chat ("Create it with Volt"): fill the form straight away
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let need = '';
    try { need = sessionStorage.getItem('volt-draft-need') || ''; sessionStorage.removeItem('volt-draft-need'); } catch { /* ignore */ }
    if (need) {
      setText(need.split('\n\nVolt recommended:')[0]);
      draft({ need });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function draft({ need = text, filePath = pdf?.path } = {}) {
    if (busy) return;
    if (!need.trim() && !filePath) { setError('Write what you need or upload a PDF first.'); return; }
    setBusy('draft'); setError(''); setAssumptions([]); setAdvice('');
    try {
      const { draft: d } = await callAI({ action: 'draft_request', text: need, filePath: filePath || undefined });
      const qty = Math.max(1, Number(d.quantity) || 1);
      const unit = UNITS.find((u) => u.toLowerCase() === String(d.unit || '').toLowerCase()) || (/m(eter|etre)/i.test(d.unit) ? 'Meter' : 'Piece');
      onApply({
        title: d.title || '',
        category: CATEGORIES.includes(d.category) ? d.category : '',
        item: d.item || '',
        quantity: qty,
        unit,
        description: d.description || '',
        unitPrice: d.unitPrice ? String(d.unitPrice) : d.cost ? String(Math.round((Number(d.cost) / qty) * 100) / 100) : '',
        priority: PRIORITY[String(d.priority || '').toLowerCase()] || 'Medium',
        requiredDate: /^\d{4}-\d{2}-\d{2}$/.test(d.requiredDate || '') ? d.requiredDate : '',
        location: d.location || undefined,
        justification: d.justification || '',
        technicalSpecs: d.technicalSpecs || '',
        notes: d.notes || '',
      });
      setAssumptions(Array.isArray(d.assumptions) ? d.assumptions : []);
      setAdvice(d.advice || '');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function pickPdf(file) {
    if (!file || busy) return;
    setError('');
    if (file.type && file.type !== 'application/pdf') { setError('The request document must be a PDF file.'); return; }
    setBusy('upload');
    let path = '';
    try {
      path = await uploadQuotePdf(file, 'request-new');
      onPdf?.({ path, name: file.name });
    } catch (err) {
      setError(`Could not upload the PDF: ${err.message}`);
      setBusy('');
      return;
    }
    setBusy('');
    // read the PDF and fill the form from it straight away
    await draft({ filePath: path });
  }

  const label = busy === 'upload' ? 'Uploading the PDF…' : busy === 'draft' ? 'Volt is filling the form…' : '';

  return (
    <section className="ai-pdf ai-draft">
      <div className="ai-pdf-head">
        <span className="ai-spark" aria-hidden="true">✦</span>
        <div>
          <strong>Let Volt fill the request for you</strong>
          <small>Write what you need and what it&apos;s for, or upload the request PDF (RFQ / BOM / spec sheet). Volt picks right-sized specs at a fair price and fills every field. Arabic or English.</small>
        </div>
      </div>
      <textarea
        className="ai-draft-input"
        rows={3}
        dir="auto"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="e.g. عايز 50 لابتوب للموظفين الجداد، شغلهم Word وExcel وإيميل"
        disabled={Boolean(busy)}
      />
      <div className="ai-draft-actions">
        <button type="button" className="button button-primary" onClick={() => draft()} disabled={Boolean(busy) || (!text.trim() && !pdf?.path)}>
          {busy === 'draft' ? 'Volt is writing…' : '✦ Fill the form with Volt'}
        </button>
        <button type="button" className="button button-secondary" onClick={() => fileInput.current?.click()} disabled={Boolean(busy)}>
          {pdf?.path ? '📄 Use a different PDF' : '📄 Fill from a PDF'}
        </button>
        <input ref={fileInput} type="file" accept="application/pdf" hidden onChange={(e) => { pickPdf(e.target.files?.[0]); e.target.value = ''; }} />
        {label && <span className="ai-reading">{label} <i /><i /><i /></span>}
        {error && <span className="ai-error" role="alert">{error}</span>}
      </div>
      {pdf?.path && !busy && <p className="ai-note">📄 {pdf.name} is attached to this request. Volt reads it every time you press &quot;Fill the form with Volt&quot;.</p>}
      {advice && <p className="ai-advice" dir="auto"><b>✦ Volt&apos;s advice</b> {advice}</p>}
      {assumptions.length > 0 && (
        <p className="ai-note">Volt guessed: {assumptions.join(' · ')}. Check the price estimate before submitting.</p>
      )}
    </section>
  );
}
