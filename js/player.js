/* ── Scene player: a dark lightbox that plays a scene like the game ──
   Like a video preview on Google Drive: the page dims, the scene sits in the middle
   at the game's screen size (scaled to fit), the controls run along the bottom.
   Each step of the timeline (scene-script.js) is one message with the pictures and
   music of that moment. Keys follow YouTube: k / Space: play-pause (auto play),
   → / l / a click: next line, ← / j: back, Shift+N / Shift+P: next / previous scene,
   f: full screen, m: mute, ↑ / ↓: volume, c: hide the dialogue (captions), Esc: close.
   Full screen (and a phone held sideways) lays the controls over the scene and hides them
   after PLAYER_IDLE without input, like a video player; the button also turns a phone to
   landscape where the browser allows it.
   Scenes run on into each other (in the sidebar's order, findScenes()): next on the
   last message opens the next scene, back on the first one opens the previous scene
   at its end; Shift+← / Shift+→ jump a whole scene. Auto play carries on.
   Moving forward one step plays it like the game: its animation frames first (picture
   flips and moves, sounds on their frame), then its message. Seeking or going back
   shows the step at once, without sound effects, and stops the ones still playing.
   Like the game, sound effects run on into the next message; an ME holds the BGM
   until it ends. A click during an animation
   skips it (the skipped frames stay silent).
   Messages type themselves out at reading speed (PLAYER_WPM); a click
   while typing shows the whole message, like the game. */
const PLAYER_PREF_KEY = 'mle-player';      // { vol, muted } of this viewer (never sent)
const PLAYER_FACE = 144;                   // face graphics: 4×2 cells of 144px
const PLAYER_MSG_H = 180;                  // message window: 4 lines, like the game
const PLAYER_TEXT_H = 144;                 // its text: 4 lines of 36px
const PLAYER_MIN_FONT = 16;                // smallest font a long message may shrink to (fitText)
const PLAYER_WPM = 300;                    // reading speed: typing and auto play
const PLAYER_HOLD = 2000;                  // auto play: time to read / look at the CG once a message is shown (ms)
const PLAYER_TOP_MARGIN = 260;              // room beside the stage that takes the title (topBar)
const PLAYER_IDLE = 3000;                  // full screen: the controls fade out after this long without input (ms)
// A phone held sideways: the scene takes the whole screen, controls over it.
const PLAYER_SIDEWAYS = window.matchMedia ? matchMedia('(orientation: landscape) and (max-height: 500px)') : null;
const PLAYER_CJK = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af\uff66-\uff9f]/g;

// How long a message takes to read at PLAYER_WPM: words split by spaces, and two
// CJK characters (written without spaces) count as one word.
function playerReadMs(text) {
  const cjk = (text.match(PLAYER_CJK) || []).length;
  const words = (text.replace(PLAYER_CJK, ' ').match(/\S+/g) || []).length;
  return (words + cjk / 2) / PLAYER_WPM * 60000;
}

const Player = {
  el: null,
  steps: [], i: 0, list: null,
  auto: false, timer: 0,
  anim: null,               // { step, k, timer } while a step's animation plays
  typing: null,             // { chars, n, start, per, raf, choices } while a message types out
  hideMsg: false,           // H: the dialogue is hidden to see the pictures
  vol: 0.8, muted: false,
  W: SCREEN_MV.width, H: SCREEN_MV.height,
  screen: null,             // the game's screen size once Media.screen is in ({width, height, guess?})
  imgs: new Map(),          // picture id → <img>
  loops: { bgm: null, bgs: null, bgs2: null, bgs5: null },   // { name, audio, token }; bgs2, bgs5: extra BGS lines
  oneShots: new Set(),               // SE / ME playing now (each tagged with its kind)
  me: null,                          // the ME playing now: the BGM waits for it, like the game
  soundGen: 0,                       // bumped on every step change: late loads of old sounds stay silent
  missing: new Set(),
  lastFocus: null,
  pseudoFull: false,        // full screen without the Fullscreen API (iPhone): the page itself
  idleTimer: 0,
  touch: false,             // the last input was a touch (no hover to keep the controls up)

  init() {
    const $ = id => document.getElementById(id);
    this.el = {
      root: $('player'), title: $('pl-title'), sub: $('pl-sub'), note: $('pl-note'),
      main: $('pl-main'), frame: $('pl-frame'), stage: $('pl-stage'), pics: $('pl-pics'), fade: $('pl-fade'),
      msg: $('pl-msg'), namebox: $('pl-namebox'), face: $('pl-face'), text: $('pl-text'), choices: $('pl-choices'),
      seek: $('pl-seek'), count: $('pl-count'), auto: $('pl-auto'), mute: $('pl-mute'), volume: $('pl-vol'),
      hide: $('pl-hide'), scenePrev: $('pl-scene-prev'), sceneNext: $('pl-scene-next'),
      full: $('pl-full'), bar: $('pl-bar'), sr: $('pl-sr'),
    };
    // The text is two spans: what has been typed, and the rest laid out but invisible.
    this.el.shown = document.createElement('span');
    this.el.rest = document.createElement('span');
    this.el.rest.className = 'pl-rest';
    this.el.text.append(this.el.shown, this.el.rest);
    try {
      const p = JSON.parse(localStorage.getItem(PLAYER_PREF_KEY) || '{}');
      if (typeof p.vol === 'number') this.vol = Math.max(0, Math.min(1, p.vol));
      this.muted = !!p.muted;
    } catch {}
    this.el.volume.value = Math.round(this.vol * 100);

    $('pl-close').addEventListener('click', () => this.close());
    $('pl-prev').addEventListener('click', () => this.back());
    $('pl-next').addEventListener('click', () => this.next());
    $('pl-side-prev').addEventListener('click', () => this.back());
    $('pl-side-next').addEventListener('click', () => this.next());
    this.el.scenePrev.addEventListener('click', () => this.toScene(-1));
    this.el.sceneNext.addEventListener('click', () => this.toScene(1));
    this.el.hide.addEventListener('click', () => this.setHideMsg(!this.hideMsg));
    this.el.auto.addEventListener('click', () => this.setAuto(!this.auto));
    this.el.mute.addEventListener('click', () => this.setMuted(!this.muted));
    this.el.volume.addEventListener('input', () => {
      this.vol = this.el.volume.value / 100;
      if (this.muted && this.vol > 0) this.muted = false;
      this.applyVolume();
    });
    this.el.seek.addEventListener('input', () => this.go(+this.el.seek.value));
    this.el.stage.addEventListener('click', e => {
      if (e.target.closest('.pl-choice')) return;
      if (this.hideMsg) this.setHideMsg(false);   // like the game: a click brings the window back
      else this.next();
    });
    this.el.main.addEventListener('click', e => { if (e.target === this.el.main && !this.overlay()) this.close(); });
    this.el.full.addEventListener('click', () => this.toggleFull());
    document.addEventListener('keydown', e => this.onKey(e), true);
    document.addEventListener('fullscreenchange', () => this.layout());
    document.addEventListener('webkitfullscreenchange', () => this.layout());
    if (PLAYER_SIDEWAYS && PLAYER_SIDEWAYS.addEventListener) PLAYER_SIDEWAYS.addEventListener('change', () => this.layout());
    for (const t of ['pointermove', 'pointerdown']) this.el.root.addEventListener(t, e => { this.touch = e.pointerType === 'touch'; this.wake(); });
    this.el.root.addEventListener('focusin', () => this.wake());
    new ResizeObserver(() => this.fit()).observe(this.el.main);
    this.applyVolume();
  },

  // entry: { title, sub, list } — list is the command list of the event page / common event.
  // opts.cont: moving on from the scene on screen (toScene): the music, pictures, stage
  // size, hidden dialogue and auto play carry over, so one scene runs into the next.
  // opts.atEnd: open on the last message (going back from the next scene).
  // opts.at: open at this command of the list (the inspector's Play from here).
  open(entry, opts) {
    opts = opts || {};
    if (!this.el) this.init();
    const cont = !!opts.cont && !this.el.root.hidden;
    const auto = cont && this.auto;
    this.stop(cont);
    holdGraph(true);   // the page behind is laid out once the player closes (graph.js)
    this.list = entry.list;
    const ctx = { mapId: entry.mapId, evId: entry.evId };
    let start = 0;
    if (opts.at >= 0) {   // Play from here: the way to that command (sceneTimelineFrom)
      const t = sceneTimelineFrom(entry.list, playerCommon, ctx, opts.at);
      this.steps = t.steps;
      start = t.start;
    } else this.steps = sceneTimeline(entry.list, playerCommon, ctx);
    this.missing = new Set();
    this.el.title.textContent = entry.title || 'Scene';
    this.el.sub.textContent = (entry.sub || '') + (S.save ? ` · from ${S.save.name}` : '');
    if (!cont) {
      this.el.root.hidden = false;
      document.body.classList.add('pl-open');
      this.lastFocus = document.activeElement;
      this.setHideMsg(false);
      // The stage waits for the screen size before a picture may change it (grow), so a
      // picture that loads first is never measured against MV's default by mistake.
      this.screen = null;
      const start = Media.grown || SCREEN_MV;
      this.setStage(start.width, start.height);
      this.setMessageScale(1);
      if (Media.screen) Media.screen.then(s => {
        if (this.el.root.hidden) return;
        this.screen = s.guess && Media.grown ? Media.grown : s;
        this.setStage(this.screen.width, this.screen.height);
        this.setMessageScale(messageScale(this.screen));
        for (const img of this.imgs.values()) this.grow(img);
      });
    }
    this.el.root.focus();
    this.layout();
    this.note();
    this.sceneButtons();
    if (opts.atEnd) this.render(Math.max(0, this.steps.length - 1), false);
    else this.render(start, true);
    if (auto || opts.auto) this.setAuto(true);
  },

  close() {
    if (!this.el || this.el.root.hidden) return;
    this.stop();
    if (this.fullElement()) this.exitFull();
    this.pseudoFull = false;
    clearTimeout(this.idleTimer);
    this.el.root.hidden = true;
    this.el.root.classList.remove('pl-ov', 'pl-idle', 'pl-full');
    document.body.classList.remove('pl-open');
    holdGraph(false);
    if (this.lastFocus && this.lastFocus.focus) this.lastFocus.focus();
    if (typeof Feedback !== 'undefined') Feedback.noteUse();   // a main feature used (js/feedback.js)
  },

  // Silence and forget the previous scene. cont: the next scene follows on, so the
  // music and pictures stay until its first step replaces them (no gap, and the same
  // BGM does not start over).
  stop(cont) {
    this.stopAnim();
    this.stopTyping();
    this.setAuto(false);
    if (cont) return;
    for (const k in this.loops) this.setLoop(k, null);
    this.stopOneShots();
    for (const img of this.imgs.values()) img.remove();
    this.imgs.clear();
  },

  setStage(w, h) {
    this.W = w;
    this.H = h;
    this.el.stage.style.width = this.W + 'px';
    this.el.stage.style.height = this.H + 'px';
    this.fit();
    this.placePopup();
  },

  // A smaller message window (messageScale), its name box and choices with it. The text
  // gets a different width, so it is fitted again. A balloon keeps the game's own font.
  setMessageScale(k) {
    this.msgScale = k;
    this.el.msg.style.zoom = k === 1 || this.popup ? '' : k;
    if (!this.el.msg.hidden && this.fitArgs) this.fitText(...this.fitArgs);
  },

  // Scale the stage (game pixels) to the space between the top bar and the controls, or to
  // the whole screen when the controls lie over it (full screen, phone sideways).
  fit() {
    if (!this.el || this.el.root.hidden) return;
    const ov = this.overlay();
    this.topBar(ov);
    const box = this.el.main.getBoundingClientRect();
    const side = ov ? 0 : box.width > 700 ? 128 : 16;
    const s = Math.max(0.1, Math.min((box.width - side) / this.W, (box.height - (ov ? 0 : 16)) / this.H));
    this.el.frame.style.width = Math.floor(this.W * s) + 'px';
    this.el.frame.style.height = Math.floor(this.H * s) + 'px';
    this.el.stage.style.transform = `scale(${s})`;
  },

  // A wide window leaves room beside the stage: the title and close button move there
  // (.pl-tall) and the stage gets the top bar's height too.
  topBar(ov) {
    const root = this.el.root, top = root.querySelector('.pl-top');
    const box = this.el.main.getBoundingClientRect();
    const h = box.height + (ov || root.classList.contains('pl-tall') ? 0 : top.offsetHeight);
    const margin = (box.width - this.W * Math.min((box.width - 128) / this.W, (h - 16) / this.H)) / 2;
    const tall = !ov && margin >= PLAYER_TOP_MARGIN;
    root.classList.toggle('pl-tall', tall);
    if (tall) root.style.setProperty('--pl-margin', Math.floor(margin) + 'px');
  },

  note() {
    const n = [];
    if (!this.steps.length) n.push('Nothing to play: no messages or pictures in this scene.');
    else if (!Media.root) n.push('Pictures and sound need the game folder (open it instead of data/).');
    else if (this.steps.some(s => s.live2d)) n.push('Live2D characters are not drawn.');
    else if (this.steps.some(s => s.standee)) n.push('Some stand pictures are not drawn.');
    else if (this.missing.size) n.push(`${this.missing.size} file${this.missing.size > 1 ? 's' : ''} not found`);
    this.el.note.textContent = n.join(' ');
    this.el.note.title = [...this.missing].join('\n');
  },

  next() {
    if (this.anim) return this.endAnim();
    if (this.typing) return this.endTyping();
    if (this.i < this.steps.length - 1) this.go(this.i + 1);
    else if (!this.toScene(1)) this.setAuto(false);
  },

  // Back one message; on the first one, the previous scene at its end.
  back() {
    if (this.i > 0) this.go(this.i - 1);
    else this.toScene(-1, true);
  },

  /* ── Scene to scene: the sidebar's list (findScenes) in order ── */
  // The scene `delta` away from the one on screen, or null (none, or a page that is
  // not in the list: a Preview of a page with too few pictures / messages).
  sceneAt(delta) {
    const all = findScenes();
    const k = all.findIndex(sc => sc.list === this.list);
    return k < 0 ? null : all[k + delta] || null;
  },

  // Open the next (1) / previous (-1) scene; the graph behind follows it.
  toScene(delta, atEnd) {
    const sc = this.sceneAt(delta);
    if (!sc) return false;
    playScene(sc, { cont: true, atEnd: !!atEnd });
    return true;
  },

  sceneButtons() {
    const prev = this.sceneAt(-1), next = this.sceneAt(1);
    this.el.scenePrev.disabled = !prev;
    this.el.sceneNext.disabled = !next;
    this.el.scenePrev.title = prev ? `Previous scene: ${prev.name} (Shift+P)` : 'No previous scene';
    this.el.sceneNext.title = next ? `Next scene: ${next.name} (Shift+N)` : 'No next scene';
  },

  /* ── Full screen, and the controls over the scene ── */
  fullElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; },
  isFull() { return this.pseudoFull || (!!this.el && this.fullElement() === this.el.root); },
  // The controls lie over the scene and hide themselves: full screen, or a phone held sideways.
  overlay() { return this.isFull() || !!(PLAYER_SIDEWAYS && PLAYER_SIDEWAYS.matches); },

  toggleFull() {
    if (this.isFull()) { this.exitFull(); return; }
    const root = this.el.root;
    const req = root.requestFullscreen || root.webkitRequestFullscreen;
    const landscape = () => { try { const o = screen.orientation; if (o && o.lock && this.W >= this.H) o.lock('landscape').catch(() => {}); } catch {} };
    if (!req) { this.pseudoFull = true; this.layout(); return; }   // iPhone: the page fills the screen, the viewer turns it
    try {
      const r = req.call(root, { navigationUI: 'hide' });
      if (r && r.then) r.then(landscape, () => { this.pseudoFull = true; this.layout(); });
      else landscape();
    } catch { this.pseudoFull = true; this.layout(); }
  },

  exitFull() {
    this.pseudoFull = false;
    try { const o = screen.orientation; if (o && o.unlock) o.unlock(); } catch {}
    if (this.fullElement()) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      try { const r = exit && exit.call(document); if (r && r.catch) r.catch(() => {}); } catch {}
    }
    this.layout();
  },

  layout() {
    if (!this.el || this.el.root.hidden) return;
    const full = this.isFull(), ov = this.overlay();
    this.el.root.classList.toggle('pl-full', full);
    this.el.root.classList.toggle('pl-ov', ov);
    this.el.full.setAttribute('aria-pressed', full ? 'true' : 'false');
    this.el.full.querySelector('use').setAttribute('href', full ? '#i-minimize' : '#i-maximize');
    this.el.full.title = full ? 'Exit full screen (f)' : 'Full screen (f)';
    this.el.full.setAttribute('aria-label', full ? 'Exit full screen' : 'Full screen');
    this.wake();
    this.fit();
  },

  // Any input shows the controls; over the scene they fade out again after PLAYER_IDLE,
  // unless the mouse rests on them.
  wake() {
    if (!this.el || this.el.root.hidden) return;
    this.el.root.classList.remove('pl-idle');
    clearTimeout(this.idleTimer);
    if (!this.overlay()) return;
    this.idleTimer = setTimeout(() => {
      if (!this.overlay() || this.el.root.hidden) return;
      const held = !this.touch && (this.el.bar.matches(':hover') || this.el.root.querySelector('.pl-top').matches(':hover'));
      const typing = document.activeElement === this.el.seek || document.activeElement === this.el.volume;
      if (held || typing) return this.wake();
      this.el.root.classList.add('pl-idle');
    }, PLAYER_IDLE);
  },

  /* ── Hide the dialogue to see the pictures alone ── */
  setHideMsg(on) {
    this.hideMsg = on;
    this.el.stage.classList.toggle('pl-hide-msg', on);
    this.el.hide.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.el.hide.querySelector('use').setAttribute('href', on ? '#i-eye' : '#i-eye-off');
    this.el.hide.title = on ? 'Show dialogue (c)' : 'Hide dialogue (c)';
    this.el.hide.setAttribute('aria-label', on ? 'Show dialogue' : 'Hide dialogue');
  },

  go(i) {
    if (!this.steps.length) return;
    i = Math.max(0, Math.min(this.steps.length - 1, i));
    const forward = i === this.i + 1;
    this.render(i, forward);
  },

  choose(k) {
    const step = this.steps[this.i];
    if (!step || !step.choices) return;
    if (k !== step.choices.chosen) this.steps = sceneChoose(this.steps, this.i, k, playerCommon);
    this.next();
  },

  render(i, play) {
    this.stopAnim();
    this.stopTyping();
    this.i = i;
    const step = this.steps[i];
    this.el.seek.max = Math.max(0, this.steps.length - 1);
    this.el.seek.value = i;
    this.el.count.textContent = this.steps.length ? `${i + 1} / ${this.steps.length}` : '0 / 0';
    if (!step) { this.el.msg.hidden = true; return; }

    // Like the game, SE / ME run on into the next message. Seeking or going back is
    // not something the game does: it silences them and the loads on the way.
    if (!play) this.stopOneShots();
    this.el.fade.classList.toggle('on', !!step.fade);
    this.setLoop('bgm', step.bgm);
    this.setLoop('bgs', step.bgs);
    for (const n of [2, 5]) this.setLoop('bgs' + n, step.lines && step.lines[n]);   // list-audio.js
    for (let k = i + 1; k <= i + 3 && k < this.steps.length; k++) this.preload(this.steps[k]);
    if (play && step.anim) {
      this.el.msg.hidden = true;
      this.anim = { step, k: 0, timer: 0 };
      this.tick();
      return;
    }
    this.renderPictures(step.pics);
    this.renderMessage(step.msg, step.choices, play);
    if (this.splitStep(step)) return this.render(i, play);
    if (play) for (const s of step.sounds) this.playOnce(s);
    this.schedule();
  },

  preload(step) {
    const names = new Set();
    for (const id in step.pics) names.add(step.pics[id].name);
    for (const f of step.anim || []) for (const id in f.pics) names.add(f.pics[id].name);
    for (const n of names) if (!n.startsWith('spine:')) Media.image('img/pictures', n);
  },

  // One animation frame, then wait as long as the game does (1/60 s per frame).
  tick() {
    const a = this.anim;
    if (!a) return;
    if (a.k >= a.step.anim.length) return this.endAnim();
    const f = a.step.anim[a.k];
    this.renderPictures(f.pics, true);
    for (const s of a.step.sounds) if (s.at === a.k) this.playOnce(s);
    a.k++;
    a.timer = setTimeout(() => this.tick(), Math.max(16, f.wait * 1000 / 60));
  },

  // The animation's end (or a click that skips it): the step as it rests, with its message.
  endAnim() {
    const a = this.anim;
    if (!a) return;
    clearTimeout(a.timer);
    this.anim = null;
    // Skipped frames stay silent (their sounds all at once would pile up); the sounds
    // that come with the message still play.
    const last = a.step.anim.length;
    for (const s of a.step.sounds) if (s.at === last) this.playOnce(s);
    this.renderPictures(a.step.pics);
    this.renderMessage(a.step.msg, a.step.choices, true);
    this.schedule();
  },

  stopAnim() {
    if (this.anim) clearTimeout(this.anim.timer);
    this.anim = null;
  },

  // animate: Move Picture durations become CSS transitions (frames → seconds).
  renderPictures(pics, animate) {
    for (const [id, img] of this.imgs) if (!pics[id]) { img.remove(); this.imgs.delete(id); }
    for (const id of Object.keys(pics).sort((a, b) => a - b)) {
      const p = pics[id];
      let img = this.imgs.get(id);
      if (img && !!p.spine !== img.classList.contains('pl-spine')) { img.remove(); img = null; }
      if (!img) {
        img = document.createElement(p.spine ? 'div' : 'img');
        img.className = p.spine ? 'pl-pic pl-spine' : 'pl-pic';
        if (!p.spine) {
          img.alt = '';
          img.draggable = false;
          img.addEventListener('load', () => { this.frame(img); this.grow(img); });
        }
        this.imgs.set(id, img);
      }
      this.el.pics.appendChild(img);   // keeps picture-number order
      if (p.spine) this.renderSpine(img, p);
      else if (img.dataset.name !== p.name) {
        img.dataset.name = p.name;
        img.removeAttribute('src');
        img.style.visibility = 'hidden';
        Media.image(p.dir || 'img/pictures', p.name).then(u => {
          if (img.dataset.name !== p.name) return;
          if (u) { img.src = u; img.style.visibility = ''; }
          else if (!p.skit) this.miss((p.dir || 'img/pictures') + '/' + p.name);   // a portrait layer may simply not exist
        });
      }
      img.dataset.origin = p.origin;
      img.dataset.fit = p.fit ? '1' : '';
      // A skit portrait layer (skit.js): centred on a tenth of the screen width, its bottom edge
      // at the screen's bottom plus an offset. A picture with `center` (the TS_ADVsystem
      // plugin's showPicture, adv.js) is placed from the middle of the stage by an offset.
      const px = p.center ? Math.floor(this.W / 2 + p.x) : p.x;
      const py = p.center ? Math.floor(this.H / 2 + p.y) : p.y;
      img.style.left = (p.skit ? Math.floor(p.x * this.W) : px) + 'px';
      img.style.top = (p.skit ? this.H + p.y : py) + 'px';
      img.style.transform = (p.origin === 1 ? 'translate(-50%, -50%) ' : p.origin === 2 ? 'translate(-50%, -100%) ' : '') + `scale(${p.sx / 100}, ${p.sy / 100})`;
      // A picture a plugin shows by name (no place known): the whole stage, picture centred and fitted.
      if (p.fit) {
        img.style.width = img.style.height = '100%';
        img.style.objectFit = 'contain';
        img.style.objectPosition = '';
      } else if (!pictureFrames(p.name)) {
        img.style.width = img.style.height = img.style.objectFit = '';
      }
      img.style.opacity = p.opacity / 255 * (p.spine ? (p.spine.visible ? p.spine.color[3] : 0) : 1);
      img.style.mixBlendMode = ['normal', 'plus-lighter', 'multiply', 'screen'][p.blend] || 'normal';
      const d = animate && p.dur ? p.dur / 60 : 0;
      img.style.transition = d ? `left ${d}s linear, top ${d}s linear, transform ${d}s linear, opacity ${d}s linear` : '';
    }
  },

  // A Spine character (spine.js): a box at the picture's place holding a canvas with the
  // pose, drawn off screen first so a change of expression does not blink.
  renderSpine(box, p) {
    const sp = p.spine, k = Math.min(1, Math.max(Math.abs(p.sx), Math.abs(p.sy)) / 100 * 1.5) || 1;
    const key = spineKey(sp) + k;
    box.dataset.name = p.name;
    if (box.dataset.key === key) { this.placeSpine(box, sp); return; }
    box.dataset.key = key;
    Media.spine(spineFile(S.spine, sp.skeleton)).then(asset => {
      if (box.dataset.key !== key) return;
      if (!asset) { box.textContent = ''; this.miss('img/spines/' + sp.skeleton); return; }
      const pose = spinePose(asset.data, asset.atlas, sp);
      const fit = Math.min(k, 4096 / Math.max(1, pose.w, pose.h));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(pose.w * fit));
      canvas.height = Math.max(1, Math.round(pose.h * fit));
      spineDraw(canvas.getContext('2d'), pose, asset.images, fit);
      canvas.style.width = pose.w + 'px';
      canvas.style.height = pose.h + 'px';
      box.dataset.x = pose.x;
      box.dataset.y = pose.y;
      box.textContent = '';
      box.appendChild(canvas);
      this.placeSpine(box, sp);
    });
  },

  // setOffset / setScale, in the picture's own units.
  placeSpine(box, sp) {
    const canvas = box.firstChild;
    if (canvas) canvas.style.transform = `translate(${sp.x}px, ${sp.y}px) scale(${sp.sx}, ${sp.sy}) translate(${box.dataset.x}px, ${box.dataset.y}px)`;
  },

  // A sprite sheet ("Name[CxR]", pictureFrames) shows its first frame: the <img> is one
  // frame big and the sheet sits at its top-left corner (object-fit: none), so position,
  // origin and zoom work on the frame like in the game.
  frame(img) {
    if (img.dataset.fit) return;
    const f = pictureFrames(img.dataset.name);
    const one = f && img.naturalWidth;
    img.style.width = one ? Math.floor(img.naturalWidth / f.cols) + 'px' : '';
    img.style.height = one ? Math.floor(img.naturalHeight / f.rows) + 'px' : '';
    img.style.objectFit = one ? 'none' : '';
    img.style.objectPosition = one ? '0 0' : '';
  },

  // A full-screen picture at the top-left corner bigger than MV's default size, when
  // that is only a guess: the game runs at that size (a resolution plugin we could not
  // read). It happens at most once per game (Media.grown); otherwise the stage keeps
  // the game's screen and clips bigger pictures, like the game.
  grow(img) {
    if (!this.screen || !img.complete || !img.naturalWidth || img.dataset.fit || pictureFrames(img.dataset.name)) return;
    if (img.dataset.origin !== '0' || img.style.left !== '0px' || img.style.top !== '0px') return;
    const s = stageFromPicture(this.screen, img.naturalWidth, img.naturalHeight);
    if (!s) return;
    Media.grown = this.screen = s;
    this.setStage(s.width, s.height);
  },

  // The author broke the lines for the game's font, narrower than this page's: a line
  // that would wrap is shown smaller (down to PLAYER_MIN_FONT) so the breaks hold. Joined
  // lines (flow, scene-script.js) are there to be wrapped, so their width shrinks nothing.
  // Either way a text taller than the window gets smaller, its line height with it, until
  // it is inside.
  fitText(on, flow) {
    const t = this.el.text;
    t.style.fontSize = t.style.lineHeight = '';
    if (!on) return;
    const css = getComputedStyle(t);
    const base = parseFloat(css.fontSize) || 26, line = parseFloat(css.lineHeight) || 36;
    let size = base;
    const set = n => {   // the font and its line height always move together
      size = n;
      t.style.fontSize = n + 'px';
      t.style.lineHeight = fontLine(base, line, n) + 'px';
    };
    if (!flow) {
      t.style.whiteSpace = 'pre';
      const need = t.scrollWidth, have = t.clientWidth;
      t.style.whiteSpace = '';
      if (have && need > have) set(Math.max(PLAYER_MIN_FONT, Math.floor(base * have / need * 10) / 10));
    }
    while (t.offsetHeight > PLAYER_TEXT_H && size > PLAYER_MIN_FONT) set(Math.max(PLAYER_MIN_FONT, size - 1));
  },

  // Text that still does not fit at the smallest font (lines too long for the window wrap
  // into more rows than it has): the step becomes several steps, each one window full,
  // like the game's click to go on. The pieces keep the pictures; only the first plays the
  // sounds and animation, only the last holds the choices. True when the step was split.
  splitStep(step) {
    const msg = step.msg, t = this.el.text;
    if (!msg || msg.scroll || msg.split || this.popup || this.el.msg.hidden || t.offsetHeight <= PLAYER_TEXT_H) return false;
    const { shown, rest } = this.el, was = [shown.textContent, rest.textContent];
    rest.textContent = '';   // the typewriter's unseen part would count in the height
    const chunks = sceneFitChunks(msg.text, text => {
      shown.textContent = text;
      return t.offsetHeight <= PLAYER_TEXT_H;
    });
    [shown.textContent, rest.textContent] = was;
    if (chunks.length < 2) { msg.split = true; return false; }
    const last = chunks.length - 1;
    const pieces = chunks.map((text, k) => Object.assign({}, step, {
      msg: Object.assign({}, msg, { text, split: true }),
      choices: k === last ? step.choices : null,
      sounds: k === 0 ? step.sounds : [],
      anim: k === 0 ? step.anim : null,
    }));
    this.steps.splice(this.i, 1, ...pieces);
    return true;
  },

  // A balloon message (popup.js): its font and padding, or none of them.
  stylePopup() {
    const msg = this.el.msg, p = this.popup, s = msg.style;
    msg.classList.toggle('pl-popup', !!p);
    msg.classList.remove('pl-below');
    s.zoom = p || !this.msgScale || this.msgScale === 1 ? '' : this.msgScale;
    s.fontSize = p ? p.font + 'px' : '';
    s.lineHeight = p ? p.line + 'px' : '';
    s.padding = p ? p.padding + 'px' : '';
    s.left = s.top = '';
  },

  // The balloon is as big as its lines (the typewriter keeps the rest's place), so its
  // place is known once they are in.
  placePopup() {
    const msg = this.el.msg, p = this.popup;
    if (!p || msg.hidden) return;
    const name = this.el.namebox;
    const at = popupPlace(p, msg.offsetWidth, msg.offsetHeight, this.W, this.H, name.hidden ? 0 : name.offsetHeight + 6);
    msg.style.left = at.left + 'px';
    msg.style.top = at.top + 'px';
    msg.classList.toggle('pl-below', at.below);
  },

  // type: the message types itself out (moving forward).
  renderMessage(msg, choices, type) {
    const el = this.el;
    // A message with no text, face or name (a bare wait for a click) draws no window, as in the game.
    const blank = msg && !choices && !String(msg.text).trim() && !msg.face && !msg.name;
    el.msg.hidden = (!msg && !choices) || !!blank;
    if (el.msg.hidden) return;
    el.msg.className = msg
      ? `pl-pos-${msg.position} pl-bg-${msg.background}${msg.scroll ? ' pl-scroll' : ''}`
      : 'pl-pos-2 pl-bg-2 pl-only-choices';
    // The face narrows the text, so its class is on before the text is measured (fitText).
    el.msg.classList.toggle('pl-has-face', !!(msg && msg.face));
    const popup = msg && !msg.scroll && msg.popup || null;
    el.msg.style.height = msg && !msg.scroll && !popup ? PLAYER_MSG_H + 'px' : '';
    this.popup = popup;
    this.stylePopup();
    el.shown.textContent = msg ? msg.text : '';
    el.rest.textContent = '';
    this.fitArgs = [!!(msg && !msg.scroll && !popup), !!(msg && msg.flow)];
    this.fitText(...this.fitArgs);
    el.namebox.hidden = !(msg && msg.name);
    el.namebox.textContent = (msg && msg.name) || '';
    // The typed text is for the eyes (aria-hidden): a screen reader gets the whole message at once.
    el.sr.textContent = msg ? (msg.name ? msg.name + ': ' : '') + msg.text : '';

    const face = msg && msg.face;
    el.face.hidden = !face;
    if (face) {
      const idx = msg.faceIndex || 0;
      el.face.style.backgroundPosition = `${-(idx % 4) * PLAYER_FACE}px ${-Math.floor(idx / 4) * PLAYER_FACE}px`;
      // RPG Maker 2000/2003 FaceSet: 4×4 faces of 48 px, drawn at the same 144 px.
      el.face.style.backgroundSize = Media.rm2k ? `${4 * PLAYER_FACE}px ${4 * PLAYER_FACE}px` : '';
      el.face.style.backgroundImage = '';
      el.face.dataset.name = face;
      Media.image('img/faces', face).then(u => {
        if (el.face.dataset.name !== face) return;
        if (u) el.face.style.backgroundImage = `url("${u}")`;
        else this.miss('img/faces/' + face);
      });
    }

    el.choices.hidden = true;
    el.choices.innerHTML = '';
    if (choices) {
      choices.items.forEach((t, k) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pl-choice' + (k === choices.chosen ? ' chosen' : '');
        b.textContent = t || `Choice ${k + 1}`;
        const h = choices.hints && choices.hints[k];
        if (h && h.length) {
          const small = document.createElement('small');
          small.className = 'pl-choice-hint';
          small.textContent = h.join('; ');
          b.appendChild(small);
        }
        b.title = k < 9 ? `Key ${k + 1}` : '';
        b.addEventListener('click', e => { e.stopPropagation(); this.choose(k); });
        el.choices.appendChild(b);
      });
    }
    if (type && msg && !msg.scroll && msg.text.trim()) this.startTyping(msg.text, !!choices);
    else el.choices.hidden = !choices;
    this.placePopup();
  },

  /* ── Typewriter: the message appears at reading speed (PLAYER_WPM) ── */
  startTyping(text, choices) {
    const chars = Array.from(text);
    this.typing = { chars, n: 0, start: performance.now(), per: playerReadMs(text) / chars.length, raf: 0, choices };
    this.el.shown.textContent = '';
    this.el.rest.textContent = text;
    this.typeFrame();
  },

  typeFrame() {
    const t = this.typing;
    if (!t) return;
    const n = Math.min(t.chars.length, Math.floor((performance.now() - t.start) / t.per) + 1);
    if (n !== t.n) {
      t.n = n;
      this.el.shown.textContent = t.chars.slice(0, n).join('');
      this.el.rest.textContent = t.chars.slice(n).join('');
    }
    if (n >= t.chars.length) return this.endTyping();
    t.raf = requestAnimationFrame(() => this.typeFrame());
  },

  // Typed out (or a click): the whole message and its choices, then auto play goes on.
  endTyping() {
    const t = this.typing;
    if (!t) return;
    this.stopTyping();
    this.el.shown.textContent = t.chars.join('');
    this.el.rest.textContent = '';
    this.el.choices.hidden = !t.choices;
    this.schedule();
  },

  stopTyping() {
    if (this.typing) cancelAnimationFrame(this.typing.raf);
    this.typing = null;
  },

  savePrefs() {
    try { localStorage.setItem(PLAYER_PREF_KEY, JSON.stringify({ vol: this.vol, muted: this.muted })); } catch {}
  },

  miss(path) {
    if (this.missing.has(path)) return;
    this.missing.add(path);
    this.note();
  },

  /* ── Sound ── */
  level(a) { return this.muted ? 0 : Math.max(0, Math.min(1, this.vol * (a.volume / 100))); },

  setLoop(kind, a) {
    const cur = this.loops[kind];
    if (cur && a && cur.name === a.name) { cur.spec = a; if (cur.audio) cur.audio.volume = this.level(a); return; }
    if (cur) { if (cur.audio) { cur.audio.pause(); cur.audio.removeAttribute('src'); cur.audio.load(); } this.loops[kind] = null; }
    if (!a) return;
    const slot = { name: a.name, spec: a, audio: null };
    this.loops[kind] = slot;
    const folder = 'audio/' + kind.replace(/\d$/, '');
    Media.audio(folder, a.name).then(u => {
      if (this.loops[kind] !== slot) return;
      if (!u) return this.miss(`${folder}/${a.name}`);
      slot.audio = this.makeAudio(u, slot.spec);
      slot.audio.loop = true;
      if (!(kind === 'bgm' && this.me)) slot.audio.play().catch(() => {});
    });
  },

  // SE overlap like the game; a new ME replaces the one playing and holds the BGM
  // until it ends (AudioManager.playMe). Stop SE (251) arrives as { stop: true }.
  playOnce(s) {
    if (s.stop) return this.stopOneShots('se');
    if (s.kind === 'voice') this.stopOneShots('voice');
    const gen = this.soundGen, folder = 'audio/' + (s.dir || s.kind);
    Media.audio(folder, s.name).then(u => {
      if (this.el.root.hidden || gen !== this.soundGen) return;
      if (!u) return this.miss(`${folder}/${s.name}`);
      const a = this.makeAudio(u, s);
      a.dataset.kind = s.kind;
      if (s.kind === 'me') {
        this.stopOneShots('me');
        this.me = a;
        const bgm = this.loops.bgm;
        if (bgm && bgm.audio) bgm.audio.pause();
      }
      this.oneShots.add(a);
      const done = () => {
        if (!this.oneShots.delete(a)) return;
        if (this.me === a) { this.me = null; this.resumeBgm(); }
      };
      a.addEventListener('ended', done);
      a.addEventListener('error', done);
      a.play().catch(done);
    });
  },

  // Stop the SE / ME playing (kind: only that kind), and the loads still on the way.
  stopOneShots(kind) {
    if (!kind) this.soundGen++;
    for (const a of [...this.oneShots]) {
      if (kind && a.dataset.kind !== kind) continue;
      a.pause();
      a.removeAttribute('src');
      a.load();
      this.oneShots.delete(a);
      if (this.me === a) this.me = null;
    }
    if (!this.me) this.resumeBgm();
  },

  resumeBgm() {
    const bgm = this.loops.bgm;
    if (bgm && bgm.audio && bgm.audio.paused && !this.el.root.hidden) bgm.audio.play().catch(() => {});
  },

  makeAudio(url, spec) {
    const a = new Audio(url);
    a.volume = this.level(spec);
    a.preservesPitch = false;
    a.playbackRate = Math.max(0.5, Math.min(2, (spec.pitch || 100) / 100));
    a.dataset.volume = spec.volume;
    return a;
  },

  setMuted(m) {
    this.muted = m;
    this.applyVolume();
  },

  applyVolume() {
    for (const slot of Object.values(this.loops)) if (slot && slot.audio) slot.audio.volume = this.level(slot.spec);
    for (const a of this.oneShots) a.volume = this.level({ volume: +a.dataset.volume });
    const off = this.muted || this.vol === 0;
    this.el.mute.setAttribute('aria-pressed', off ? 'true' : 'false');
    this.el.mute.querySelector('use').setAttribute('href', off ? '#i-mute' : '#i-volume');
    this.el.volume.value = this.muted ? 0 : Math.round(this.vol * 100);
    this.savePrefs();
  },

  /* ── Auto play: each line stays long enough to read at PLAYER_WPM ── */
  setAuto(on) {
    this.auto = on;
    clearTimeout(this.timer);
    this.timer = 0;
    if (!this.el) return;
    this.el.auto.setAttribute('aria-pressed', on ? 'true' : 'false');
    this.el.auto.querySelector('use').setAttribute('href', on ? '#i-pause' : '#i-play');
    this.el.auto.title = on ? 'Pause (k)' : 'Play (k)';
    this.el.auto.setAttribute('aria-label', on ? 'Pause' : 'Play');
    if (on) this.schedule();
  },

  schedule() {
    clearTimeout(this.timer);
    if (!this.auto || this.anim || this.typing) return;   // endAnim() / endTyping() schedule again
    if (this.i >= this.steps.length - 1 && !this.sceneAt(1)) { this.setAuto(false); return; }
    const msg = this.steps[this.i] && this.steps[this.i].msg;
    const typed = msg && !msg.scroll;   // read while it typed
    const read = msg && !typed ? playerReadMs(msg.text) : 0;
    this.timer = setTimeout(() => this.next(), PLAYER_HOLD + Math.min(15000, read));
  },

  // Keys of a video player (YouTube): k / Space play-pause, → ← (l j) one line, Shift+N /
  // Shift+P a scene, f full screen, m mute, ↑ ↓ volume, c the dialogue (captions).
  // H, the player's first key for the dialogue, still works.
  onKey(e) {
    if (!this.el || this.el.root.hidden) return;
    if (e.target === this.el.volume || e.target === this.el.seek) { if (e.key !== 'Escape') return; }
    const k = e.key, low = k.length === 1 ? k.toLowerCase() : k;
    const onButton = e.target.closest && e.target.closest('button');
    let used = true;
    this.wake();
    if (e.ctrlKey || e.metaKey || e.altKey) used = false;
    else if (k === 'Escape') { if (this.pseudoFull) this.exitFull(); else this.close(); }
    else if (e.shiftKey && (k === 'ArrowRight' || low === 'n')) this.toScene(1);
    else if (e.shiftKey && (k === 'ArrowLeft' || low === 'p')) this.toScene(-1);
    else if (k === ' ' || low === 'k') {
      if (k === ' ' && onButton) return;   // the button's own action
      this.setAuto(!this.auto);
    }
    else if (k === 'ArrowRight' || low === 'l' || k === 'PageDown') this.next();
    else if (k === 'ArrowLeft' || low === 'j' || k === 'PageUp') this.back();
    else if (k === 'ArrowUp' || k === 'ArrowDown') this.nudgeVolume(k === 'ArrowUp' ? 0.05 : -0.05);
    else if (k === 'Home') this.go(0);
    else if (k === 'End') this.go(this.steps.length - 1);
    else if (low === 'f') this.toggleFull();
    else if (low === 'm') this.setMuted(!this.muted);
    else if (low === 'c' || low === 'h') this.setHideMsg(!this.hideMsg);
    else if (/^[1-9]$/.test(k) && this.steps[this.i] && this.steps[this.i].choices) this.choose(+k - 1);
    else if (k === 'Tab' || k === 'Enter') used = false;   // Enter presses the focused button (a choice)
    if (used) { e.preventDefault(); e.stopPropagation(); }
  },

  nudgeVolume(d) {
    this.vol = Math.max(0, Math.min(1, Math.round((this.vol + d) * 100) / 100));
    this.muted = this.vol === 0;
    this.applyVolume();
  },
};

function playerCommon(id) {
  const cev = S.commonEvents.find(e => e.id === id);
  return cev ? cev.list : null;
}

// Opens a scene from the sidebar, the event picker, the toolbar or the player itself
// (opts: see Player.open).
function openScene(entry, opts) {
  trackUse('scene_play');
  Player.open(entry, opts);
}
