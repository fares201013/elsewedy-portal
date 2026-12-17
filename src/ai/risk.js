/*
  Risk sheet scoring. Every factor of an offer gets a light:
    green  = best / safe
    yellow = acceptable, worth a look
    red    = not suitable / risky
  Lights compare the offer to the other offers for the same request, to the request
  itself (budget, required date) and to the supplier's history (ratings).
*/

export const LIGHT = {
  green: { label: 'Best', tone: 'green' },
  yellow: { label: 'OK', tone: 'yellow' },
  red: { label: 'Risky', tone: 'red' },
};

const WEIGHTS = { price: 25, delivery: 20, match: 25, rating: 15, warranty: 10, payment: 5 };
const POINTS = { green: 2, yellow: 1, red: 0 };

export const deliveryDays = (q) => {
  const a = q.aiAnalysis?.extracted?.deliveryDays;
  if (a) return Number(a);
  const m = String(q.delivery || '').match(/(\d+)[\s-]*(business\s*|working\s*)?(day|week|month)/i);
  if (!m) return null;
  const n = Number(m[1]);
  return /week/i.test(m[3]) ? n * 7 : /month/i.test(m[3]) ? n * 30 : n;
};

export const warrantyMonths = (q) => {
  const text = String(q.warranty || q.aiAnalysis?.extracted?.warranty || '');
  const m = text.match(/(\d+(?:\.\d+)?)[\s-]*(year|yr|month|mo)/i);
  if (!m) return null;
  return /y/i.test(m[2]) ? Number(m[1]) * 12 : Number(m[1]);
};

const daysUntil = (date) => {
  if (!date) return null;
  const t = new Date(date).getTime();
  if (Number.isNaN(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
};

/* one offer's sheet, given the other live offers for the same request */
export function riskSheet(q, peers, request, rating, money) {
  const rows = [];
  const total = Number(q.total) || 0;
  const totals = peers.map((p) => Number(p.total)).filter((n) => n > 0);
  const minTotal = totals.length ? Math.min(...totals) : total;
  const budget = Number(request?.cost) || 0;

  // price
  {
    let light = 'green';
    let why;
    if (budget && total > budget * 1.1) { light = 'red'; why = `${money(total, q.currency)} is over the ${money(budget)} budget`; }
    else if (peers.length > 1 && total > minTotal * 1.2) { light = 'red'; why = `${Math.round((total / minTotal - 1) * 100)}% more than the cheapest offer`; }
    else if (peers.length > 1 && total > minTotal * 1.05) { light = 'yellow'; why = `${Math.round((total / minTotal - 1) * 100)}% above the cheapest offer`; }
    else if (budget && total > budget) { light = 'yellow'; why = 'Slightly over budget'; }
    else why = peers.length > 1 ? 'Lowest price of all offers' : budget ? 'Within budget' : 'Only offer so far';
    rows.push({ key: 'price', label: 'Price', value: money(total, q.currency), light, why });
  }

  // delivery
  {
    const d = deliveryDays(q);
    const ds = peers.map(deliveryDays).filter((n) => n != null);
    const minD = ds.length ? Math.min(...ds) : d;
    const left = daysUntil(request?.requiredDate);
    let light; let why;
    if (d == null) { light = 'yellow'; why = 'Delivery time not stated clearly'; }
    else if (left != null && d > left) { light = 'red'; why = `Arrives ${d - left} day(s) after the required date`; }
    else if (ds.length > 1 && d > minD * 2) { light = 'red'; why = `${d} days vs ${minD} for the fastest`; }
    else if (ds.length > 1 && d > minD * 1.25) { light = 'yellow'; why = `${d - minD} day(s) slower than the fastest`; }
    else { light = 'green'; why = left != null ? `On time (${left - d} day(s) to spare)` : 'Fastest delivery'; }
    rows.push({ key: 'delivery', label: 'Delivery', value: d != null ? `${d} days` : (q.delivery || '—'), light, why });
  }

  // Volt requirement match
  {
    const s = q.aiAnalysis?.compliance?.score;
    let light; let why;
    if (s == null) { light = 'yellow'; why = 'Volt has not checked this PDF yet'; }
    else if (s >= 80) { light = 'green'; why = 'Meets the requirements'; }
    else if (s >= 50) { light = 'yellow'; why = 'Partly meets the requirements'; }
    else { light = 'red'; why = 'Does not meet the requirements'; }
    rows.push({ key: 'match', label: 'Volt match', value: s != null ? `${s}%` : '—', light, why });
  }

  // supplier track record
  {
    let light; let why;
    if (!rating || !rating.count) { light = 'yellow'; why = 'New supplier, no ratings yet'; }
    else if (rating.avg >= 4) { light = 'green'; why = `Rated ${rating.avg.toFixed(1)}★ over ${rating.count} delivery(ies)`; }
    else if (rating.avg >= 3) { light = 'yellow'; why = `Average rating ${rating.avg.toFixed(1)}★`; }
    else { light = 'red'; why = `Low rating ${rating.avg.toFixed(1)}★ from past orders`; }
    rows.push({ key: 'rating', label: 'Track record', value: rating?.count ? `${rating.avg.toFixed(1)}★ (${rating.count})` : 'New', light, why });
  }

  // warranty
  {
    const w = warrantyMonths(q);
    let light; let why;
    if (w == null) { light = 'yellow'; why = 'Warranty not clear'; }
    else if (w >= 24) { light = 'green'; why = 'Long warranty'; }
    else if (w >= 12) { light = 'yellow'; why = 'Standard warranty'; }
    else { light = 'red'; why = 'Short warranty'; }
    rows.push({ key: 'warranty', label: 'Warranty', value: q.warranty || '—', light, why });
  }

  // payment terms
  {
    const t = String(q.payment || q.aiAnalysis?.extracted?.paymentTerms || '');
    let light; let why;
    if (!t) { light = 'yellow'; why = 'Payment terms not stated'; }
    else if (/100\s*%|full(y)?\s*(in\s*)?advance|prepay|before (delivery|shipping)/i.test(t)) { light = 'red'; why = 'Full payment before delivery'; }
    else if (/advance|upfront|deposit|down\s*payment/i.test(t)) { light = 'yellow'; why = 'Part paid in advance'; }
    else { light = 'green'; why = 'Pay after delivery'; }
    rows.push({ key: 'payment', label: 'Payment', value: t || '—', light, why });
  }

  const max = Object.values(WEIGHTS).reduce((a, b) => a + b, 0) * 2;
  const score = Math.round((rows.reduce((sum, r) => sum + WEIGHTS[r.key] * POINTS[r.light], 0) / max) * 100);
  const overall = score >= 75 ? 'green' : score >= 50 ? 'yellow' : 'red';
  const risk = overall === 'green' ? 'Low risk' : overall === 'yellow' ? 'Medium risk' : 'High risk';
  return { rows, score, overall, risk };
}

/* all offers for one request, ranked best first */
export function compareSheet(quotes, request, ratingFor, money) {
  const live = quotes.filter((q) => !['Rejected', 'Revision Requested'].includes(q.status));
  const sheets = live.map((q) => ({ q, ...riskSheet(q, live, request, ratingFor(q.supplierName), money) }));
  sheets.sort((a, b) => (b.score - a.score) || (Number(a.q.total) - Number(b.q.total)));
  return sheets;
}
