import { Fragment, useMemo, useState } from 'react';
import { callAI, openQuotePdf, VERDICT, PRICE, RECO } from './aiClient.js';
import { AnalysisLists } from './QuotePdf.jsx';
import { compareSheet, riskSheet, LIGHT } from './risk.js';
import { useSupplierData, keyOf } from './ratings.js';
import SupplierRatings, { Stars } from './SupplierRatings.jsx';
import NegotiationPanel from './NegotiationPanel.jsx';
import { useNegotiations, useNegotiationSavings, NEG_OPEN, NEG_STATUS } from './negotiate.js';
import './ai.css';
import './evaluate.css';

/*
  Offers grouped by request, compared side by side.
  Best price / fastest delivery / best AI match are highlighted, the AI's
  verdict on each PDF is one click away, and weak offers can be hidden.
  Each request has a risk sheet (green / yellow / red per factor) and each offer
  its own; the Supplier ratings tab ranks suppliers by staff ratings.
*/

const Dot = ({ light, title }) => <i className={`rk-dot rk-${light}`} title={title || LIGHT[light].label} aria-label={LIGHT[light].label} />;

function RiskTable({ sheets, money }) {
  if (!sheets.length) return <p className="ai-muted">No live offers to compare yet.</p>;
  const best = sheets[0];
  const cols = best.rows.map((r) => [r.key, r.label]);
  return (
    <div className="rk-wrap">
      <table className="rk-table">
        <caption className="sr-only">Risk sheet: each factor rated green (best), yellow (acceptable) or red (risky)</caption>
        <thead>
          <tr>
            <th scope="col">Supplier</th>
            {cols.map(([k, l]) => <th scope="col" key={k}>{l}</th>)}
            <th scope="col">Overall</th>
          </tr>
        </thead>
        <tbody>
          {sheets.map((sh, i) => (
            <tr key={sh.q.id} className={i === 0 && sheets.length > 1 ? 'rk-best' : ''}>
              <th scope="row">
                <strong>{sh.q.supplierName}</strong>
                <small>{sh.q.id}</small>
                {i === 0 && sheets.length > 1 && <em className="rk-pick">🟢 Best choice</em>}
              </th>
              {sh.rows.map((r) => (
                <td key={r.key} title={r.why}>
                  <span className="rk-cell"><Dot light={r.light} title={r.why} /><span>{r.value}</span></span>
                </td>
              ))}
              <td>
                <span className={`rk-overall rk-${sh.overall}`}><Dot light={sh.overall} />{sh.score}<small>/100 · {sh.risk}</small></span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="rk-legend"><Dot light="green" /> Best <Dot light="yellow" /> Acceptable <Dot light="red" /> Not suitable · hover a light to see why. Weights: price 25, Volt match 25, delivery 20, track record 15, warranty 10, payment 5.</p>
    </div>
  );
}

function RiskCard({ sheet }) {
  return (
    <div className={`rk-card rk-card-${sheet.overall}`}>
      <div className="rk-card-head">
        <strong>Risk sheet · {sheet.q.supplierName}</strong>
        <span className={`rk-overall rk-${sheet.overall}`}><Dot light={sheet.overall} />{sheet.score}<small>/100 · {sheet.risk}</small></span>
      </div>
      <ul>
        {sheet.rows.map((r) => (
          <li key={r.key}><Dot light={r.light} /><b>{r.label}</b><span>{r.value}</span><small>{r.why}</small></li>
        ))}
      </ul>
    </div>
  );
}

const days = (q) => {
  const a = q.aiAnalysis?.extracted?.deliveryDays;
  if (a) return Number(a);
  const m = String(q.delivery || '').match(/(\d+)\s*(day|week|month)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return /week/i.test(m[2]) ? n * 7 : /month/i.test(m[2]) ? n * 30 : n;
};

export default function OfferCompare({ isManager = false, quotations, requests, decide, saveAnalysis, money, StatusPill, Button, Card, PageHeading, notify }) {
  const [open, setOpen] = useState({});
  const [busy, setBusy] = useState({});
  const [hideWeak, setHideWeak] = useState(false);
  const [tab, setTab] = useState('offers');
  const [sheetOpen, setSheetOpen] = useState({});
  const [riskOpen, setRiskOpen] = useState({});
  const [negOpen, setNegOpen] = useState({});
  const negotiations = useNegotiations();
  const savings = useNegotiationSavings();
  const supplierData = useSupplierData();
  const ratingFor = (name) => supplierData.summary.get(keyOf(name)) || null;

  const groups = useMemo(() => {
    const map = new Map();
    quotations.forEach((q) => {
      const key = q.requestId || 'other';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(q);
    });
    return [...map.entries()].map(([requestId, quotes]) => {
      const request = requests.find((r) => r.id === requestId);
      const live = quotes.filter((q) => q.status !== 'Rejected');
      const totals = live.map((q) => Number(q.total) || Infinity);
      const minTotal = Math.min(...totals);
      const ds = live.map(days).filter((d) => d != null);
      const minDays = ds.length ? Math.min(...ds) : null;
      const scores = live.map((q) => q.aiAnalysis?.compliance?.score ?? -1);
      const maxScore = Math.max(...scores);
      // AI pick: best requirement match, then cheapest
      const pick = live
        .filter((q) => q.aiAnalysis && q.aiAnalysis.compliance?.verdict !== 'mismatch')
        .sort((a, b) => (b.aiAnalysis.compliance.score - a.aiAnalysis.compliance.score) || (Number(a.total) - Number(b.total)))[0];
      return { requestId, request, quotes, minTotal, minDays, maxScore, pick };
    });
  }, [quotations, requests]);

  const weak = (q) => {
    const a = q.aiAnalysis;
    return a && (a.compliance?.verdict === 'mismatch' || a.recommendation === 'reject' || a.price?.vsBudget === 'above');
  };

  async function analyze(q) {
    if (!q.filePath) return;
    setBusy((b) => ({ ...b, [q.id]: true }));
    try {
      const { analysis } = await callAI({ action: 'analyze_quote', filePath: q.filePath, requestId: q.requestId });
      saveAnalysis(q.id, analysis);
      setOpen((o) => ({ ...o, [q.id]: true }));
      notify?.(`Volt analysed ${q.id}.`);
    } catch (err) {
      notify?.(`AI analysis failed: ${err.message}`);
    } finally {
      setBusy((b) => ({ ...b, [q.id]: false }));
    }
  }

  const weakCount = quotations.filter(weak).length;
  const approved = (q) => ['Approved by Admin', 'Approved by AI'].includes(q.status);
  const actionable = (q) => ['Submitted', 'On Hold'].includes(q.status) || approved(q);

  return (
    <>
      <PageHeading
        title="Supplier Quotations &amp; Offers"
        subtitle="Offers are grouped per request and compared side by side. Volt reads each quotation PDF and checks it against your requirements."
        eyebrow="COMMERCIAL EVALUATION"
      />

      {isManager && (
        <section className="ng-savings" aria-label="Saved by negotiation">
          <span className="ai-spark">✦</span>
          <div>
            <small>Saved by Volt Negotiator</small>
            <strong>{money(savings.saved)}</strong>
            <em>First price minus final price of accepted quotations · {savings.deals} deal{savings.deals === 1 ? '' : 's'} · {savings.open} negotiation{savings.open === 1 ? '' : 's'} open</em>
          </div>
        </section>
      )}

      <div className="ev-tabs" role="tablist" aria-label="Supplier evaluation">
        <button type="button" role="tab" aria-selected={tab === 'offers'} className={tab === 'offers' ? 'on' : ''} onClick={() => setTab('offers')}>Compare offers &amp; risk</button>
        <button type="button" role="tab" aria-selected={tab === 'ratings'} className={tab === 'ratings' ? 'on' : ''} onClick={() => setTab('ratings')}>
          Supplier ratings ⭐
        </button>
      </div>

      {tab === 'ratings' && <SupplierRatings data={supplierData} money={money} notify={notify} />}

      {tab === 'offers' && <>

      {weakCount > 0 && (
        <label className="ai-filter">
          <input type="checkbox" checked={hideWeak} onChange={(e) => setHideWeak(e.target.checked)} />
          Hide offers Volt flagged (over budget, not meeting requirements) · {weakCount}
        </label>
      )}

      {!groups.length && (
        <Card className="empty-state"><h2>No quotations yet</h2><p>Publish an approved request to suppliers and their offers will appear here.</p></Card>
      )}

      {groups.map(({ requestId, request, quotes, minTotal, minDays, maxScore, pick }) => {
        const shown = quotes.filter((q) => !(hideWeak && weak(q)));
        const sheets = compareSheet(quotes, request, ratingFor, money);
        const liveQuotes = quotes.filter((x) => !['Rejected', 'Revision Requested'].includes(x.status));
        return (
          <Card className="ai-group" key={requestId}>
            <div className="ai-group-head">
              <div>
                <small>{requestId}</small>
                <h2>{request?.title || quotes[0]?.requestTitle || 'Request'}</h2>
                {request && <p>Budget {money(request.cost)} · {request.quantity} {request.unit} · needed by {request.requiredDate || '—'}</p>}
              </div>
              <span className="ai-count">{quotes.length} offer{quotes.length === 1 ? '' : 's'}</span>
            </div>

            {pick && quotes.length > 1 && (
              <p className="ai-pick">✦ Volt&apos;s pick: <b>{pick.supplierName}</b> ({pick.id}), {pick.aiAnalysis.compliance.score}% match at {money(pick.total, pick.currency)}</p>
            )}

            <div className="rk-toggle-row">
              <button type="button" className={`rk-toggle ${sheetOpen[requestId] ? 'on' : ''}`} onClick={() => setSheetOpen((o) => ({ ...o, [requestId]: !o[requestId] }))} aria-expanded={!!sheetOpen[requestId]}>
                <span aria-hidden="true">🟢🟡🔴</span> {sheetOpen[requestId] ? 'Hide risk sheet' : 'Compare risk sheet'}
              </button>
              {sheets.length > 1 && !sheetOpen[requestId] && <small>Best choice: <b>{sheets[0].q.supplierName}</b> · {sheets[0].score}/100</small>}
            </div>
            {sheetOpen[requestId] && <RiskTable sheets={sheets} money={money} />}

            <div className="ai-table-wrap">
              <table className="ai-table">
                <thead>
                  <tr>
                    <th scope="col">Supplier</th>
                    <th scope="col">Total</th>
                    <th scope="col">Delivery</th>
                    <th scope="col">Warranty</th>
                    <th scope="col">AI check</th>
                    <th scope="col">Status</th>
                    <th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((q) => {
                    const a = q.aiAnalysis;
                    const v = a?.compliance ? VERDICT[a.compliance.verdict] : null;
                    const p = a?.price ? PRICE[a.price.vsBudget] : null;
                    const r = a?.recommendation ? RECO[a.recommendation] : null;
                    const d = days(q);
                    const live = q.status !== 'Rejected';
                    return (
                      <Fragment key={q.id}>
                        <tr className={weak(q) ? 'is-weak' : ''}>
                          <td>
                            <strong>{q.supplierName}</strong>
                            {(() => { const rt = ratingFor(q.supplierName); return rt ? <span className="rk-rating"><Stars value={rt.avg} size={11} /> {rt.avg.toFixed(1)} ({rt.count})</span> : <span className="rk-rating rk-new">New supplier</span>; })()}
                            <small>{q.id}</small>
                          </td>
                          <td className={live && Number(q.total) === minTotal && quotes.length > 1 ? 'best' : ''}>
                            {money(q.total, q.currency)}{live && Number(q.total) === minTotal && quotes.length > 1 && <em>Lowest</em>}
                          </td>
                          <td className={live && d != null && d === minDays && quotes.length > 1 ? 'best' : ''}>
                            {q.delivery || '—'}{live && d != null && d === minDays && quotes.length > 1 && <em>Fastest</em>}
                          </td>
                          <td>{q.warranty || '—'}</td>
                          <td>
                            {a ? (
                              <div className="ai-badges">
                                {v && <span className={`ai-badge ${v.tone} ${a.compliance.score === maxScore && quotes.length > 1 ? 'top' : ''}`}>{a.compliance.score}% · {v.label}</span>}
                                {p && <span className={`ai-badge ${p.tone}`}>{p.label}</span>}
                                {r && <span className={`ai-badge ${r.tone}`}>{r.label}</span>}
                              </div>
                            ) : q.filePath ? (
                              <button type="button" className="ai-link" onClick={() => analyze(q)} disabled={busy[q.id]}>
                                {busy[q.id] ? 'Reading PDF…' : '✦ Analyze PDF'}
                              </button>
                            ) : <small className="ai-muted">No PDF attached</small>}
                          </td>
                          <td><StatusPill status={q.status} /></td>
                          <td className="ai-actions">
                            <button type="button" className="ai-link" onClick={() => setRiskOpen((o) => ({ ...o, [q.id]: !o[q.id] }))}>{riskOpen[q.id] ? 'Hide risk' : 'Risk'}</button>
                            {isManager && (NEG_OPEN.includes(q.status) || negotiations.byQuote[q.id]) && (
                              <button type="button" className="ai-link" onClick={() => setNegOpen((o) => ({ ...o, [q.id]: !o[q.id] }))}>{negOpen[q.id] ? 'Hide negotiation' : '✦ Negotiate with Volt'}</button>
                            )}
                            {!isManager && negotiations.byQuote[q.id] && <span className={`ai-badge ${NEG_STATUS[negotiations.byQuote[q.id].status].tone}`}>{NEG_STATUS[negotiations.byQuote[q.id].status].label}</span>}
                            {a && <button type="button" className="ai-link" onClick={() => setOpen((o) => ({ ...o, [q.id]: !o[q.id] }))}>{open[q.id] ? 'Hide' : 'Details'}</button>}
                            {q.filePath && <button type="button" className="ai-link" onClick={() => openQuotePdf(q.filePath).catch((e) => notify?.(e.message))}>PDF</button>}
                          </td>
                        </tr>
                        {(open[q.id] || riskOpen[q.id] || negOpen[q.id] || actionable(q)) && (
                          <tr className="ai-row-detail">
                            <td colSpan={7}>
                              {isManager && negOpen[q.id] && <NegotiationPanel q={q} neg={negotiations.byQuote[q.id]} money={money} notify={notify} Button={Button} onChange={negotiations.reload} />}
                              {riskOpen[q.id] && <RiskCard sheet={{ q, ...riskSheet(q, liveQuotes.length ? liveQuotes : [q], request, ratingFor(q.supplierName), money) }} />}
                              {open[q.id] && a && (
                                <div className="ai-detail">
                                  {a.summary && <p className="ai-summary">{a.summary}</p>}
                                  <AnalysisLists analysis={a} />
                                </div>
                              )}
                              {isManager && ['Submitted', 'On Hold'].includes(q.status) && (
                                <div className="approval-buttons">
                                  <Button variant="danger-outline" onClick={() => decide(q.id, 'Rejected')}>Reject</Button>
                                  {q.status !== 'On Hold' && <Button variant="outline" onClick={() => decide(q.id, 'On Hold')}>Put on hold</Button>}
                                  <Button variant="outline" onClick={() => decide(q.id, 'Revision Requested')}>Request revision</Button>
                                  <Button variant="success" onClick={() => decide(q.id, 'Approved by Admin')}>Approve</Button>
                                </div>
                              )}
                              {!isManager && ['Submitted', 'On Hold'].includes(q.status) && (
                                <p className="ai-waiting">{q.status === 'On Hold' ? 'The admin put this offer on hold for now.' : 'Waiting for admin approval.'} You can accept it once the admin approves.</p>
                              )}
                              {q.status === 'Approved by AI' && (
                                <p className="ai-approved">✦ Approved automatically by Volt AI: the offer matches the request{a?.compliance?.score != null ? ` (${a.compliance.score}% match)` : ''}.</p>
                              )}
                              {!isManager && approved(q) && (
                                <div className="approval-buttons">
                                  <Button variant="success" onClick={() => decide(q.id, 'Accepted')}>Accept &amp; issue PO</Button>
                                </div>
                              )}
                              {isManager && approved(q) && (
                                <p className="ai-waiting">Approved. Waiting for the employee to accept it and issue the purchase order.</p>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
      </>}
    </>
  );
}
