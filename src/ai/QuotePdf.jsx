import { useRef, useState } from 'react';
import { callAI, uploadQuotePdf, VERDICT, PRICE } from './aiClient.js';
import './ai.css';

/*
  Supplier side: drop the quotation PDF, the AI reads it, fills the form and
  shows how well the offer matches the request before it is submitted.
*/
export default function QuotePdf({ request, form, onApply }) {
  const [state, setState] = useState(form?.aiAnalysis ? 'done' : 'idle'); // idle | uploading | reading | done | error
  const [error, setError] = useState('');
  const [analysis, setAnalysis] = useState(form?.aiAnalysis || null);
  const [fileName, setFileName] = useState(form?.fileName || '');
  const input = useRef(null);

  async function handle(file) {
    if (!file) return;
    setError('');
    setFileName(file.name);
    try {
      setState('uploading');
      const filePath = await uploadQuotePdf(file, request?.id);
      setState('reading');
      const { analysis: a } = await callAI({ action: 'analyze_quote', filePath, requestId: request?.id, request });
      setAnalysis(a);
      setState('done');
      const x = a.extracted || {};
      const patch = { filePath, fileName: file.name, aiAnalysis: a };
      if (x.product) patch.product = x.product;
      if (x.brand) patch.brand = x.brand;
      if (x.model) patch.model = x.model;
      if (x.unit) patch.unit = x.unit;
      if (x.conditions) patch.conditions = x.conditions;
      if (x.quantity) patch.quantity = x.quantity;
      if (x.unitPrice != null) patch.unitPrice = String(x.unitPrice);
      if (x.total != null) patch.total = String(x.total);
      if (x.total == null && x.unitPrice != null && (x.quantity || form.quantity)) patch.total = String(Number(x.unitPrice) * Number(x.quantity || form.quantity));
      if (x.currency) patch.currency = String(x.currency).toUpperCase().slice(0, 3);
      if (x.deliveryText || x.deliveryDays) patch.delivery = x.deliveryText || `${x.deliveryDays} days`;
      if (x.warranty) patch.warranty = x.warranty;
      if (x.paymentTerms) patch.payment = x.paymentTerms;
      if (x.validity) patch.validity = x.validity;
      if (x.specs) patch.specs = x.specs;
      onApply(patch);
    } catch (err) {
      setError(err.message);
      setState('error');
    }
  }

  const v = analysis?.compliance ? VERDICT[analysis.compliance.verdict] : null;
  const p = analysis?.price ? PRICE[analysis.price.vsBudget] : null;

  return (
    <section className={`ai-pdf ai-pdf-${state}`}>
      <div className="ai-pdf-head">
        <span className="ai-spark" aria-hidden="true">✦</span>
        <div>
          <strong>Upload your quotation PDF (required)</strong>
          <small>Volt reads it, fills the fields below and checks it against the request. Offers that don&apos;t match are rejected automatically.</small>
        </div>
      </div>

      <div
        className="ai-drop"
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click(); } }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); handle(e.dataTransfer.files?.[0]); }}
      >
        <input ref={input} type="file" accept="application/pdf" hidden onChange={(e) => handle(e.target.files?.[0])} />
        {state === 'uploading' && <span>Uploading {fileName}…</span>}
        {state === 'reading' && <span className="ai-reading">Volt is reading {fileName}… <i /><i /><i /></span>}
        {(state === 'idle' || state === 'error') && <span>📄 Drop the PDF here or <u>choose a file</u> (max 10 MB)</span>}
        {state === 'done' && <span>✓ {fileName} · <u>upload a different PDF</u></span>}
      </div>

      {error && <p className="ai-error" role="alert">{error}</p>}

      {analysis && (
        <div className="ai-result">
          <div className="ai-badges">
            {v && <span className={`ai-badge ${v.tone}`}>{v.label} · {analysis.compliance.score}%</span>}
            {p && <span className={`ai-badge ${p.tone}`}>{p.label}</span>}
          </div>
          {analysis.summary && <p className="ai-summary">{analysis.summary}</p>}
          <AnalysisLists analysis={analysis} />
          <small className="ai-note">Fields were filled from the PDF. Check them before you submit.</small>
        </div>
      )}
    </section>
  );
}

export function AnalysisLists({ analysis }) {
  const c = analysis?.compliance || {};
  return (
    <div className="ai-lists">
      {c.met?.length > 0 && (
        <div><b className="ok">Meets</b><ul>{c.met.map((t) => <li key={t}>{t}</li>)}</ul></div>
      )}
      {c.missing?.length > 0 && (
        <div><b className="bad">Missing / not met</b><ul>{c.missing.map((t) => <li key={t}>{t}</li>)}</ul></div>
      )}
      {c.risks?.length > 0 && (
        <div><b className="warn">Watch out</b><ul>{c.risks.map((t) => <li key={t}>{t}</li>)}</ul></div>
      )}
      {analysis?.price?.note && <p className="ai-price-note">💰 {analysis.price.note}</p>}
    </div>
  );
}
