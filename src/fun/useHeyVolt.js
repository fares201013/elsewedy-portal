import { useCallback, useEffect, useRef, useState } from 'react';

/*
  "Hey Volt" wake word, using the browser's built-in speech recognition
  (Chrome / Edge). While it's on, the mic listens in the background; when it
  hears "Hey Volt" / "هاي فولت" / "يا فولت" it opens the chat and takes what
  you say next as the question.
*/

const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
const WAKE = /(?:^|\s)(?:hey|hi|hello|ok|okay|ya|هاي|هاى|هأي|هى|هي|يا|ايه|اهلا|أهلا)?\s*[,،]?\s*(?:volt\w*|vault\w*|bolt|fault|holt|vote|ڤولت|ف[وُ]*ل[تطد]\w*|فلت|فوت|بولت|بولد|فولتو)(?=[\s,،.!?؟]|$)[\s,،.!?؟]*/i;
const STORE = 'volt-wake';
// Chrome often mis-hears "Volt" in Arabic. While the chat is open, a sentence that is clearly
// about the portal (or starts with "hey"/"هاي") counts as a question too.
const PORTAL = /(طلب|طلبات|ريكوست|ركوست|ركست|ريكويست|request|عرض|عروض|كوتيشن|quotation|offer|اوردر|أوردر|order|موافق|approv|pending|مورد|supplier|شحن|استلام|track)/i;
const GREETING = /^\s*(?:hey|hi|hello|ok|هاي|هاى|هي|يا|اهلا|أهلا)[\s,،]+/i;

export const SpeechRecognitionApi = Recognition;

// Short two-note "I'm listening" chime (no voice)
export function chime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = chime.ctx || (chime.ctx = new Ctx());
    const t = ctx.currentTime;
    [[880, 0], [1320, 0.11]].forEach(([f, d]) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.18, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.16);
      o.connect(g).connect(ctx.destination);
      o.start(t + d);
      o.stop(t + d + 0.18);
    });
  } catch { /* no audio */ }
}

// events: onWake() as soon as "Hey Volt" is heard, onPartial(text) while you speak,
// onCommand(text) when you stop talking (the question to send)
export default function useHeyVolt(events) {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(STORE) === '1'; } catch { return false; }
  });
  const [state, setState] = useState('off'); // off | listening | awake | paused | blocked
  const [heard, setHeard] = useState('');
  const [error, setError] = useState('');
  const fails = useRef(0);
  const rec = useRef(null);
  const awakeUntil = useRef(0);
  const paused = useRef(false);
  const want = useRef(enabled);
  const cb = useRef(events);
  cb.current = events;
  const awakeTimer = useRef(0);

  const goAwake = () => {
    awakeUntil.current = Date.now() + 8000;
    setState('awake');
    cb.current?.onWake?.();
    window.clearTimeout(awakeTimer.current);
    awakeTimer.current = window.setTimeout(() => {
      if (Date.now() >= awakeUntil.current) { setState('listening'); cb.current?.onPartial?.(''); }
    }, 8200);
  };
  const finish = (text) => {
    awakeUntil.current = 0;
    window.clearTimeout(awakeTimer.current);
    setState('listening');
    cb.current?.onPartial?.('');
    cb.current?.onCommand?.(text);
  };

  const start = useCallback(() => {
    if (!Recognition || rec.current) return;
    const r = new Recognition();
    r.lang = 'ar-EG';
    r.continuous = true;
    r.interimResults = true; // so the "I'm listening" sign shows the moment you say Hey Volt
    r.maxAlternatives = 3;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const alts = Array.from(res).map((a) => a.transcript.trim()).filter(Boolean);
        if (!alts.length) continue;
        fails.current = 0;
        setError('');
        setHeard(alts[0]);
        const hit = alts.find((t) => WAKE.test(t));
        const awake = Date.now() < awakeUntil.current;
        if (hit && !awake) goAwake();
        const spoken = hit ? hit.replace(WAKE, '').trim() : alts[0];
        if (!res.isFinal) {
          if (hit || awake) { awakeUntil.current = Math.max(awakeUntil.current, Date.now() + 8000); cb.current?.onPartial?.(spoken); }
          continue;
        }
        // you stopped talking
        if ((hit || awake) && spoken.length > 2) { finish(spoken); continue; }
        if (cb.current?.isOpen?.() && (PORTAL.test(alts[0]) || GREETING.test(alts[0]))) {
          const q = alts[0].replace(GREETING, '').trim();
          if (q.length > 2) { chime(); finish(q); }
        }
      }
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return; // silence: just keep listening
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        want.current = false;
        setEnabled(false);
        setState('blocked');
        setError('Microphone access is blocked. Allow it from the 🔒 icon next to the address bar, then turn Hey Volt on again.');
        return;
      }
      if (e.error === 'audio-capture') {
        setError('No microphone found. Plug one in or check Windows sound settings.');
      } else if (e.error === 'network') {
        fails.current += 1;
        setError('This browser can\'t reach its speech service. "Hey Volt" works in Google Chrome or Microsoft Edge (not Opera, Brave or Firefox).');
      } else {
        setError(`Voice error: ${e.error}`);
      }
      if (fails.current >= 3 || e.error === 'audio-capture') { want.current = false; setEnabled(false); }
    };
    r.onend = () => {
      rec.current = null;
      // Chrome stops continuous listening every so often: start again while it's wanted
      if (want.current && !paused.current) window.setTimeout(start, 300);
      else if (!want.current) setState((s) => (s === 'blocked' ? s : 'off'));
    };
    try {
      r.start();
      rec.current = r;
      setState('listening');
    } catch { /* already started */ }
  }, []);

  const stop = useCallback(() => {
    const r = rec.current;
    rec.current = null;
    if (r) { r.onend = null; try { r.abort(); } catch { /* ignore */ } }
  }, []);

  useEffect(() => {
    want.current = enabled;
    try { localStorage.setItem(STORE, enabled ? '1' : '0'); } catch { /* ignore */ }
    if (enabled) start();
    else { stop(); setState((s) => (s === 'blocked' ? s : 'off')); }
    return undefined;
  }, [enabled, start, stop]);

  useEffect(() => () => stop(), [stop]);

  // stop listening while Volt is talking, so it doesn't hear itself
  const pause = useCallback((on) => {
    paused.current = on;
    if (on) { stop(); if (want.current) setState('paused'); }
    else if (want.current) start();
  }, [start, stop]);

  return {
    supported: Boolean(Recognition),
    enabled,
    state,
    heard,
    error,
    toggle: () => { setError(''); fails.current = 0; setEnabled((v) => !v); },
    pause,
  };
}

// Volt reads its answer out loud (only for questions asked by voice)
export function speak(text, { onStart, onEnd } = {}) {
  const synth = typeof window !== 'undefined' && window.speechSynthesis;
  if (!synth || !text) { onEnd?.(); return; }
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/[*_#`>]/g, '').slice(0, 600));
  const arabic = /[؀-ۿ]/.test(text);
  u.lang = arabic ? 'ar-EG' : 'en-US';
  const voices = synth.getVoices();
  const v = voices.find((x) => x.lang?.toLowerCase().startsWith(arabic ? 'ar' : 'en') && /female|zira|samantha|salma|hoda|google/i.test(x.name))
    || voices.find((x) => x.lang?.toLowerCase().startsWith(arabic ? 'ar' : 'en'));
  if (v) u.voice = v;
  u.rate = 1.03;
  u.pitch = 1.15;
  u.onstart = () => onStart?.();
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  synth.speak(u);
}
