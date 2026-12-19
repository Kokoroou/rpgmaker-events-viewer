const CMD = {
  SHOW_TEXT_CFG:   101,
  SHOW_TEXT:       401,
  SHOW_CHOICES:    102,
  WHEN_CHOICE:     402,
  CHOICE_END:      404,
  IF_CONDITION:    111,
  ELSE:            411,
  IF_END:          412,
  LABEL:           118,
  JUMP_TO_LABEL:   119,
  COMMON_EVENT:    117,
  EVENT_END:         0,
};

const CONDITION_TYPES = {
  0: 'Switch', 1: 'Variable', 2: 'Self Switch', 3: 'Timer',
  4: 'Actor',  5: 'Enemy',    6: 'Character',   7: 'Gold',
  8: 'Item',   9: 'Weapon',  10: 'Armor',       11: 'Button',
  12: 'Script', 13: 'Vehicle',
  99: 'Other',   // RPG Maker 2000/2003 kinds MV has no match for (lcf.js)
};

const VISIBLE_CODES = new Set([101, 102, 111, 118, 119]);

// Node fills sit on the shared MakerLens slate surfaces (css/tokens.css);
// borders match the --c-* node tokens in css/events-tokens.css.
const NODE_COLORS = {
  dialogue:  { bg: '#1f1a12', border: '#f59e0b', text: '#f8fafc' },
  choice:    { bg: '#0f1d33', border: '#60a5fa', text: '#bfdbfe' },
  condition: { bg: '#1a1533', border: '#a78bfa', text: '#ddd6fe' },
  label:     { bg: '#0b2019', border: '#34d399', text: '#a7f3d0' },
  jump:      { bg: '#24160c', border: '#fb923c', text: '#fed7aa' },
};

const NODE_COLORS_LIGHT = {
  dialogue:  { bg: '#fffbeb', border: '#d97706', text: '#0f172a' },
  choice:    { bg: '#eff6ff', border: '#2563eb', text: '#1e3a5f' },
  condition: { bg: '#f5f3ff', border: '#7c3aed', text: '#3b1d8c' },
  label:     { bg: '#ecfdf5', border: '#059669', text: '#064e3b' },
  jump:      { bg: '#fff7ed', border: '#ea580c', text: '#7c2d12' },
};

// Big event pages (graph.js): from LAYOUT_NOTICE_NODES nodes the layout waits one frame so a
// "Laying out…" notice can paint first (dagre runs synchronously and freezes the page);
// from LAYOUT_FAST_NODES it also uses dagre's cheaper ranking, which is quicker on slow
// machines at the cost of slightly longer edges.
const LAYOUT_NOTICE_NODES = 120;
const LAYOUT_FAST_NODES   = 400;

function layoutPlan(count) {
  return {
    defer:  count >= LAYOUT_NOTICE_NODES,
    ranker: count >= LAYOUT_FAST_NODES ? 'longest-path' : 'network-simplex',
  };
}

// Text of a graph node or edge label (graph.js), wrapped by words into lines of at most `width`
// units (a CJK / full-width character counts 2, so 26 units is about 200px at 13px) and cut to
// `maxLines` lines, the last one ending in "…" when text was left out. The explicit breaks keep
// a long choice or message inside its node instead of running below it; the whole text stays in
// the inspector and Find in this page. Returns the lines.
const LABEL_WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
function labelUnits(str) {
  let u = 0;
  for (const ch of str) u += LABEL_WIDE.test(ch) ? 2 : 1;
  return u;
}
function clampLines(text, width, maxLines) {
  const out = [];
  let cut = false;
  const push = line => { if (out.length < maxLines) out.push(line); else cut = true; };
  for (const para of String(text == null ? '' : text).split('\n')) {
    if (cut) break;
    const tokens = para.trim().match(/[^\s]+/g) || [];
    if (!tokens.length) { if (out.length) push(''); continue; }
    let line = '';
    for (let tok of tokens) {
      // CJK text has no spaces: split it into characters so it can wrap anywhere
      const parts = LABEL_WIDE.test(tok) ? Array.from(tok) : [tok];
      for (let i = 0; i < parts.length; i++) {
        let w = parts[i];
        const glue = line && !(i > 0) ? ' ' : '';
        if (labelUnits(line + glue + w) <= width) { line += glue + w; continue; }
        if (line) { push(line); line = ''; }
        while (labelUnits(w) > width) {        // one word longer than a line: hard break
          let head = '';
          for (const ch of w) { if (labelUnits(head + ch) > width) break; head += ch; }
          push(head); w = w.slice(head.length);
        }
        line = w;
      }
    }
    if (line) push(line);
  }
  while (out.length && out[out.length - 1] === '') { out.pop(); }
  if (cut && out.length) {
    let last = out[out.length - 1];
    while (last && labelUnits(last + ' …') > width) last = Array.from(last).slice(0, -1).join('');
    out[out.length - 1] = last.replace(/[\s.,;:、。，]+$/, '') + '…';
  }
  return out;
}

// Branch length (graph.js): the gap between two ranks is one EDGE_STEP; an edge whose label
// needs more room spans 2 or 3 ranks (dagre's minLen), so only a long branch grows. A label lies
// along its edge: it needs about 7px a clampLines() unit (12px text) plus room at both ends.
// Nothing to set: the whole choice text is in the choice node.
const EDGE_STEP = 65;
function edgeSteps(units) {
  const need = units ? Math.round(units * 7) + 30 : 0;
  return Math.min(3, Math.max(1, Math.ceil(need / EDGE_STEP)));
}

// Zoom of a fitted event page (graph.js fitGraph). Desktop: fit, but never past life size. Phones:
// never under READ_MIN_ZOOM either, so the 13px node text stays at least 12px on screen; a page
// that does not fit then scrolls (pan / pinch) instead of shrinking.
const FIT_MAX_ZOOM = 1.2;
const READ_MIN_ZOOM = 1;
function graphZoom(fit, phone) {
  const z = Math.min(fit, FIT_MAX_ZOOM);
  return phone ? Math.max(z, READ_MIN_ZOOM) : z;
}

// UsableCarriageReturn (S.newlineCode, set at commit from js/plugins.js) lets a text write a
// line break as "\n". "\n[1]" (actor name) and "\n<Name>" (name box) keep their meaning.
function newlineCodes(str) {
  if (typeof S === 'undefined' || !S.newlineCode) return str;
  return str.replace(/(\\\\)|\\n(?!\[|[crl]?<)|\\N(?![A-Za-z\[<])/g, (m, escaped) => escaped || '\n');
}

/* ── Name-input variables ──
   Some games keep a name the player types in (RPG Maker's Name Input) in a variable and
   put that variable in their messages. Without a save or a scene value, \V[n] would
   otherwise show the variable's name, which is only a marker (…名前代入枠, …名前枠,
   …名前入力…, "Name Input"). Such a variable shows the actor's default name when the game
   copies one into it (Control Variables from $game_actors[N].name), else "Player". */
const NAME_INPUT_VARIABLE = /(?:(?:名前|ネーム|なまえ)(?:(?:代入|入力|記入|登録)(?:枠|欄|用)?|枠|欄)|(?:^|[^A-Za-z])name[\s_-]*(?:input|entry)(?:[\s_-]*(?:slot|box))?)\s*$/i;
const NAME_INPUT_PLAYER = 'Player';
function isNameInputVariable(name) { return NAME_INPUT_VARIABLE.test(String(name == null ? '' : name).trim()); }

// The actor whose name a game copies into a name-input variable, from the common events and
// maps loaded so far; 0 when unknown or when two actors disagree.
let nameInputCache = { maps: null, commons: null, size: -1, actors: null };
function nameInputActor(id) {
  const hasS = typeof S !== 'undefined';
  const maps = hasS && S.maps ? S.maps : null;
  const commons = hasS && S.commonEvents ? S.commonEvents : null;
  const size = maps && typeof maps.size === 'number' ? maps.size : 0;
  if (nameInputCache.maps !== maps || nameInputCache.commons !== commons || nameInputCache.size !== size) {
    const actors = {};
    const scan = list => {
      for (const c of list || []) {
        if (!c || c.code !== 122) continue;
        const p = c.parameters || [];
        if (p[3] !== 4) continue;
        const src = String(p[4] == null ? '' : p[4]).trim().replace(/;$/, '').trim();
        const m = /^\$game_actors\[\s*(\d+)\s*\]\.name$/.exec(src) || /^\$gameActors\.actor\(\s*(\d+)\s*\)\.name(?:\(\s*\))?$/.exec(src);
        if (!m) continue;
        const actor = +m[1];
        for (let v = p[0], last = p[1]; v <= last && v - p[0] < 1000; v++) {
          if (!(v in actors)) actors[v] = actor;
          else if (actors[v] !== actor) actors[v] = 0;
        }
      }
    };
    for (const ce of commons || []) scan(ce && ce.list);
    if (maps && typeof maps.values === 'function') {
      for (const m of maps.values()) {
        for (const ev of (m && m.events) || []) for (const pg of (ev && ev.pages) || []) scan(pg && pg.list);
      }
    }
    nameInputCache = { maps, commons, size, actors };
  }
  return (nameInputCache.actors && nameInputCache.actors[id]) || 0;
}

function actorDefaultName(id) {
  if (typeof S === 'undefined' || !id) return '';
  const start = S.actorStart && S.actorStart[id];
  if (start && typeof start === 'object' && start.name) return start.name;
  const db = S.actorDb && S.actorDb[id];
  if (typeof db === 'string' && db) return db;
  const name = S.actors && S.actors[id];
  return typeof name === 'string' ? name : '';
}

// What \V[id] reads as: a value from an open save, the actor's default name (or "Player")
// for a name-input placeholder, else the variable's name ('' when unknown). actorName
// lets the scene player read the actor's name from its own state.
function variableLabel(id, actorName) {
  const name = typeof S !== 'undefined' && S.variables ? S.variables[id] : '';
  if (!name) return '';
  if (!isNameInputVariable(name)) return name;
  const save = typeof S !== 'undefined' && S.save;
  const saved = save && save.variables ? save.variables[id] : undefined;
  if (saved !== undefined && saved !== null && String(saved).trim() !== '') return String(saved);
  const actor = nameInputActor(id);
  let dflt = actor && typeof actorName === 'function' ? actorName(actor) : '';
  if (!dflt && actor) dflt = actorDefaultName(actor);
  return dflt || NAME_INPUT_PLAYER;
}

// A speech bubble plugin's tag ("<qp:event,width,x,y>"): where the window goes, not text.
const SCENE_BUBBLE_TAG = /<qp:[^<>\n]*>/gi;

// Some message plugins read HTML-like tags in the text (<br>, <b>, <i>, <font …>,
// <WordWrap>). <br> becomes a line break, other tags are dropped and the common
// entities decoded. "<3", "a < b" and a "\n<Name>" speaker tag are left alone. A line that opens
// with a popup command (`_pum[0,0,1,1,Normal]` of the popup-message plugins) loses it: the
// command is not text, only what follows is.
function textTags(str) {
  return newlineCodes(String(str || ''))
    .replace(SCENE_BUBBLE_TAG, '')
    .replace(/^_[a-z]+\[[^\]\n]*\][ \t　]*/gim, '')
    .replace(/(?<!\\[A-Za-z]*)<br\s*\/?>/gi, '\n')
    .replace(/(?<!\\[A-Za-z]*)<\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?\/?>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&amp;/gi, '&');
}

// A name for the name box without the brackets a translation wraps it in: "[Uncle strange]"
// is shown as "Uncle strange". Only a pair around the whole name goes; brackets inside the name ("Guard [night]") stay. Control codes are expanded before this.
function sanitizeName(str) {
  let n = String(str == null ? '' : str).trim();
  for (let k = 0; k < 3; k++) {
    const m = n.match(/^[\[{<]\s*([^\[\]{}<>]*?)\s*[\]}>]$/);
    if (!m) break;
    n = m[1];
  }
  return n.replace(/\s{2,}/g, ' ');
}

// Anonymous usage count by fixed name (js/analytics.js; no-op until it has loaded, off the
// public site and with Do Not Track / GPC). Never pass anything built from game data.
const track = name => (name && typeof countEvent === 'function' ? countEvent(name) : Promise.resolve());
// Engine label ('RPG Maker VX Ace', 'RPG Maker 2000/2003'…) → its step code in an open name (OPEN.step,
// js/analytics.js; same function as MakerLens Assets' js/constants.js).
function engineCode(label) {
  const l = label || '';
  const other = /Unite\b/.test(l) ? 'unite' : /\bUnity\b/.test(l) ? 'unity' : /\bWOLF\b/i.test(l) ? 'wolf' : /Ren'?Py/i.test(l) ? 'renpy' : '';
  if (other) return other;
  return /XP\/VX/.test(l) ? 'rgss' : /MV\/MZ/.test(l) ? 'mvmz' : /2000\/2003/.test(l) ? '2k' : /\b2003\b/.test(l) ? '2003' : /\b2000\b/.test(l) ? '2000' : /VX Ace/i.test(l) ? 'vxace' : /\bVX\b/.test(l) ? 'vx'
       : /\bXP\b/.test(l) ? 'xp' : /\bMZ\b/.test(l) ? 'mz' : /\bMV\b/.test(l) ? 'mv' : 'other';
}
// ─── Engines other than RPG Maker (same block in MakerLens Assets and Events: copy it over) ───
// foreignEngine(paths): a game of another engine, told from listed names only (never a file's
// content), for the counter (engineCode) and the messages. Paths of files and folders, '/' or
// '\\', a folder with or without its trailing '/'. '' when nothing tells, or when two of these
// families sit side by side (a folder of games). RPG Maker Unite is a Unity game: its project
// keeps its data in Assets/RPGMaker/, a build names its RPGMaker files inside <Game>_Data/.
const FOREIGN_ENGINES = [
  ['WOLF RPG Editor', /(\.wolf|\.mps|(^|\/)gurugurusmf4\.dll)$|(^|\/)data\/basicdata(\/|$)/],
  ['RPG Maker Unite', /(^|\/)assets\/rpgmaker(\/|$)|(^|\/)[^/]+_data\/(.+\/)?[^/]*rpgmaker[^/]*\/?$/],
  ['Unity', /(^|\/)(unityplayer\.(dll|so)|gameassembly\.(dll|so)|unitycrashhandler(32|64)\.exe)$|(^|\/)[^/]+_data\/(globalgamemanagers|data\.unity3d|resources\.assets|level\d+|sharedassets\d+\.assets|managed|il2cpp_data|streamingassets)(\/|$)/],
  ["Ren'Py", /(\.rpa|\.rpyc?|\.rpymc)$|(^|\/)renpy(\/|$)/]
];
function foreignEngine(paths) {
  const found = new Set();
  for (const raw of paths || []) {
    const p = String(raw).replace(/\\/g, '/').toLowerCase();
    for (const [label, re] of FOREIGN_ENGINES) if (re.test(p)) { found.add(label); break; }
  }
  if (found.has('RPG Maker Unite')) found.delete('Unity');   // Unite is built on Unity
  return found.size === 1 ? [...found][0] : '';
}
// ─── end of the block ───

// sessionStorage flag: this tab arrives through the Assets | Events switch with a game link.
const SWITCH_FLAG = 'ml-switch';
// Counted names are built from the code table of js/analytics.js (eventName()), never by hand.
// gameEngine: the label of the game on screen (set when an open ends with ok), for trackUse().
let gameEngine = '';
// The one name an open sends at its end: the way, the engine known so far (none yet: 'open'; an
// open that worked with no label: 'other'), the status, the error kind.
function trackOpen(way, engine, status, error) {
  const step = engine ? engineCode(engine) : status === 'ok' ? 'other' : 'open';
  if (status === 'ok') gameEngine = engine || 'other';
  return typeof eventName === 'function' ? track(eventName(way, step, status, error)) : Promise.resolve();
}
// A feature used, a feedback card event or a page error. A feature and a page error carry the
// engine of the game on screen ('open' = no game yet); the feedback card has no engine. Each time
// it happens.
function trackUse(use, status, error) {
  const step = typeof USES !== 'undefined' && USES[use] && USES[use].step ? (gameEngine ? engineCode(gameEngine) : 'open') : '';
  return typeof eventName === 'function' ? track(eventName(use, step, status, error)) : Promise.resolve();
}
