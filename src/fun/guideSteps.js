/*
  Pip's tours, one per role. Each step:
    page      : page(s) where the step happens (omit = any page)
    nav       : sidebar label to point at when you're on the wrong page
    target    : () => element to point at
    say       : what Pip says (short!)
    donePage  : step is done once you reach this page
    doneWhen  : () => true once the step is done (checked every tick)
    doneClick : step is done when you click the target
*/
const $ = (sel) => document.querySelector(sel);
const visible = (el) => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
// first visible element under `sel` whose text matches `re`
export const byText = (sel, re) =>
  [...document.querySelectorAll(sel)].find((el) => visible(el) && re.test(el.textContent.trim())) || null;
export const navLink = (label) => document.querySelector(`.nav-link[aria-label="${label}"]`);
const first = (sel) => [...document.querySelectorAll(sel)].find(visible) || null;
// the smallest box that holds both buttons (e.g. the two workspace cards)
const around = (a, b) => {
  if (!a || !b) return a || b;
  let p = a.parentElement;
  while (p && !p.contains(b)) p = p.parentElement;
  return p;
};

const GUEST = [
  { page: 'landing', target: () => byText('button, a', /^Sign in/) || byText('button, a', /Enter the portal/), donePage: 'gate',
    say: 'Hi! I\'m Sparky ⚡ the tiniest guide at Elsewedy. Tap Sign in and let\'s go!' },
  { page: 'gate', target: () => around(byText('button', /^Employee Portal/), byText('button', /^Supplier Portal/)),
    doneWhen: () => Boolean($('input[type="password"]')),
    say: 'Team Elsewedy or team supplier? Pick your side 🧑‍💼🏭' },
  { page: 'gate', target: () => around(byText('button', /@(elsewedy|demo)\.com$/), byText('button', /@elsewedy\.com$|@demo\.com$/)) || byText('button', /@/),
    doneWhen: () => Boolean($('input[type="password"]')?.value),
    say: 'Shortcut: tap a demo account. The password is written right under it 😉' },
  { page: 'gate', target: () => byText('button[type="submit"]', /Sign In/i),
    say: 'Now hit Sign In. I\'ll meet you inside 🚪' },
];

const EMPLOYEE = [
  { nav: 'Create Request', target: () => navLink('Create Request'), donePage: 'create-request',
    say: 'Need something bought? Your first request starts right here 👇' },
  { page: 'create-request', nav: 'Create Request', target: () => first('.ai-draft'),
    doneWhen: () => Boolean($('.request-form input')?.value?.trim()),
    say: 'Lazy mode unlocked 😎 Type one line or drop a PDF, and Volt fills every field.' },
  { page: 'create-request', nav: 'Create Request', target: () => first('.request-form button[type="submit"]'), donePage: 'my-requests',
    say: 'Check the price, then hit Submit. I won\'t tell anyone the AI did it 🤫' },
  { nav: 'Supplier Offers', target: () => navLink('Supplier Offers'), donePage: 'supplier-offers',
    say: 'Sent! ✈️ The admin decides next. Supplier offers will land in here.' },
  { page: 'supplier-offers', nav: 'Supplier Offers', target: () => first('.ai-row-detail .approval-buttons') || first('.ai-group'), doneClick: true,
    say: '"Approved by AI" means Volt already checked it. Accept one to issue the PO 🧾' },
  { nav: 'Purchase Orders', target: () => navLink('Purchase Orders'), donePage: 'purchase-orders',
    say: 'Your orders live here. Follow the truck 🚚' },
  { page: 'purchase-orders', nav: 'Purchase Orders', target: () => byText('.main-area button', /confirm/i) || first('.main-area .card'), doneClick: true,
    say: 'Box arrived? Confirm receipt here and the deal is done ✅' },
];

const MANAGER = [
  { nav: 'Approvals', target: () => navLink('Approvals'), donePage: 'approvals',
    say: 'Hey boss 👔 requests are waiting for your decision in here.' },
  { page: 'approvals', nav: 'Approvals', target: () => first('.approval-section .approval-buttons') || first('.approval-section'), doneClick: true,
    say: 'Approve = it goes live to suppliers instantly. Reject = someone sighs loudly 😅' },
  { nav: 'Supplier Offers', target: () => navLink('Supplier Offers'), donePage: 'supplier-offers',
    say: 'Offers come in here. Volt approves the good ones itself ✨' },
  { page: 'supplier-offers', nav: 'Supplier Offers', target: () => first('.ai-row-detail .approval-buttons') || first('.ai-group'), doneClick: true,
    say: 'You only judge the "maybe" pile. Approve, hold, revise or reject 👑' },
  { nav: 'Audit Log', target: () => navLink('Audit Log'), donePage: 'audit-log',
    say: 'Every click is recorded here. Yes, yours too 👀' },
];

const SUPPLIER = [
  { nav: 'Available Requests', target: () => navLink('Available Requests'), donePage: 'available-requests',
    say: 'Welcome, partner 🤝 Fresh Elsewedy tenders are waiting in here.' },
  { page: 'available-requests', nav: 'Available Requests', target: () => byText('.main-area button', /^Quote$/), donePage: 'ai-assistant',
    say: 'Spot one you like? Tap Quote 💸' },
  { page: 'ai-assistant', target: () => first('.ai-pdf .ai-drop'), doneWhen: () => Boolean($('.ai-pdf-done')),
    say: 'Drop your quotation PDF here. It fills the boring fields for you 📄' },
  { page: 'ai-assistant', target: () => byText('.main-area button', /Review Quotation/), donePage: 'review-quotation',
    say: 'Every field filled? Review it ✅' },
  { page: 'review-quotation', target: () => byText('.modal-actions button', /Confirm Submission/) || byText('.main-area button', /Confirm .* Submit/), donePage: 'supplier-request-tracking',
    say: 'Last look, then send it flying 🚀' },
  { page: 'supplier-request-tracking', target: () => first('.request-summary'), doneClick: true,
    say: 'Volt is judging your offer right now… 80%+ gets approved on the spot ✨' },
  { nav: 'Order Tracking', target: () => navLink('Order Tracking'), donePage: 'order-tracking',
    say: 'Won the deal? Update the order here. Dates are required, sorry not sorry 😌' },
];

export const TOURS = { guest: GUEST, employee: EMPLOYEE, manager: MANAGER, supplier: SUPPLIER };

export const HELLO = {
  guest: 'Hi! I\'m Sparky ⚡',
  employee: 'Welcome in! 👋 Let\'s get things bought.',
  manager: 'The boss is here 👑 Let me show you around.',
  supplier: 'Welcome, partner! 🤝 Let\'s win you a deal.',
};

export const LOST = [
  'Psst… we were doing something over here 👉',
  'Wrong way! 😄 This way.',
  'Sightseeing? Cute. We\'re going here though 👇',
];

export const CHEERS = ['Nice! 🎉', 'Look at you go 🔥', 'Pro move 😎', 'Yesss! 💪', 'Too easy for you 😌', 'Clean! ✨'];

export const PATIENT = ['Hellooo? 👀 Still with me?', 'Psst… I\'m right here 🥺', '*taps foot* 🦶'];

export const YELLS = [
  'HEY! 😤 Back to work!',
  'Yalla yalla! That request won\'t make itself 😤',
  'I\'m tiny but I\'m FURIOUS 😤',
  'Don\'t make me come over there! 😤⚡',
  'Elsewedy is waiting! Move it move it! 📣',
];

export const WELCOME_BACK = ['Yay, you\'re back! 🥹 You\'ve got this 💪', 'There you are! I believe in you 💪✨', 'Sorry for yelling 🥺 Let\'s finish this together!'];

export const TAPS = [
  { mood: 'giggle', trick: 'squish', say: 'Hehe, that tickles! 😆' },
  { mood: 'love', trick: 'hearts', say: 'Aww 🥰' },
  { mood: 'happy', trick: 'wave', say: 'Hi hi! 👋' },
  { mood: 'shy', trick: 'squish', say: 'Stop it, you\'re making me blush 🙈' },
  { mood: 'wow', trick: 'spin', say: 'Wheee! 🌀' },
  { mood: 'wow', trick: 'boop', say: 'Boop! 👉' },
];

export const DONE = 'That\'s the whole tour 🎉 You\'re a pro now. I\'m right here if you need me.';
