import { useCallback, useEffect, useRef, useState } from 'react';
import { usePipContext } from './pipBus.js';
import {
  TOURS, HELLO, LOST, CHEERS, PATIENT, YELLS, WELCOME_BACK, TAPS, DONE, navLink, byText,
} from './guideSteps.js';
import './sparky.css';

/*
  Sparky ⚡ — a tiny copper plug who walks you through the whole site.

  Ways to play with him:
    tap          → a random cute reaction (giggle, hearts, wave, blush, spin, boop)
    5 fast taps  → he gets grumpy
    double tap   → backflip with confetti
    press & hold → he charges up… BZZZT
    drag & throw → he bounces off the walls, gets dizzy, flies back
    rub (hover back and forth) → he purrs with hearts
    ⋯ button     → hide / restart tour / skip step

  Ignore him and he gets impatient, then cutely furious, then cheers you on when you're back.
  Hidden, he's pulled up on his cable: only a tiny sliver peeks from the top edge.
*/
const W = 44;
const H = 52;
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const read = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const inPage = (active, p) => (Array.isArray(p) ? p.includes(active) : active === p);

function restPoint() {
  const side = document.querySelector('.sidebar')?.getBoundingClientRect();
  const x = side && side.width ? side.right + 22 : 22;
  return { x, y: window.innerHeight - H - 22, face: 'left' };
}

// keep clear of Volt (the big robot in the corner)
function hitsVolt(x, y) {
  const v = document.querySelector('.volt-bot')?.getBoundingClientRect();
  if (!v || !v.width) return false;
  return x < v.right + 10 && x + W > v.left - 10 && y < v.bottom + 10 && y + H > v.top - 70;
}

function spotFor(r) {
  const vw = window.innerWidth, vh = window.innerHeight;
  let x, y, face = 'left';
  if (r.right + W + 18 < vw && r.width <= vw * 0.55 && hitsVolt(r.right + 12, r.top + r.height / 2 - H / 2)) {
    // right side is Volt's corner: sit on the left edge instead
    x = r.left - W - 12; y = r.top + r.height / 2 - H / 2; face = 'right';
    if (x < 8) { x = r.left + 10; y = r.top - H - 4; face = 'down'; }
    return { x: Math.max(8, x), y: Math.min(Math.max(70, y), vh - H - 8), face };
  }
  if (r.width > vw * 0.55) {
    x = r.right - W - 14; y = r.top - H + 8; face = 'down';
    if (y < 84) { y = r.bottom - 6; face = 'up'; }
  } else if (r.right + W + 18 < vw) {
    x = r.right + 12; y = r.top + r.height / 2 - H / 2;
  } else {
    x = r.left - W - 12; y = r.top + r.height / 2 - H / 2; face = 'right';
  }
  return { x: Math.min(Math.max(8, x), vw - W - 8), y: Math.min(Math.max(70, y), vh - H - 8), face };
}

/* ---------- the face ---------- */
function Eyes({ mood }) {
  const dark = '#2a170c';
  if (['giggle', 'proud', 'shy'].includes(mood)) {
    return (
      <g stroke={dark} strokeWidth="2.4" fill="none" strokeLinecap="round">
        <path d="M14.5 29 Q18 24.5 21.5 29" />
        <path d="M26.5 29 Q30 24.5 33.5 29" />
      </g>
    );
  }
  if (mood === 'love') {
    const heart = (cx) => `M${cx} 31.5 l-4.2-4.1 a2.5 2.5 0 0 1 4.2-2.9 a2.5 2.5 0 0 1 4.2 2.9 z`;
    return <g fill="#ff4d6d" className="sp-heart-eyes"><path d={heart(18)} /><path d={heart(30)} /></g>;
  }
  if (mood === 'dizzy') {
    const spiral = (cx) => `M${cx} 28 m-0.6 0 a0.6 0.6 0 1 1 1.2 0 a1.6 1.6 0 1 1 -3.2 0 a2.8 2.8 0 1 1 5.6 0 a4 4 0 1 1 -8 0`;
    return <g className="sp-dizzy-eyes" stroke={dark} strokeWidth="1.5" fill="none" strokeLinecap="round"><path d={spiral(18)} /><path d={spiral(30)} /></g>;
  }
  if (mood === 'puff') {
    return (
      <g stroke={dark} strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14.5 26 L20.5 28.5 L14.5 31" />
        <path d="M33.5 26 L27.5 28.5 L33.5 31" />
      </g>
    );
  }
  if (mood === 'sad') {
    return (
      <g>
        {[18, 30].map((cx) => (
          <g key={cx}>
            <ellipse cx={cx} cy="28.5" rx="5.1" ry="5.6" fill="#fff" />
            <circle cx={cx} cy="27.4" r="3.6" fill={dark} />
            <circle cx={cx + 1.4} cy="25.8" r="1.6" fill="#fff" />
            <circle cx={cx - 1.2} cy="28.6" r=".8" fill="#fff" />
            <path className="sp-tear" d={`M${cx - 3.4} 32.5 q-1.4 2.4 0 3.4 q1.4-1 0-3.4z`} fill="#7cc8ff" />
          </g>
        ))}
      </g>
    );
  }
  if (mood === 'zap') {
    const star = (cx) => `M${cx} 23 l1.6 3.4 3.7.5-2.7 2.6.7 3.7-3.3-1.8-3.3 1.8.7-3.7-2.7-2.6 3.7-.5z`;
    return <g fill="#ffd84a" stroke="#c98a00" strokeWidth=".6"><path d={star(18)} /><path d={star(30)} /></g>;
  }
  const big = mood === 'wow' || mood === 'worried';
  const ry = big ? 6.6 : 5.9;
  const ir = big ? 2.9 : 3.4;
  return (
    <g className={`sp-eyes ${mood === 'impatient' ? 'sp-side-eye' : ''}`}>
      {[18, 30].map((cx) => (
        <g className="sp-eye" key={cx}>
          <ellipse cx={cx} cy="28" rx="5.1" ry={ry} fill="#fff" />
          <g className="sp-iris">
            <circle cx={cx} cy="28.6" r={ir} fill={dark} />
            <circle cx={cx + 1.3} cy="27" r="1.3" fill="#fff" />
            <circle cx={cx - 1} cy="30" r=".6" fill="#fff" />
          </g>
          {mood === 'impatient' && <rect x={cx - 5.6} y="21.6" width="11.2" height="5.6" rx="2" fill="url(#sp-cu)" />}
        </g>
      ))}
    </g>
  );
}

function Brows({ mood }) {
  const s = { stroke: '#5a1d08', strokeWidth: 2, strokeLinecap: 'round', fill: 'none' };
  if (mood === 'angry') return <g {...s}><path d="M13.5 20.5 L21 23" /><path d="M34.5 20.5 L27 23" /></g>;
  if (mood === 'worried' || mood === 'sad') return <g {...s}><path d="M14 21.5 L21 20" /><path d="M34 21.5 L27 20" /></g>;
  return null;
}

function Mouth({ mood, yelling }) {
  const d = '#5a1d08';
  if (mood === 'angry' && yelling) return <g><ellipse cx="24" cy="38" rx="4" ry="3.3" fill={d} /><ellipse cx="24" cy="39.6" rx="2.4" ry="1.2" fill="#ff8a8a" /></g>;
  if (mood === 'angry') return <path d="M20 39.5 Q24 36 28 39.5" stroke={d} strokeWidth="1.8" fill="none" strokeLinecap="round" />;
  if (mood === 'giggle' || mood === 'proud') return <g><path d="M19 35.5 Q24 42.5 29 35.5 Z" fill={d} /><path d="M21.5 38.6 Q24 40.6 26.5 38.6" fill="#ff8a8a" /></g>;
  if (mood === 'love' || mood === 'shy') return <path d="M20 36.5 q2 2 4 0 q2 2 4 0" stroke={d} strokeWidth="1.7" fill="none" strokeLinecap="round" />;
  if (mood === 'wow' || mood === 'worried') return <ellipse cx="24" cy="38" rx="2.2" ry="2.6" fill={d} />;
  if (mood === 'sad') return <path className="sp-wobble" d="M20 40 q2-2.6 4-1.2 q2-1.4 4 1.2" stroke={d} strokeWidth="1.7" fill="none" strokeLinecap="round" />;
  if (mood === 'puff') return <ellipse cx="24" cy="38.5" rx="1.6" ry="1.1" fill={d} />;
  if (mood === 'dizzy') return <path d="M19.5 38 q1.5-1.6 3 0 t3 0 t3 0" stroke={d} strokeWidth="1.6" fill="none" strokeLinecap="round" />;
  if (mood === 'impatient') return <path d="M21 38 H27.5" stroke={d} strokeWidth="1.8" strokeLinecap="round" />;
  if (mood === 'zap') return <path d="M19 36 l2.5 2 2.5-2 2.5 2 2.5-2" stroke={d} strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  return <path d="M20 36 Q24 40.5 28 36" stroke={d} strokeWidth="1.8" fill="none" strokeLinecap="round" />;
}

// role outfits: a tie for employees, a crown for the admin, a hard hat for suppliers
function Outfit({ role }) {
  if (role === 'employee') {
    return (
      <g className="sp-outfit">
        <path d="M19.5 41.2 L24 43.4 L28.5 41.2 L27.6 44.4 L24 43.9 L20.4 44.4 Z" fill="#fff" opacity=".9" />
        <path d="M22.6 43.2 h2.8 l.8 1.6 -1.5 1.2 h-1.4 l-1.5-1.2z" fill="#16697a" />
        <path d="M23.1 46 h1.8 l1.3 3.6 -2.2 1.6 -2.2-1.6z" fill="#1d8aa0" />
      </g>
    );
  }
  if (role === 'manager') {
    return (
      <g className="sp-outfit sp-crown" transform="rotate(14 35 7)">
        <path d="M27.5 10.5 L28.6 3.4 L32 7.2 L35 1.8 L38 7.2 L41.4 3.4 L42.5 10.5 Z" fill="#ffd34d" stroke="#d99a00" strokeWidth=".8" strokeLinejoin="round" />
        <circle cx="35" cy="7.6" r="1.2" fill="#ff5a7a" />
        <circle cx="30.4" cy="8.6" r=".8" fill="#5ce1e9" />
        <circle cx="39.6" cy="8.6" r=".8" fill="#5ce1e9" />
      </g>
    );
  }
  if (role === 'supplier') {
    return (
      <g className="sp-outfit">
        <path d="M8.5 17.5 Q9 6.5 24 6.5 Q39 6.5 39.5 17.5 Z" fill="#ffc531" />
        <path d="M22 7 h4 v10.5 h-4z" fill="#ffd866" />
        <rect x="5" y="16.4" width="38" height="3.4" rx="1.7" fill="#e8a400" />
        <ellipse cx="15" cy="10.5" rx="3.6" ry="1.6" fill="#fff" opacity=".45" transform="rotate(-20 15 10.5)" />
      </g>
    );
  }
  return null;
}

export function SparkySvg({ mood, yelling, role }) {
  return (
    <svg viewBox="0 0 48 58" width={W} height={H + 2} aria-hidden="true" className="sp-svg">
      <defs>
        <linearGradient id="sp-cu" x1="0" y1="0" x2=".9" y2="1">
          <stop offset="0" stopColor="#ffc896" />
          <stop offset=".5" stopColor="#f08a4b" />
          <stop offset="1" stopColor="#b5431a" />
        </linearGradient>
        <linearGradient id="sp-metal" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#8f8780" />
          <stop offset=".45" stopColor="#f1ece7" />
          <stop offset="1" stopColor="#9d958e" />
        </linearGradient>
      </defs>
      {/* cable tail with a tiny plug end */}
      <path className="sp-tail" d="M24 49 C24 55, 33 54, 37 56" stroke="#a83d14" strokeWidth="3" fill="none" strokeLinecap="round" />
      {/* feet */}
      <ellipse className="sp-foot sp-foot-l" cx="17.5" cy="50" rx="4.4" ry="2.8" fill="#9c3c14" />
      <ellipse className="sp-foot sp-foot-r" cx="30.5" cy="50" rx="4.4" ry="2.8" fill="#9c3c14" />
      {/* arms */}
      <ellipse className="sp-arm sp-arm-l" cx="6.5" cy="33" rx="2.6" ry="5" fill="#d2662c" />
      <ellipse className="sp-arm sp-arm-r" cx="41.5" cy="33" rx="2.6" ry="5" fill="#d2662c" />
      {/* prongs + steam */}
      <g className="sp-prongs">
        <rect x="15.5" y="1.5" width="4.6" height="10" rx="2" fill="url(#sp-metal)" />
        <rect x="27.9" y="1.5" width="4.6" height="10" rx="2" fill="url(#sp-metal)" />
      </g>
      <g className="sp-steam" fill="#fff">
        <circle cx="17.8" cy="0" r="2.4" /><circle cx="30.2" cy="0" r="2.4" />
      </g>
      {/* body */}
      <rect x="6.5" y="9" width="35" height="41" rx="15" fill="url(#sp-cu)" />
      <rect className="sp-rage" x="6.5" y="9" width="35" height="41" rx="15" fill="#ff3b30" />
      <ellipse cx="15" cy="15.5" rx="5.5" ry="3" fill="#fff" opacity=".35" transform="rotate(-18 15 15.5)" />
      <circle cx="22" cy="13.5" r="1.2" fill="#fff" opacity=".45" />
      {/* face */}
      <ellipse className="sp-cheek" cx="11.5" cy="35.5" rx="3.2" ry="1.9" fill="#ff6f7d" />
      <ellipse className="sp-cheek" cx="36.5" cy="35.5" rx="3.2" ry="1.9" fill="#ff6f7d" />
      <Outfit role={role} />
      {role === 'supplier' && (
        <g className="sp-prongs">
          <rect x="15.5" y="0" width="4.6" height="7.5" rx="2" fill="url(#sp-metal)" />
          <rect x="27.9" y="0" width="4.6" height="7.5" rx="2" fill="url(#sp-metal)" />
        </g>
      )}
      <Brows mood={mood} />
      <Eyes mood={mood} />
      <Mouth mood={mood} yelling={yelling} />
      {mood === 'angry' && (
        <path className="sp-vein" d="M37 13 l2.2 2.2 m0-2.2 l-2.2 2.2 M40.5 11.5 l2.2 2.2 m0-2.2 l-2.2 2.2" stroke="#ff2d2d" strokeWidth="1.6" strokeLinecap="round" />
      )}
    </svg>
  );
}

// outside the portals: the landing page or the sign-in screen
function guestPage() {
  if (document.querySelector('input[type="email"]') || byText('button', /^Employee Portal/)) return 'gate';
  return 'landing';
}

export default function Sparky() {
  const portal = usePipContext();
  const [gPage, setGPage] = useState(guestPage);
  useEffect(() => {
    if (portal.role) return undefined;
    const id = window.setInterval(() => setGPage(guestPage()), 500);
    return () => window.clearInterval(id);
  }, [portal.role]);
  const role = portal.role || 'guest';
  const page = portal.role ? portal.page : gPage;
  const tour = TOURS[role] || [];
  const stepKey = `pip-step-${role}`;
  const [idx, setIdx] = useState(0);
  const [hidden, setHidden] = useState(() => read('pip-hidden', false));
  const [phase, setPhase] = useState('wait'); // wait -> drop -> live
  const [pos, setPos] = useState(() => ({ x: restPoint().x, y: -90, face: 'left' }));
  const [ring, setRing] = useState(null);
  const [mood, setMood] = useState('happy');
  const [trick, setTrick] = useState('');
  const [menu, setMenu] = useState(false);
  const [flying, setFlying] = useState(false);
  const [held, setHeld] = useState(false); // dragging / thrown: no CSS transition
  const [msg, setMsg] = useState({ text: '', kind: 'step' });
  const [bits, setBits] = useState([]); // hearts / confetti / bolts

  const me = useRef(null);
  const lastTarget = useRef(null);
  const posRef = useRef(pos);
  posRef.current = pos;
  const flash = useRef({ text: '', kind: '', until: 0 });
  const busy = useRef(false); // drag, throw, charge
  const idle = useRef({ at: Date.now(), level: 0, lastYell: 0 });
  const moodTimer = useRef(0);
  const scrolledFor = useRef(-1);
  const lostLine = useRef(pick(LOST));
  const taps = useRef({ last: 0, single: 0, recent: [] });
  const press = useRef(null);
  const rub = useRef({ dist: 0, since: 0, cool: 0, dir: 0 });

  const step = tour[idx];
  const done = role && idx >= tour.length;

  /* ---------- helpers ---------- */
  const setMoodFor = useCallback((m, ms = 1800) => {
    setMood(m);
    window.clearTimeout(moodTimer.current);
    if (ms) moodTimer.current = window.setTimeout(() => setMood(idle.current.level === 2 ? 'angry' : 'happy'), ms);
  }, []);
  const doTrick = useCallback((t, ms = 1200) => {
    setTrick(''); // restart the animation if it's the same trick
    requestAnimationFrame(() => setTrick(t));
    window.setTimeout(() => setTrick((cur) => (cur === t ? '' : cur)), ms);
  }, []);
  const say = useCallback((text, ms = 2600, kind = 'react') => {
    flash.current = { text, kind, until: Date.now() + ms };
    setMsg({ text, kind });
  }, []);
  const burst = useCallback((type, n) => {
    const id = Date.now() + Math.random();
    const items = Array.from({ length: n }, (_, i) => ({ id: `${id}-${i}`, type, dx: (Math.random() - 0.5) * 90, dy: -30 - Math.random() * 60, r: Math.random() * 360, d: Math.random() * 0.25 }));
    setBits((b) => [...b, ...items]);
    window.setTimeout(() => setBits((b) => b.filter((x) => !items.includes(x))), 1600);
  }, []);
  const moveTo = useCallback((s) => {
    if (busy.current) return;
    const p = posRef.current;
    const dist = Math.abs(p.x - s.x) + Math.abs(p.y - s.y);
    if (dist < 3 && p.face === s.face) return;
    if (dist > 60) { setFlying(true); window.setTimeout(() => setFlying(false), 900); }
    setPos(s);
  }, []);

  /* ---------- tour progress per role ---------- */
  useEffect(() => {
    if (!role) return;
    setIdx(read(`pip-step-${role}`, 0));
    scrolledFor.current = -1;
    if (phase === 'live' && role !== 'guest') {
      say(HELLO[role], 2800, 'react');
      setMoodFor('proud', 1600);
      doTrick('wave', 1300);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

  const advance = useCallback(() => {
    setIdx((i) => { const n = i + 1; write(stepKey, n); return n; });
    lostLine.current = pick(LOST);
    say(pick(CHEERS), 1700, 'cheer');
    setMoodFor('proud', 1500);
    doTrick('hop', 700);
  }, [stepKey, say, setMoodFor, doTrick]);

  /* ---------- entrance: once per visit, slides down his cable ---------- */
  const entered = useRef(false);
  useEffect(() => {
    if (!role || hidden || entered.current) return undefined;
    entered.current = true;
    const r = restPoint();
    let first = true;
    try { first = sessionStorage.getItem('sparky-dropped') !== '1'; sessionStorage.setItem('sparky-dropped', '1'); } catch { /* fine */ }
    if (!first || reduced()) { setPos(r); setPhase('live'); return undefined; }
    setPos({ x: r.x + 40, y: -90, face: 'left' });
    setPhase('drop');
    window.setTimeout(() => setPos({ x: r.x + 40, y: Math.min(200, window.innerHeight * 0.3), face: 'left' }), 1300);
    window.setTimeout(() => { say(HELLO[role] || HELLO.guest, 2200, 'react'); doTrick('wave', 1300); }, 2300);
    window.setTimeout(() => setPhase('live'), 4300);
    return undefined;
  }, [role, hidden, say, doTrick]);

  /* ---------- guiding loop ---------- */
  useEffect(() => {
    if (!role || hidden || phase !== 'live') return undefined;
    const tick = () => {
      let target = null;
      let line = '';
      if (step) {
        if (step.donePage && inPage(page, step.donePage)) { advance(); return; }
        if (step.doneWhen?.()) { advance(); return; }
        const wrongPage = step.page && !inPage(page, step.page);
        if (wrongPage && step.nav) { target = navLink(step.nav); line = lostLine.current; }
        else if (!wrongPage) { target = step.target?.() || null; line = step.say; }
        else line = '';
      } else line = role === 'guest' ? '' : DONE;

      const f = flash.current;
      if (Date.now() < f.until) setMsg((m) => (m.text === f.text ? m : { text: f.text, kind: f.kind }));
      else setMsg((m) => (m.text === line && m.kind === 'step' ? m : { text: line, kind: 'step' }));
      lastTarget.current = target;

      if (target) {
        let r = target.getBoundingClientRect();
        const off = r.bottom < 70 || r.top > window.innerHeight - 40;
        if (off && scrolledFor.current !== idx && !target.closest('.sidebar')) {
          scrolledFor.current = idx;
          target.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'center' });
          r = target.getBoundingClientRect();
        }
        const nr = { x: Math.round(r.left - 6), y: Math.round(r.top - 6), w: Math.round(r.width + 12), h: Math.round(r.height + 12) };
        setRing((o) => (o && o.x === nr.x && o.y === nr.y && o.w === nr.w && o.h === nr.h ? o : nr));
        moveTo(spotFor(r));
      } else {
        setRing(null);
        moveTo(restPoint());
      }
    };
    tick();
    const id = window.setInterval(tick, 350);
    window.addEventListener('scroll', tick, true);
    window.addEventListener('resize', tick);
    return () => { window.clearInterval(id); window.removeEventListener('scroll', tick, true); window.removeEventListener('resize', tick); };
  }, [role, hidden, phase, step, page, idx, advance, moveTo]);

  /* clicking what he points at completes "doneClick" steps */
  useEffect(() => {
    if (hidden || !step?.doneClick) return undefined;
    const onClick = (e) => {
      const t = lastTarget.current;
      if (t && t.contains(e.target) && !me.current?.contains(e.target)) window.setTimeout(advance, 200);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [hidden, step, advance]);

  /* ---------- eyes follow the cursor ---------- */
  useEffect(() => {
    if (hidden) return undefined;
    let raf = 0;
    const onMove = (e) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const el = me.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
        const d = Math.hypot(dx, dy) || 1;
        el.style.setProperty('--px', `${(dx / d) * 1.5}px`);
        el.style.setProperty('--py', `${(dy / d) * 1.3}px`);
      });
    };
    window.addEventListener('pointermove', onMove);
    return () => { window.removeEventListener('pointermove', onMove); if (raf) cancelAnimationFrame(raf); };
  }, [hidden]);

  /* ---------- impatient → furious → welcome back ---------- */
  useEffect(() => {
    if (!role || hidden || phase !== 'live') return undefined;
    const active = () => {
      const lv = idle.current.level;
      idle.current.at = Date.now();
      if (lv === 0 || busy.current) return;
      idle.current.level = 0;
      if (lv === 2) { say(pick(WELCOME_BACK), 3200, 'cheer'); setMoodFor('proud', 2200); doTrick('cheer', 1400); burst('heart', 5); }
      else { say('There you are! 😊', 1800, 'react'); setMoodFor('happy', 0); }
    };
    const onVis = () => { if (!document.hidden) idle.current.at = Date.now(); };
    ['pointermove', 'keydown', 'scroll', 'pointerdown'].forEach((e) => window.addEventListener(e, active, { passive: true }));
    document.addEventListener('visibilitychange', onVis);
    const id = window.setInterval(() => {
      if (document.hidden || menu || busy.current) return;
      const s = (Date.now() - idle.current.at) / 1000;
      const st = idle.current;
      if (s > 20 && st.level === 0) {
        st.level = 1;
        setMoodFor('impatient', 0);
        doTrick('tap', 4000);
        say(pick(PATIENT), 4000, 'react');
      } else if (s > 38 && st.level === 1) {
        st.level = 2; st.lastYell = Date.now();
        setMoodFor('angry', 0);
        doTrick('stomp', 1500);
        say(pick(YELLS), 5500, 'yell');
      } else if (st.level === 2 && Date.now() - st.lastYell > 14000) {
        st.lastYell = Date.now();
        doTrick(pick(['stomp', 'shake']), 1500);
        say(pick(YELLS), 5500, 'yell');
      }
    }, 1000);
    return () => {
      ['pointermove', 'keydown', 'scroll', 'pointerdown'].forEach((e) => window.removeEventListener(e, active));
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(id);
    };
  }, [role, hidden, phase, menu, say, setMoodFor, doTrick, burst]);

  /* ---------- little random life ---------- */
  useEffect(() => {
    if (!role || hidden || phase !== 'live' || reduced()) return undefined;
    let t;
    const loop = () => {
      t = window.setTimeout(() => {
        if (!menu && !busy.current && idle.current.level === 0 && Date.now() > flash.current.until) {
          doTrick(pick(['look', 'wiggle', 'zip', 'wave', 'dance']), 1400);
        }
        loop();
      }, 9000 + Math.random() * 12000);
    };
    loop();
    return () => window.clearTimeout(t);
  }, [role, hidden, phase, menu, doTrick]);

  /* ---------- he reacts to what happens on the site ---------- */
  const celebrate = useCallback((line) => {
    idle.current.at = Date.now(); idle.current.level = 0;
    setMoodFor('proud', 2600);
    doTrick('party', 1900);
    burst('confetti', 18);
    window.setTimeout(() => burst('confetti', 12), 500);
    say(line || pick(['APPROVED! 🎉🕺', 'Yesss! Party time 🥳', 'Approved!! Look at us go 🎉']), 3000, 'cheer');
  }, [setMoodFor, doTrick, burst, say]);

  const cry = useCallback(() => {
    idle.current.at = Date.now(); idle.current.level = 0;
    setMoodFor('sad', 2400);
    doTrick('sob', 2400);
    say(pick(['Nooo… rejected 🥲', 'Oh no… 🥲']), 2400, 'react');
    window.setTimeout(() => {
      setMoodFor('shy', 2200);
      doTrick('pat', 2000);
      burst('heart', 4);
      say(pick(['It\'s okay 🥺 the next one will be better 💪', 'Hey… *pat pat* we\'ll fix it together 🫶']), 3000, 'cheer');
    }, 2400);
  }, [setMoodFor, doTrick, say, burst]);

  const react = useCallback((text) => {
    if (/has to be|first|only |not |cannot|can't|missing/i.test(text)) return false;
    if (/\breject(ed)?\b|declined/i.test(text)) { cry(); return true; }
    if (/\b(approved|accepted|passed|confirmed|completed)\b/i.test(text)) { celebrate(); return true; }
    return false;
  }, [cry, celebrate]);

  // runs up to the bell, knocks on it, then tells you what came in
  const visitBell = useCallback((title) => {
    const bell = document.querySelector('.ntf-wrap .icon-button');
    if (!bell || busy.current) { if (!react(title)) say(`🔔 ${title}`, 3200, 'react'); return; }
    const b = bell.getBoundingClientRect();
    idle.current.at = Date.now(); idle.current.level = 0;
    busy.current = true;
    setRing(null);
    setFlying(true);
    setPos({ x: Math.max(8, b.left - W - 2), y: Math.max(6, b.top - 4), face: 'right' });
    say('Psst! You\'ve got mail 🔔', 2400, 'react');
    setMoodFor('wow', 0);
    window.setTimeout(() => {
      setFlying(false);
      doTrick('knock', 1100);
      bell.classList.remove('sp-bell-ring'); void bell.offsetWidth; bell.classList.add('sp-bell-ring');
    }, 900);
    window.setTimeout(() => {
      bell.classList.remove('sp-bell-ring');
      busy.current = false;
      setMoodFor('happy', 0);
      if (!react(title)) say(`🔔 ${title}`, 3200, 'react');
    }, 2300);
  }, [react, say, setMoodFor, doTrick]);

  // watch the site's pop-ups: notification toasts (with the bell) and action messages
  useEffect(() => {
    if (!role || hidden) return undefined;
    const seen = new WeakSet();
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (!(n instanceof Element)) continue;
          const ntf = n.matches('.ntf-toast') ? n : n.querySelector?.('.ntf-toast');
          if (ntf && !seen.has(ntf)) {
            seen.add(ntf);
            visitBell(ntf.querySelector('.ntf-title')?.textContent?.trim() || 'New notification');
            continue;
          }
          const t = n.matches('.toast') ? n : (m.target instanceof Element && m.target.closest?.('.toast'));
          if (t) react(t.textContent.trim());
        }
        if (m.type === 'characterData' && m.target.parentElement?.closest?.('.toast')) react(m.target.textContent.trim());
      }
    });
    obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => obs.disconnect();
  }, [role, hidden, react, visitBell]);

  // he watches you type, nods along, and holds his breath when you hit submit
  useEffect(() => {
    if (!role || hidden) return undefined;
    const isField = (el) => el instanceof Element && el.matches('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select') && !me.current?.contains(el);
    const look = (el) => {
      const meEl = me.current;
      if (!meEl || !el) return;
      const r = el.getBoundingClientRect(), s = meEl.getBoundingClientRect();
      const dx = r.left + Math.min(r.width, 200) / 2 - (s.left + s.width / 2), dy = r.top + r.height / 2 - (s.top + s.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      meEl.style.setProperty('--px', `${(dx / d) * 1.8}px`);
      meEl.style.setProperty('--py', `${(dy / d) * 1.5}px`);
    };
    let lastNod = 0; let keys = []; let speedyAt = 0;
    const onFocus = (e) => { if (isField(e.target)) look(e.target); };
    const onKey = (e) => {
      if (!isField(e.target) || busy.current) return;
      look(e.target);
      const now = Date.now();
      keys = keys.filter((k) => now - k < 1000); keys.push(now);
      if (keys.length >= 9 && now - speedyAt > 25000) {
        speedyAt = now;
        setMoodFor('wow', 1400);
        say(pick(['Speedy fingers! ⌨️🔥', 'Whoa, slow down Flash ⚡😵', 'Typing like a pro 😎']), 2000);
      } else if (now - lastNod > 700) {
        lastNod = now;
        doTrick('nod', 600);
      }
    };
    const holdBreath = () => {
      if (busy.current) return;
      setMoodFor('puff', 0);
      doTrick('puff', 1500);
      say('Holding my breath… 😤💨', 1500);
      window.setTimeout(() => {
        const bad = [...document.querySelectorAll('.form-error, [aria-invalid="true"], .field-error')].some((el) => el.getBoundingClientRect().width > 0);
        if (bad) { setMoodFor('worried', 1800); say('Oops… something\'s missing 👀', 2200); return; }
        setMoodFor('proud', 1800);
        doTrick('cheer', 1300);
        burst('confetti', 10);
        say(pick(['Sent! Phew 😮‍💨🎉', 'Whoosh! Off it goes 🚀', 'Done! I can breathe again 😮‍💨']), 2400, 'cheer');
      }, 1500);
    };
    const onSubmit = (e) => { if (!me.current?.contains(e.target)) holdBreath(); };
    const onClick = (e) => {
      const btn = e.target instanceof Element && e.target.closest('button');
      if (btn && !btn.closest('form') && /^(Confirm Submission|Submit Quotation)/i.test(btn.textContent.trim())) holdBreath();
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('submit', onSubmit, true);
      document.removeEventListener('click', onClick, true);
    };
  }, [role, hidden, say, setMoodFor, doTrick, burst]);

  /* ---------- playing with him ---------- */
  function singleTap() {
    const now = Date.now();
    const recent = taps.current.recent.filter((t) => now - t < 4000);
    recent.push(now);
    taps.current.recent = recent;
    if (recent.length >= 5) {
      taps.current.recent = [];
      setMoodFor('angry', 2200); doTrick('stomp', 1400);
      say('OKAY OKAY! 😤 I get it, I\'m cute.', 2600, 'yell');
      return;
    }
    const r = pick(TAPS);
    setMoodFor(r.mood, 1900);
    if (r.trick === 'hearts') { doTrick('squish', 700); burst('heart', 6); } else doTrick(r.trick, 1000);
    say(r.say, 2200);
  }

  function doubleTap() {
    setMoodFor('proud', 1900);
    doTrick('backflip', 1100);
    window.setTimeout(() => burst('confetti', 14), 450);
    say('Ta-daa! 🤸', 2000);
  }

  function charge() {
    busy.current = true;
    setMoodFor('wow', 0);
    doTrick('charge', 1300);
    say('Charging… ⚡⚡⚡', 1400);
    window.setTimeout(() => {
      setMoodFor('zap', 1900);
      doTrick('zap', 900);
      burst('bolt', 8);
      say('BZZZT! ⚡ Fully charged!', 2200);
      busy.current = false;
    }, 1300);
  }

  function throwHim(vx, vy) {
    const el = me.current;
    let x = posRef.current.x, y = posRef.current.y;
    let bounces = 0;
    let last = performance.now();
    const began = last;
    const floor = window.innerHeight - H - 6, right = window.innerWidth - W - 6;
    const stepFn = (t) => {
      const dt = Math.min(32, t - last) / 16.7; last = t;
      vy += 0.9 * dt; x += vx * dt; y += vy * dt;
      if (x < 6) { x = 6; vx = -vx * 0.7; bounces++; }
      if (x > right) { x = right; vx = -vx * 0.7; bounces++; }
      if (y < 60) { y = 60; vy = -vy * 0.6; }
      if (y > floor) { y = floor; vy = -vy * 0.55; vx *= 0.8; bounces++; if (Math.abs(vy) > 3) { el?.classList.remove('sp-bonk'); void el?.offsetWidth; el?.classList.add('sp-bonk'); } }
      if (el) el.style.transform = `translate(${x}px, ${y}px)`;
      const still = y >= floor - 0.5 && Math.abs(vy) < 2.2 && Math.abs(vx) < 0.6;
      if (!still && bounces < 12 && t - began < 2600) { requestAnimationFrame(stepFn); return; }
      y = Math.min(y, floor);
      if (el) el.style.transform = `translate(${x}px, ${y}px)`;
      posRef.current = { x, y, face: 'left' };
      setPos({ x, y, face: 'left' });
      setMoodFor('dizzy', 1700);
      say('I\'m okay… 😵‍💫', 1700);
      window.setTimeout(() => {
        setHeld(false);
        say('Again? 😄', 1500);
        setMoodFor('giggle', 1300);
        busy.current = false;
      }, 1700);
    };
    requestAnimationFrame(stepFn);
  }

  function onPointerDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = me.current;
    const start = { x: e.clientX, y: e.clientY, px: posRef.current.x, py: posRef.current.y, t: Date.now(), moved: false, charged: false, trail: [] };
    press.current = start;
    start.timer = window.setTimeout(() => { if (!start.moved) { start.charged = true; charge(); } }, 650);
    const move = (ev) => {
      const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (!start.moved && Math.hypot(dx, dy) > 6 && !start.charged) {
        start.moved = true;
        window.clearTimeout(start.timer);
        busy.current = true;
        setHeld(true); setMenu(false); setRing(null);
        setMoodFor('worried', 0);
        say(pick(['Wheee! 🎢', 'Put me down!! 😱', 'Where are we going?! 🙀']), 2500);
      }
      if (start.moved) {
        const x = Math.min(Math.max(4, start.px + dx), window.innerWidth - W - 4);
        const y = Math.min(Math.max(4, start.py + dy), window.innerHeight - H - 4);
        start.trail.push({ x, y, t: performance.now() });
        if (start.trail.length > 5) start.trail.shift();
        if (el) el.style.transform = `translate(${x}px, ${y}px) rotate(${Math.max(-25, Math.min(25, (ev.movementX || 0) * 2))}deg)`;
        posRef.current = { x, y, face: 'left' };
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.clearTimeout(start.timer);
      press.current = null;
      if (start.moved) {
        const tr = start.trail;
        const a = tr[0], b = tr[tr.length - 1];
        const dt = a && b ? Math.max(16, b.t - a.t) / 16.7 : 1;
        const vx = a && b ? Math.max(-38, Math.min(38, (b.x - a.x) / dt)) : 0;
        const vy = a && b ? Math.max(-38, Math.min(38, (b.y - a.y) / dt)) : 0;
        throwHim(vx, vy);
        return;
      }
      if (start.charged) return;
      const now = Date.now();
      if (now - taps.current.last < 280) {
        window.clearTimeout(taps.current.single);
        taps.current.last = 0;
        doubleTap();
      } else {
        taps.current.last = now;
        taps.current.single = window.setTimeout(singleTap, 280);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  function onHoverMove(e) {
    if (press.current || busy.current) return;
    const r = rub.current, now = Date.now();
    if (now < r.cool) return;
    // a rub = the pointer changes direction over him several times, quickly
    if (now - r.since > 1500) { r.dist = 0; r.since = now; r.dir = 0; }
    const m = e.movementX || 0;
    if (Math.abs(m) < 2 || Math.abs(m) > 40) return;
    const dir = Math.sign(m);
    if (r.dir && dir !== r.dir) r.dist += 1;
    r.dir = dir;
    if (r.dist >= 5) {
      r.dist = 0; r.cool = now + 6000;
      setMoodFor('love', 2200); doTrick('squish', 700); burst('heart', 7);
      say('Purrrr 🥰', 2000);
    }
  }

  const hide = () => {
    setMenu(false); setRing(null);
    say('Bye bye! 👋', 900);
    doTrick('wave', 900);
    window.setTimeout(() => { setHidden(true); write('pip-hidden', true); }, 650);
  };
  // comes back down his cable from the top
  const unhide = () => {
    entered.current = false;
    try { sessionStorage.removeItem('sparky-dropped'); } catch { /* fine */ }
    setPhase('wait');
    setHidden(false); write('pip-hidden', false);
    window.setTimeout(() => { say('Missed me? 😄', 2200); setMoodFor('giggle', 1500); }, 2600);
  };
  const restart = () => { setMenu(false); write(stepKey, 0); setIdx(0); scrolledFor.current = -1; say('Okay, from the top! 🎬', 1800); };

  if (!role || !tour.length) return null;

  // hidden: yanked up by his tail cable, upside down; only his prong tips peek from the top edge
  if (hidden) {
    return (
      <button type="button" className="sp-hidden" style={{ left: Math.min(Math.max(8, pos.x), window.innerWidth - 60) }} onClick={unhide} aria-label="Bring Sparky back">
        <span className="sp-hidden-body"><SparkySvg mood="happy" role={role} /></span>
      </button>
    );
  }

  const text = menu ? '' : msg.text;
  const above = pos.y > 150;
  const bubbleX = Math.min(Math.max(10, pos.x + W / 2 - 120), window.innerWidth - 250);
  const yelling = msg.kind === 'yell' && Date.now() < flash.current.until;

  return (
    <>
      {ring && !menu && !held && <div className="sp-ring" style={{ transform: `translate(${ring.x}px, ${ring.y}px)`, width: ring.w, height: ring.h }} aria-hidden="true" />}
      {phase === 'drop' && <div className="sp-cable" style={{ left: pos.x + W / 2 - 1.5, height: Math.max(0, pos.y + 8) }} aria-hidden="true" />}

      <div
        ref={me}
        className={`sp ${phase === 'drop' ? 'sp-drop' : ''} ${flying ? 'sp-flying' : ''} ${held ? 'sp-held' : ''} ${trick ? `sp-t-${trick}` : ''} sp-m-${mood} sp-face-${pos.face}`}
        style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
      >
        <button
          type="button"
          className="sp-body"
          onPointerDown={onPointerDown}
          onPointerMove={onHoverMove}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); singleTap(); } }}
          onContextMenu={(e) => { e.preventDefault(); setMenu((m) => !m); }}
          aria-label="Sparky, your little guide. Tap to play, double tap for a trick, hold to charge, drag to throw"
        >
          <SparkySvg mood={mood} yelling={yelling} role={role} />
        </button>
        <button type="button" className="sp-more" onClick={() => setMenu((m) => !m)} aria-label="Sparky menu" aria-expanded={menu}>⋯</button>
        <span className="sp-bits" aria-hidden="true">
          {bits.map((b) => (
            <i key={b.id} className={`sp-bit sp-bit-${b.type}`} style={{ '--dx': `${b.dx}px`, '--dy': `${b.dy}px`, '--r': `${b.r}deg`, animationDelay: `${b.d}s` }}>
              {b.type === 'heart' ? '❤' : b.type === 'bolt' ? '⚡' : ''}
            </i>
          ))}
        </span>
      </div>

      {(menu || text) && !held && (
        <div
          className={`sp-bubble ${above ? 'sp-above' : 'sp-below'} sp-k-${msg.kind}`}
          style={{ left: bubbleX, top: above ? undefined : pos.y + H + 14, bottom: above ? window.innerHeight - pos.y + 8 : undefined, '--tip': `${pos.x + W / 2 - bubbleX}px` }}
          role="status"
          aria-live="polite"
        >
          {menu ? (
            <div className="sp-menu">
              <span>Need me? 🥺</span>
              <button type="button" onClick={hide}>Hide me 🙈</button>
              <button type="button" onClick={restart}>Restart the tour</button>
              {!done && step && <button type="button" onClick={() => { setMenu(false); advance(); }}>Skip this step</button>}
              <small>Tip: tap, double tap, hold, or drag me 😉</small>
            </div>
          ) : (
            <span className="sp-say" key={text}>{text}</span>
          )}
        </div>
      )}
    </>
  );
}
