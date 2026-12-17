import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { SpeechRecognitionApi } from './useHeyVolt.js';

/*
  Volt's chat window. Opens from the robot in the corner, closes with ✕.
  Questions go to the `ai` Edge Function, which answers from the live
  database using the signed-in user's own permissions.
*/

const SUGGESTIONS = {
  staff: [
    'How many requests are pending approval?',
    'عندنا كام طلب Approved؟',
    'Which quotations are waiting for my decision?',
    'Where is the cables request now?',
  ],
  supplier: [
    'Which requests can I quote on?',
    'What is the status of my orders?',
    'أنهي عروض اتقبلت؟',
  ],
};

const isArabic = (t) => /[؀-ۿ]/.test(t || '');

export default function VoltChat({ open, onClose, onThinking, wake, voiceAsk, voicePartial = '' }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState('staff');
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data?.user) return;
      const { data: p } = await supabase.from('profiles').select('role').eq('id', data.user.id).maybeSingle();
      setRole(p?.role === 'supplier' ? 'supplier' : 'staff');
    });
    window.setTimeout(() => inputRef.current?.focus(), 250);
  }, [open]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // "Hey Volt …" — ask the spoken question; the answer shows as a message only
  const lastVoice = useRef(0);
  useEffect(() => {
    if (!voiceAsk || voiceAsk.id === lastVoice.current) return;
    lastVoice.current = voiceAsk.id;
    if (voiceAsk.text) send(voiceAsk.text, { voice: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceAsk]);

  // Tap the mic, speak, and the question is sent when you stop talking (no wake word needed)
  const [recording, setRecording] = useState(false);
  const micRef = useRef(null);
  function talk() {
    if (recording) { micRef.current?.stop(); return; }
    const r = new SpeechRecognitionApi();
    r.lang = 'ar-EG';
    r.interimResults = true;
    r.continuous = false;
    let finalText = '';
    r.onresult = (e) => {
      let t = '';
      for (let i = 0; i < e.results.length; i++) {
        t += e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText = t;
      }
      setInput(t);
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed') setInput('');
    };
    r.onend = () => {
      setRecording(false);
      micRef.current = null;
      wake?.pause(false);
      if (finalText.trim()) send(finalText.trim(), { voice: true });
    };
    wake?.pause(true);
    micRef.current = r;
    setRecording(true);
    try { r.start(); } catch { setRecording(false); wake?.pause(false); }
  }

  async function send(text, { voice = false } = {}) {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    const next = [...messages, { role: 'user', content: q }];
    setMessages(next);
    setInput('');
    setBusy(true);
    onThinking?.(true);
    try {
      const { data: s } = await supabase.auth.getSession();
      if (!s?.session) throw new Error('Sign in first so I can see your data.');
      const { data, error } = await supabase.functions.invoke('ai', {
        body: { action: 'chat', messages: next.filter((m) => !m.error).map(({ role: r, content }) => ({ role: r, content })) },
      });
      if (error) {
        let msg = error.message;
        try { msg = (await error.context.json()).error || msg; } catch { /* keep message */ }
        throw new Error(msg);
      }
      if (data?.error) throw new Error(data.error);
      setMessages((m) => [...m, { role: 'assistant', content: data.reply }]);
    } catch (err) {
      setMessages((m) => [...m, { role: 'assistant', error: true, content: `Sorry, I couldn't answer that: ${err.message}` }]);
    } finally {
      setBusy(false);
      onThinking?.(false);
    }
  }

  if (!open) return null;

  return (
    <section className="vchat" role="dialog" aria-label="Volt AI assistant">
      <header className="vchat-head">
        <span className="vchat-dot" aria-hidden="true" />
        <div>
          <strong>Volt</strong>
          <small>AI assistant · knows your requests, quotes &amp; orders</small>
        </div>
        {wake?.supported && (
          <button
            type="button"
            className={`vchat-wake ${wake.enabled ? 'on' : ''}`}
            onClick={wake.toggle}
            aria-pressed={wake.enabled}
            title={wake.enabled ? 'Hey Volt is on: say "Hey Volt" then your question' : 'Turn on "Hey Volt" voice'}
          >
            🎙 {wake.enabled ? 'Hey Volt: on' : 'Hey Volt'}
          </button>
        )}
        {wake && !wake.supported && (
          <button type="button" className="vchat-wake" disabled title='"Hey Volt" needs Google Chrome or Microsoft Edge'>🎙 Chrome / Edge only</button>
        )}
        <button type="button" className="vchat-close" onClick={onClose} aria-label="Close chat">✕</button>
      </header>

      {wake?.enabled && (
        <p className={`vchat-wake-note ${wake.state === 'awake' ? 'awake' : ''}`} aria-live="polite">
          {wake.state === 'awake' ? '👂 I’m listening… ask your question' : 'Say “Hey Volt” or “هاي فولت” then your question'}
          {wake.heard && <span className="vchat-heard" dir="auto"> · heard: “{wake.heard}”</span>}
        </p>
      )}
      {wake?.error && <p className="vchat-wake-note err" role="alert">{wake.error}</p>}
      <div className="vchat-list" ref={listRef}>
        <div className="vchat-msg bot">
          Hi! I&apos;m Volt ⚡ Ask me anything about your procurement, in English or عربي.
        </div>
        {messages.map((m, i) => (
          <div
            key={i}
            className={`vchat-msg ${m.role === 'user' ? 'me' : 'bot'} ${m.error ? 'err' : ''}`}
            dir={isArabic(m.content) ? 'rtl' : 'ltr'}
          >
            {m.content.replace(/\*\*/g, '')}
          </div>
        ))}
        {busy && <div className="vchat-msg bot typing" aria-label="Volt is typing"><i /><i /><i /></div>}
        {!messages.length && (
          <div className="vchat-suggest">
            {SUGGESTIONS[role].map((s) => (
              <button type="button" key={s} onClick={() => send(s)} dir={isArabic(s) ? 'rtl' : 'ltr'}>{s}</button>
            ))}
          </div>
        )}
      </div>

      <form className="vchat-form" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input
          ref={inputRef}
          value={wake?.state === 'awake' && voicePartial ? voicePartial : input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Volt…  اسأل Volt…"
          aria-label="Message Volt"
          dir="auto"
          maxLength={1500}
        />
        {SpeechRecognitionApi && (
          <button
            type="button"
            className={`vchat-mic ${recording ? 'on' : ''}`}
            onClick={talk}
            disabled={busy}
            aria-label={recording ? 'Stop listening' : 'Speak your question'}
            title={recording ? 'Listening… tap to stop' : 'Tap and speak (Arabic or English)'}
          >🎙</button>
        )}
        <button type="submit" disabled={busy || !input.trim()} aria-label="Send">➤</button>
      </form>
    </section>
  );
}
