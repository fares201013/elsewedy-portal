// Volt AI — one Edge Function, three jobs:
//   chat           : the assistant answers questions about the user's own data
//   analyze_quote  : reads a supplier PDF, extracts terms, checks it against the request
//   screen_quote   : approves a matching offer, rejects a mismatch, sends the rest to the admin
//   draft_request  : turns a description and/or the request PDF into a filled purchase request
//
// Models run through the Khabeer API (OpenAI Responses format), one model for everything.
// Every database read uses the caller's own login, so row level security
// decides what the AI can see: a supplier's assistant never sees other suppliers.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { extractText, getDocumentProxy } from 'npm:unpdf@0.12.1';

const GATEWAY = 'https://api.5abeer.ai/v1/responses';
const KEY_NAME = 'KHABEER_API_KEY';
const FAST = 'claude-sonnet-5.5';
const SMART = 'claude-sonnet-5.5';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// The key comes from the function's secrets, or from the locked app_secrets
// table (set by staff inside the portal; readable only with the service role).
let cachedKey: string | null = null;
async function gatewayKey() {
  const env = Deno.env.get(KEY_NAME);
  if (env) return env;
  if (cachedKey) return cachedKey;
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data } = await admin.from('app_secrets').select('value').eq('name', KEY_NAME).maybeSingle();
  cachedKey = data?.value || null;
  return cachedKey;
}

async function claude(model: string, system: string, messages: unknown[], maxTokens = 1200) {
  const key = await gatewayKey();
  if (!key) throw new Error('AI_NOT_CONFIGURED');
  // Convert Anthropic-style messages into Responses API input items.
  const input = (messages as any[]).map((m) => {
    if (typeof m.content === 'string') return { role: m.role, content: m.content };
    return {
      role: m.role,
      content: m.content.map((b: any) => {
        if (b.type === 'document') {
          return { type: 'input_file', filename: 'quotation.pdf', file_data: `data:${b.source.media_type};base64,${b.source.data}` };
        }
        return { type: 'input_text', text: b.text };
      }),
    };
  });
  const res = await fetch(GATEWAY, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, instructions: system, input, max_output_tokens: maxTokens }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { cachedKey = null; throw new Error('AI_KEY_REJECTED'); }
  if (!res.ok) throw new Error(data?.message || data?.error?.message || `AI request failed (${res.status})`);
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text.trim();
  const parts: string[] = [];
  for (const item of data.output || []) {
    if (item.type === 'message') for (const c of item.content || []) if (c.text) parts.push(c.text);
  }
  return parts.join('\n').trim();
}

function parseJson(text: string) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('The AI did not return structured data.');
  return JSON.parse(text.slice(start, end + 1));
}

const short = (s: unknown, n = 160) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

// ---------- chat ----------
async function chat(db: ReturnType<typeof createClient>, profile: Record<string, string>, body: any) {
  const [{ data: reqs }, { data: quotes }, { data: orders }] = await Promise.all([
    db.from('purchase_requests').select('payload, created_at').order('created_at', { ascending: false }).limit(150),
    db.from('quotations').select('payload, status, created_at').order('created_at', { ascending: false }).limit(150),
    db.from('purchase_orders').select('payload, status, created_at').order('created_at', { ascending: false }).limit(150),
  ]);
  const R = (reqs || []).map((r: any) => r.payload);
  const Q = (quotes || []).map((r: any) => ({ ...r.payload, status: r.status || r.payload?.status }));
  const O = (orders || []).map((r: any) => ({ ...r.payload, status: r.status || r.payload?.status }));

  const snapshot = {
    today: new Date().toISOString().slice(0, 10),
    requests: R.map((r: any) => ({
      id: r.id, title: r.title, item: short(r.item, 80), category: r.category, status: r.status,
      cost: r.cost, priority: r.priority, department: r.department, employee: r.employee,
      submitted: r.date || r.submittedAt, required: r.requiredDate, publishedToSuppliers: !!r.visibleToSuppliers,
    })),
    quotations: Q.map((q: any) => ({
      id: q.id, requestId: q.requestId, supplier: q.supplierName, status: q.status, total: q.total,
      currency: q.currency || 'EGP', delivery: q.delivery || q.deliveryDays, submitted: q.submittedAt,
      ai: q.aiAnalysis ? { verdict: q.aiAnalysis.compliance?.verdict, score: q.aiAnalysis.compliance?.score } : undefined,
    })),
    purchaseOrders: O.map((o: any) => ({
      id: o.id, requestId: o.requestId, quotationId: o.quotationId, supplier: o.supplierName, status: o.status,
      total: o.total, expectedDelivery: o.expectedDelivery, carrier: o.carrier || undefined,
    })),
  };

  const roleName = profile.role === 'manager' ? 'admin' : profile.role;
  const system = `You are Volt, the friendly robot assistant inside the Elsewedy Electric Procurement & Supplier Portal (built by Team Nexora).
You are talking to ${profile.full_name} (${roleName}${profile.company ? `, ${profile.company}` : ''}).

How the process works: only an employee creates a purchase request ("Under Review"), every field filled, a PDF is optional -> only the admin (manager) approves or rejects it -> an approved request is published to suppliers automatically -> a supplier submits a quotation with its PDF -> Volt AI checks it first ("AI Screening"): offers that score 80% or more and are within budget are approved by Volt itself ("Approved by AI") and go straight to the employee, offers that do not match are rejected automatically, and the uncertain ones become "Submitted" = waiting for the admin -> the admin approves ("Approved by Admin"), puts on hold ("On Hold"), rejects, or asks for a revision -> the employee accepts an approved quotation (by AI or admin), which creates a purchase order -> the supplier moves the order through confirmation, preparation, packaging, shipping and delivery -> the employee confirms receipt and the order is completed.

Rules:
- Answer ONLY from the data below. If something is not in the data, say you can't see it. Never invent numbers or records.
- Reply in the same language the user writes in (Egyptian Arabic if they write Arabic, English if English).
- Be short, warm and clear: a sentence or two, or a tight list. Count exactly. Mention IDs (PR-…, QT-…, PO-…) so they can find things.
- For "where is X" questions, say its current stage and what happens next and who has to act.
- If an employee asks what to buy, recommend right-sized specs for the use (no overkill, no under-spec) with a realistic EGP price, and suggest they use "Fill the form with Volt" on Create Request (they can also upload a PDF there and Volt fills the form from it).
- You only see what this user is allowed to see.

Live portal data (JSON):
${JSON.stringify(snapshot)}`;

  const history = (Array.isArray(body.messages) ? body.messages : [])
    .slice(-12)
    .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m: any) => ({ role: m.role, content: m.content.slice(0, 2000) }));
  if (!history.length || history[history.length - 1].role !== 'user') throw new Error('Send a question.');
  const reply = await claude(FAST, system, history, 800);
  return { reply };
}

// ---------- analyze a quotation PDF ----------
const adminClient = () =>
  createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

async function loadRequestPayload(db: ReturnType<typeof createClient>, requestId: string | undefined, fallback: any) {
  let request: any = fallback || null;
  if (requestId) {
    const { data } = await db.from('purchase_requests').select('payload').eq('id', requestId).maybeSingle();
    if (data?.payload) request = data.payload;
  }
  return request;
}

async function loadRequest(db: ReturnType<typeof createClient>, requestId: string | undefined, fallback: any) {
  const request = await loadRequestPayload(db, requestId, fallback);
  return request ? {
    id: request.id, title: request.title, item: request.item, description: request.description,
    quantity: request.quantity, unit: request.unit, budget: request.cost, requiredDate: request.requiredDate,
    location: request.location, technicalSpecs: request.technicalSpecs, notes: request.notes, justification: request.justification,
  } : null;
}

// Reads the text of a PDF in storage (the AI gateway does not pass PDF attachments through).
async function pdfText(db: ReturnType<typeof createClient>, path: string) {
  const { data: file, error } = await db.storage.from('quotation-files').download(path);
  if (error || !file) throw new Error(`Could not read the PDF: ${error?.message || 'not found'}`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > 10 * 1024 * 1024) throw new Error('The PDF is larger than 10 MB.');
  try {
    const doc = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(doc, { mergePages: true });
    return String(Array.isArray(text) ? text.join('\n') : text || '').replace(/[ \t]+/g, ' ').trim();
  } catch { return ''; }
}

async function analyzeFile(db: ReturnType<typeof createClient>, path: string, requestId: string | undefined, fallback: any) {
  if (!path) throw new Error('No PDF was uploaded.');
  const docText = await pdfText(db, path);
  const raw = await loadRequestPayload(db, requestId, fallback);
  const req = await loadRequest(db, requestId, fallback);
  // the employee's own request document (RFQ / spec sheet), so the offer is checked against it too
  let requestDoc = '';
  if (raw?.attachmentPath) { try { requestDoc = await pdfText(db, raw.attachmentPath); } catch { requestDoc = ''; } }
  if (docText.length < 20) {
    // scanned image or broken file: never guess, let a person review it
    return {
      unreadable: true,
      extracted: {},
      compliance: { score: null, verdict: 'unknown', met: [], missing: [], risks: ['Volt could not read text from this PDF (scanned image or protected file). Review it manually.'] },
      price: { vsBudget: 'unknown', note: 'Not read' },
      summary: 'Volt could not read this PDF, so it needs a manual review.',
      recommendation: 'negotiate',
      analyzedAt: new Date().toISOString(),
    };
  }

  const system = `You are a strict procurement analyst at Elsewedy Electric. You read supplier quotation PDFs, extract the commercial terms and check them against the purchase request. Be factual: only report what the PDF actually says. Reply with JSON only, no prose.`;
  const prompt = `Purchase request the quotation answers:
${req ? JSON.stringify(req) : '(not provided)'}
${requestDoc ? `
The employee's request document (text of the RFQ / specification PDF attached to the request). Treat its requirements as binding too:
"""
${requestDoc.slice(0, 20000)}
"""
` : ''}
Quotation document (text extracted from the supplier's PDF):
"""
${docText.slice(0, 40000)}
"""

Read the quotation above and return exactly this JSON shape:
{
  "extracted": {
    "supplier": string|null, "product": string|null, "brand": string|null, "model": string|null,
    "quantity": number|null, "unit": string|null,
    "unitPrice": number|null, "total": number|null, "currency": string|null,
    "deliveryDays": number|null, "deliveryText": string|null, "paymentTerms": string|null,
    "warranty": string|null, "validity": string|null, "conditions": string|null, "specs": string|null
  },
  "compliance": {
    "score": 0-100, "verdict": "match" | "partial" | "mismatch",
    "met": [short strings: requirements the offer clearly satisfies],
    "missing": [short strings: requirements not met or not mentioned],
    "risks": [short strings: anything worrying, e.g. vague delivery, short warranty, missing certificate]
  },
  "price": { "vsBudget": "below" | "within" | "above" | "unknown", "note": short string },
  "requestDocChecked": true | false (true if you compared against the employee's request document),
  "summary": "two short sentences an employee can read in 5 seconds",
  "recommendation": "accept" | "negotiate" | "reject"
}
Use "mismatch" only when the offer is clearly for a different product, cannot meet the core requirement (wrong type, far too few units, missing essential specs), or the PDF is not a quotation at all. Small gaps are "partial".
"within" means up to 10% above budget. Use numbers without thousands separators.`;

  const text = await claude(SMART, system, [{ role: 'user', content: prompt }], 1800);
  const analysis = parseJson(text);
  analysis.analyzedAt = new Date().toISOString();
  analysis.model = SMART;
  if (requestId) {
    await adminClient().from('quote_analyses').upsert({ file_path: path, request_id: requestId, analysis });
  }
  return analysis;
}

async function analyzeQuote(db: ReturnType<typeof createClient>, body: any) {
  const analysis = await analyzeFile(db, String(body.filePath || ''), body.requestId, body.request);
  return { analysis };
}

// ---------- Volt screens a submitted quotation ----------
async function screenQuote(db: ReturnType<typeof createClient>, body: any) {
  const id = String(body.quotationId || '');
  if (!id) throw new Error('No quotation id.');
  let row: any = null;
  for (let i = 0; i < 8 && !row; i++) {
    const { data } = await db.from('quotations').select('id, status, file_path, request_id, payload').eq('id', id).maybeSingle();
    row = data;
    if (!row) await new Promise((r) => setTimeout(r, 750));
  }
  if (!row) throw new Error('The quotation was not saved yet. Try again in a moment.');
  if (row.status !== 'AI Screening') return { status: row.status };

  const admin = adminClient();
  const payload = row.payload || {};
  let analysis: any = null;
  const { data: cached } = await admin.from('quote_analyses').select('analysis')
    .eq('file_path', row.file_path).eq('request_id', row.request_id).maybeSingle();
  analysis = cached?.analysis || null;
  if (!analysis) {
    try { analysis = await analyzeFile(db, row.file_path, row.request_id, null); } catch { analysis = null; }
  }

  const at = new Date().toISOString();
  // the PDF text was read: a document that is not a quotation for this request is a real mismatch
  const readable = Boolean(analysis) && !analysis.unreadable;
  const verdict = analysis?.compliance?.verdict;
  const rejected = readable && verdict === 'mismatch';
  // Volt approves by itself when the offer scores 80%+ and is not over budget;
  // lower scores and unreadable PDFs go to the admin, a mismatch is rejected
  const score = Number(analysis?.compliance?.score);
  const approved = readable && !rejected && Number.isFinite(score) && score >= 80 && analysis?.price?.vsBudget !== 'above';
  const status = rejected ? 'Rejected' : approved ? 'Approved by AI' : 'Submitted';
  const reasons = (analysis?.compliance?.missing || []).slice(0, 4).join('; ');
  const next = {
    ...payload,
    status,
    aiAnalysis: analysis || payload.aiAnalysis,
    aiCheck: !readable ? 'unavailable' : rejected ? 'rejected' : approved ? 'approved' : 'needs-review',
    ...(approved ? { approvedBy: 'Volt AI', approvedAt: new Date().toISOString() } : {}),
    ...(rejected ? {
      rejectedBy: 'Volt AI',
      feedback: `Rejected automatically by Volt AI: ${analysis.summary || 'the offer does not match the request.'}${reasons ? ` Missing: ${reasons}.` : ''}`,
    } : {}),
    history: [...(payload.history || []), {
      status,
      at,
      by: !readable ? 'Volt AI could not read the PDF · sent for manual review'
        : approved ? 'Volt AI · matches the request, approved automatically'
        : rejected ? 'Volt AI · automatic check'
        : 'Volt AI · needs a decision, sent to the admin',
    }],
  };
  const { error } = await admin.from('quotations').update({ status, payload: next }).eq('id', id);
  if (error) throw new Error(error.message);
  return { status, analysis };
}

// ---------- draft a purchase request from a description ----------
async function draftRequest(db: ReturnType<typeof createClient>, userId: string, body: any) {
  const text = String(body.text || '').slice(0, 3000);
  const filePath = String(body.filePath || '');
  let docText = '';
  if (filePath) {
    // only the employee's own uploads can be read here
    if (!filePath.startsWith(`${userId}/`)) throw new Error('You can only use your own PDF.');
    docText = await pdfText(db, filePath);
    if (docText.length < 20 && !text.trim()) throw new Error('Volt could not read text from this PDF (scanned image?). Describe the need in words instead.');
  }
  if (!text.trim() && !docText) throw new Error('Describe what you need or upload a PDF first.');
  const categories = ['Electrical Supplies', 'IT Equipment', 'Office Supplies', 'Network Equipment', 'Operations'];
  const system = `You are Volt, a senior procurement advisor at Elsewedy Electric in Egypt. You turn a short need into a complete, right-sized purchase request.
Right-sizing matters most: pick the specifications that fit what the items will actually be used for, at the best value. Never over-spec (no gaming laptops for Word and Excel, no server-grade gear for a small office) and never under-spec (no 8 GB RAM for engineers running CAD). If the use is not stated, assume the most common use for that department and say so in assumptions.
Prices are realistic current Egyptian market prices in EGP for business purchases. Reply with JSON only.`;
  const prompt = `${text.trim() ? `Need (Arabic or English): """${text}"""` : 'The employee did not write a description; use the document below.'}
${docText ? `
Request document the employee uploaded (text extracted from the PDF: RFQ, BOM or spec sheet). Take quantities, specs, dates and location from it when it states them:
"""
${docText.slice(0, 25000)}
"""
` : ''}
Today is ${new Date().toISOString().slice(0, 10)}.
Write every field in professional English and fill ALL of them, none empty.
Return exactly:
{ "title": string, "category": one of ${JSON.stringify(categories)}, "item": string (product name with the key spec),
  "description": string (one line: what it is and what it is for),
  "quantity": number, "unit": "Piece"|"Box"|"Set"|"Meter"|"Service",
  "unitPrice": number (EGP per unit, realistic), "cost": number (total EGP),
  "priority": "Low"|"Medium"|"High"|"Urgent", "requiredDate": "YYYY-MM-DD",
  "location": string, "justification": string,
  "technicalSpecs": string (the recommended spec sheet, one spec per line, e.g. CPU, RAM, storage, screen, OS, warranty),
  "notes": string (delivery / receiving notes),
  "advice": string (2-3 short sentences, in the same language the user wrote in: why these specs fit the use and keep the price sensible, and what you deliberately avoided),
  "assumptions": [short strings: anything you had to guess] }`;
  const out = await claude(FAST, system, [{ role: 'user', content: prompt }], 1400);
  return { draft: parseJson(out) };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  try {
    const auth = req.headers.get('Authorization') || '';
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false },
    });
    const { data: userData, error: userError } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
    if (userError || !userData?.user) return json({ error: 'Please sign in again.' }, 401);
    const { data: profile } = await db.from('profiles').select('*').eq('id', userData.user.id).maybeSingle();
    if (!profile) return json({ error: 'No profile for this account.' }, 403);

    const body = await req.json().catch(() => ({}));
    if (body.action === 'chat') return json(await chat(db, profile, body));
    if (body.action === 'analyze_quote') return json(await analyzeQuote(db, body));
    if (body.action === 'screen_quote') return json(await screenQuote(db, body));
    if (body.action === 'draft_request') {
      if (profile.role !== 'employee') return json({ error: 'Only employees can draft purchase requests.' }, 403);
      return json(await draftRequest(db, userData.user.id, body));
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (err) {
    return json({ error: (err as Error).message || String(err) }, 500);
  }
});
