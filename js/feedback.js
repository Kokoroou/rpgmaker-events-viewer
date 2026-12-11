/* ── Feedback: Yes/No, then stars + comment; bug/idea form ─
   Same card, rules and payload as MakerLens Assets js/feedback.js, under this
   tool's own inbox project and storage key. One card (#feedback in index.html),
   one view at a time:
     ask    — asked automatically ONCE, from the 2nd loaded game on, and only after
              the person has USED the tool on that game (FB_USE_AT uses of a main
              feature: a page's graph shown, the scene player closed; noteUse()).
              One tap: "Did MakerLens Events show you what you were looking for?"
              Yes / No. The answer is NOT sent: it only picks the questions of
              step 2. Non-modal; ignored for IDLE_MS it slips away (counts as
              "not now"). Not shown with Do Not Track / Global Privacy Control,
              off the public site, or when localStorage is unavailable.
     rate   — right after Yes/No: the stars and an optional one-line comment, its
              question picked by the answer (FB_ASKS). A star tap SENDS the
              rating; Enter sends the comment (kind 'idea' with the same stars
              plus the signed `ref` the inbox returned for the star, so both
              become ONE entry; without a star, an idea with no rating).
     report — from About ("Report a bug or idea"): Bug / Idea + message.
     thanks — short confirmation, closes by itself.

   Remembered in localStorage['mle-feedback'] (own key: the MakerLens family
   shares one origin, Assets uses 'feedback'), never sent:
     { v: 1, opens, done, skips, nextAt }

   Sent ONLY when the user taps a star or presses Send, to the feedback inbox
   (private repo Kokoroou/feedbacks, project 'makerlens-events'):
     { project, kind, rating, comment, lang, meta: { opens (bucket), browser (bug only, removable) }, ref }
   NEVER sent: file, map, event or switch names, dialogue, game titles or any
   other game data. Documented in the MakerLens privacy page (/privacy.html#feedback); update
   it if the payload changes. The endpoint is the only extra host in the CSP. */

const FB_ENDPOINT = 'https://feedback.kokoroou.workers.dev/api/submit';
const FB_PROJECT  = 'makerlens-events';
const FB_STORE    = 'mle-feedback';
const FB_HOST     = 'makerlens.kokoroou.com';
const FB_ASK_AT   = 2;   // ask from the 2nd loaded game…
const FB_USE_AT   = 2;   // …once a main feature has been used twice on that game
const FB_SKIP_GAP = 5;   // "Not now" → ask again 5 games later…
const FB_MAX_SKIP = 2;   // …and never after the 2nd "Not now"
const FB_MAX_LEN  = 1000;
// Step 2 after Yes / No: the title over the stars and the comment's question.
const FB_ASKS = {
  yes: { rate: 'Glad to hear it! How would you rate MakerLens Events?', follow: 'What do you like most, or what is missing?' },
  no:  { rate: 'Sorry about that. How would you rate MakerLens Events?', follow: 'What were you looking for, and what went wrong?' },
};

const fbFresh  = () => ({ v: 1, opens: 0, done: false, skips: 0, nextAt: FB_ASK_AT });
const fbBucket = n => n <= 0 ? '' : n <= 2 ? String(n) : n <= 5 ? '3-5' : n <= 10 ? '6-10' : '11+';
const fbShouldAsk = s => !s.done && s.skips < FB_MAX_SKIP && s.opens >= s.nextAt;
const fbEvent = use => { if (typeof trackUse === 'function') trackUse(use); };   // js/analytics.js: feedback_show / feedback_skip / feedback_send
const fbLang = l => String(l || '').slice(0, 2).toLowerCase().replace(/[^a-z]/g, '');

// "Chrome 131 · Windows": shown in the bug form, so the user sees exactly what is sent.
function fbBrowser(ua) {
  const m = ua.match(/(Edg|OPR|Firefox|Chrome|Version)\/(\d+)/g) || [];
  const v = n => { const x = m.find(s => s.startsWith(n + '/')); return x && x.split('/')[1]; };
  const b = v('Edg') ? 'Edge ' + v('Edg')
    : v('OPR') ? 'Opera ' + v('OPR')
    : v('Firefox') ? 'Firefox ' + v('Firefox')
    : v('Chrome') ? 'Chrome ' + v('Chrome')
    : /Safari/.test(ua) && v('Version') ? 'Safari ' + v('Version')
    : 'Other browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android'
    : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS'
    : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Other OS';
  return `${b} · ${os}`;
}

// The whole request body. Only these keys ever leave the page.
function fbBody(fields, opens, lang, honeypot) {
  const meta = { opens: fbBucket(opens) };
  if (fields.meta && fields.meta.browser) meta.browser = fields.meta.browser;
  const body = {
    project: FB_PROJECT, kind: fields.kind, rating: fields.rating ?? null,
    comment: String(fields.comment || '').slice(0, FB_MAX_LEN), lang: fbLang(lang), meta,
  };
  if (fields.ref) body.ref = fields.ref;
  if (honeypot) body.website = honeypot;   // bots fill it; the inbox drops those
  return body;
}

const Feedback = (() => {
  const $f = id => document.getElementById(id);
  const card = $f('feedback');
  if (!card) return { noteOpen() {}, noteUse() {} };

  const IDLE_MS = 45000, FOLLOW_MS = 20000;
  const publicSite = location.hostname === FB_HOST;
  const forced  = new URLSearchParams(location.search).has('feedback'); // test the prompt anywhere
  const noTrack = navigator.doNotTrack === '1' || !!navigator.globalPrivacyControl;

  const errEl = $f('fb-error'), note = $f('fb-note'), noteSend = $f('fb-note-send');
  const msg = $f('fb-msg'), sendBtn = $f('fb-send'), env = $f('fb-env');

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(FB_STORE) || 'null');
      return s && s.v === 1 ? s : fbFresh();
    } catch { return null; }
  }
  function save(s) {
    try { localStorage.setItem(FB_STORE, JSON.stringify(s)); return true; } catch { return false; }
  }

  let view = null, rating = 0, ratingRef = '', sending = false, showTimer = 0, idleTimer = 0, touched = false;

  let armed = false, uses = 0;   // this game: may ask (noteOpen), main features used (noteUse)
  const stars = card.querySelector('.fb-stars');

  // Untouched, a card slips away: before anything is sent it counts as "not now".
  function idle(ms) {
    clearTimeout(idleTimer);
    touched = false;
    idleTimer = setTimeout(() => { if (!touched && !note.value) (rating ? close() : dismiss()); }, ms);
  }

  function setView(v) {
    view = v;
    card.dataset.view = v;
    card.setAttribute('aria-labelledby', v === 'rate' ? 'fb-rate-q' : v === 'report' ? 'fb-report-title' : 'fb-title');
    errEl.textContent = '';
    clearTimeout(idleTimer);
    touched = false;
    if (v === 'ask' || v === 'rate') idle(IDLE_MS);
    if (v === 'thanks') idleTimer = setTimeout(close, 1600);
  }

  // Yes / No → step 2. The answer only picks the questions; it is never sent.
  function answer(a) {
    const q = FB_ASKS[a] || FB_ASKS.yes;
    $f('fb-rate-q').textContent = q.rate;
    $f('fb-follow-q').textContent = q.follow;
    setView('rate');
  }

  function showStars(n) {
    card.querySelectorAll('.fb-stars label').forEach((l, i) => l.classList.toggle('on', i < n));
    stars.disabled = n > 0;
  }

  function open(v) {
    card.querySelectorAll('form').forEach(f => f.reset());
    card.querySelectorAll('.fb-yn-btn').forEach(b => b.addEventListener('click', () => answer(b.dataset.answer)));
  card.querySelectorAll('input[name="fb-rating"]').forEach(r => { r.checked = false; });
    rating = 0;
    ratingRef = '';
    showStars(0);
    note.style.height = '';
    noteSend.disabled = sendBtn.disabled = true;
    env.setAttribute('aria-pressed', 'true');
    $f('fb-env-value').textContent = fbBrowser(navigator.userAgent);
    syncKind();
    setView(v);
    card.hidden = false;
    requestAnimationFrame(() => card.classList.add('open'));
  }

  function close() {
    clearTimeout(idleTimer);
    card.classList.remove('open');
    card.hidden = true;
    view = null;
  }

  function syncKind() {
    const bug = $f('fb-kind-bug').checked;
    card.dataset.kind = bug ? 'bug' : 'idea';
    msg.placeholder = bug ? 'What happened? What did you do just before?' : 'Your idea or comment';
  }

  // Called by loadFolder() [loader.js] after a game loaded successfully: counts the open and
  // arms the card for this game; it shows only after noteUse().
  function noteOpen() {
    armed = false;
    uses = 0;
    clearTimeout(showTimer);
    if ((!publicSite || noTrack) && !forced) return;
    const s = load();
    if (!s) return;                       // cannot remember the answer → never ask
    s.opens = Math.min((s.opens || 0) + 1, 999);
    if (!save(s)) return;
    armed = forced || fbShouldAsk(s);
  }

  // A main feature has just been used (a page's graph shown, the scene player closed).
  function noteUse() {
    if (!armed || ++uses < (forced ? 1 : FB_USE_AT)) return;
    armed = false;
    scheduleShow();
  }

  // A moment after that, and only when nothing else is in front.
  function scheduleShow() {
    clearTimeout(showTimer);
    let tries = 0;
    const player = $f('player');
    const busy = () => $f('about-modal').classList.contains('open') || (player && !player.hidden)
      || (typeof Loader !== 'undefined' && Loader.active) || document.visibilityState !== 'visible';
    const tryShow = () => {
      if (!card.hidden) return;
      if (busy()) { if (++tries < 120) showTimer = setTimeout(tryShow, 1000); return; }
      open('ask');
      fbEvent('feedback_show');
    };
    showTimer = setTimeout(tryShow, 1500);
  }

  function dismiss() {
    if (sending) return;
    if (view === 'ask' || (view === 'rate' && !rating)) {   // nothing sent yet: "not now"
      const s = load();
      if (s && !s.done) { s.skips = (s.skips || 0) + 1; s.nextAt = s.opens + FB_SKIP_GAP; save(s); }
      fbEvent('feedback_skip');
    }
    close();
  }

  async function post(fields) {
    const s = load() || fbFresh();
    // text/plain keeps it a "simple" CORS request (no preflight round trip).
    const res = await fetch(FB_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(fbBody(fields, s.opens || 0, navigator.language, $f('fb-website').value)),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (res.status === 429) throw new Error('Too many messages from your network. Try again in a minute.');
    if (!res.ok) throw new Error(`Couldn't send (error ${res.status}).`);
    if (res.status !== 200) return null;  // a star answers { ref }; the rest 204
    try { return await res.json(); } catch { return null; }
  }

  async function run(task, busyEl) {
    if (sending) return false;
    sending = true;
    errEl.textContent = '';
    busyEl?.classList.add('fb-busy');
    try {
      await task();
      return true;
    } catch (e) {
      errEl.textContent = e instanceof TypeError || !e.message
        ? (publicSite ? "Couldn't send. Check your connection and try again."
                      : 'Feedback can only be sent from the online site.')
        : e.message;
      return false;
    } finally {
      sending = false;
      busyEl?.classList.remove('fb-busy');
    }
  }

  // The first thing the card sends (a star, or a comment without one): never asked again.
  function sent() {
    const s = load();
    if (s && !s.done) { s.done = true; save(s); fbEvent('feedback_send'); }
  }

  // Star tapped → the rating is sent right away; the comment box stays for a few words.
  async function rate(n) {
    if (rating) return;
    rating = n;
    const ok = await run(async () => {
      const r = await post({ kind: 'rating', rating: n });
      ratingRef = typeof r?.ref === 'string' ? r.ref : '';
    }, stars);
    if (!ok) { rating = 0; card.querySelectorAll('input[name="fb-rating"]').forEach(r => { r.checked = false; }); return; }
    sent();
    showStars(n);
    const q = $f('fb-rate-q');
    q.textContent = ' Rating sent.';
    q.insertAdjacentHTML('afterbegin', '<span class="fb-done">Thanks!</span>');
    idle(FOLLOW_MS);
  }

  async function sendNote() {
    const text = note.value.trim();
    if (!text) return;
    const ok = await run(() => post({ kind: 'idea', rating: rating || null, comment: text, ref: ratingRef }), card.querySelector('.fb-follow'));
    if (ok) { sent(); $f('fb-thanks-text').textContent = 'Thanks!'; setView('thanks'); }
  }

  async function sendReport() {
    const text = msg.value.trim();
    if (!text) return;
    const bug = $f('fb-kind-bug').checked;
    const browser = bug && env.getAttribute('aria-pressed') === 'true' ? fbBrowser(navigator.userAgent) : '';
    const ok = await run(() => post({ kind: bug ? 'bug' : 'idea', comment: text, meta: { browser } }),
      card.querySelector('.fb-report'));
    if (ok) { $f('fb-thanks-text').textContent = 'Sent. Thanks!'; setView('thanks'); }
  }

  card.querySelectorAll('input[name="fb-rating"]').forEach(r =>
    r.addEventListener('change', () => { if (r.checked) rate(+r.value); }));

  const grow = el => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; };
  note.addEventListener('input', () => { touched = true; noteSend.disabled = !note.value.trim(); grow(note); });
  note.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendNote(); }
  });
  noteSend.closest('form').addEventListener('submit', e => { e.preventDefault(); sendNote(); });

  msg.addEventListener('input', () => { sendBtn.disabled = !msg.value.trim(); });
  msg.addEventListener('keydown', e => {   // multi-line reports: Ctrl/Cmd+Enter sends
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendReport(); }
  });
  sendBtn.closest('form').addEventListener('submit', e => { e.preventDefault(); sendReport(); });
  card.querySelectorAll('input[name="fb-kind"]').forEach(r => r.addEventListener('change', syncKind));
  env.addEventListener('click', () => env.setAttribute('aria-pressed', env.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'));

  // Any interaction keeps the card from slipping away.
  ['pointerdown', 'focusin', 'keydown'].forEach(t => card.addEventListener(t, () => { touched = true; }));
  // Keys typed in the card stay in the card (app.js uses Ctrl+Z / Esc on the document).
  card.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') dismiss();
  });
  $f('fb-close').addEventListener('click', dismiss);

  $f('about-feedback-btn').addEventListener('click', () => {
    clearTimeout(showTimer);
    $f('about-modal').classList.remove('open');
    open('report');
    setTimeout(() => msg.focus(), 50);
  });

  return { noteOpen, noteUse };
})();
