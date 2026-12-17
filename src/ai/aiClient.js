import { supabase } from '../lib/supabase.js';

// Calls the `ai` Edge Function and turns any failure into a readable message.
export async function callAI(body) {
  const { data: s } = await supabase.auth.getSession();
  if (!s?.session) throw new Error('Sign in first.');
  const { data, error } = await supabase.functions.invoke('ai', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

// Upload a quotation PDF into the private bucket (folder = the user's id).
export async function uploadQuotePdf(file, requestId) {
  if (!file) throw new Error('Choose a PDF file.');
  if (file.type && file.type !== 'application/pdf') throw new Error('Only PDF files are supported.');
  if (file.size > 10 * 1024 * 1024) throw new Error('The PDF must be smaller than 10 MB.');
  const { data: u } = await supabase.auth.getUser();
  if (!u?.user) throw new Error('Sign in first.');
  const safe = String(requestId || 'quote').replace(/[^A-Za-z0-9-]/g, '');
  const path = `${u.user.id}/${safe}-${Date.now()}.pdf`;
  const { error } = await supabase.storage.from('quotation-files').upload(path, file, { contentType: 'application/pdf', upsert: false });
  if (error) throw new Error(error.message);
  return path;
}

export async function openQuotePdf(path) {
  const { data, error } = await supabase.storage.from('quotation-files').createSignedUrl(path, 600);
  if (error) throw new Error(error.message);
  window.open(data.signedUrl, '_blank', 'noopener');
}

export const VERDICT = {
  match: { label: 'Meets requirements', tone: 'ok' },
  partial: { label: 'Partly meets', tone: 'warn' },
  mismatch: { label: 'Does not meet', tone: 'bad' },
};
export const PRICE = {
  below: { label: 'Under budget', tone: 'ok' },
  within: { label: 'Within budget', tone: 'ok' },
  above: { label: 'Over budget', tone: 'bad' },
  unknown: { label: 'Budget unknown', tone: 'mute' },
};
export const RECO = {
  accept: { label: 'AI: accept', tone: 'ok' },
  negotiate: { label: 'AI: negotiate', tone: 'warn' },
  reject: { label: 'AI: reject', tone: 'bad' },
};
