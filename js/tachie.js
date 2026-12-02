/* ── Conversation portraits of a Saba_Tachie game ──
   Such a game may keep one "chat face" actor for every speaker (no DOM, tested in
   node): a script picks the speaker's folder (img/chatface/<name>/) and plugin
   commands set the layers and show or hide it. Only the conversation set is drawn:
   body, expression, cheeks, sweat, hair, hat, glasses and, for a folder with
   separate clothes, its default dressed layers. Other actors' stand pictures, which
   game code composes, are not drawn. */
const TACHIE_CHAT_ACTOR = 2;
const TACHIE_BASE_ID = 22000;
// getPosX() of the plugin; showMain stands on the right.
const TACHIE_X = { left: 0, leftChat: -80, right: 260, main: 260, center: 200 };

function tachieState() {
  return { shown: {}, chat: false, pose: null, ext: '', body: 0, face: 1, hoppe: 0, sweat: 0, hat: 0, glasses: 0 };
}

function tachieClone(t) {
  const shown = {};
  for (const k of Object.keys(t.shown)) shown[k] = Object.assign({}, t.shown[k]);
  return Object.assign({}, t, { shown });
}

// One plugin command ({ sub, rest } of tachieCommand). False: it shows a stand
// picture that is not drawn.
function tachieApply(t, cmd) {
  const sub = cmd.sub, args = cmd.rest.split(/\s+/);
  let m;
  if ((m = /^show(left|right|center|main)$/i.exec(sub))) {
    const slot = m[1].toLowerCase();
    if (+args[0] !== TACHIE_CHAT_ACTOR) { delete t.shown[slot]; return false; }
    t.shown[slot] = { x: +args[1] || 0, y: +args[2] || 0 };
  } else if ((m = /^hide(left|right|center)$/i.exec(sub))) delete t.shown[m[1].toLowerCase()];
  else if (sub === 'hide' || sub === 'clear') t.shown = {};
  else if (/^(body|face|hoppe|sweat|hat|glasses)$/.test(sub) && +args[0] === TACHIE_CHAT_ACTOR) t[sub] = +args[1] || 0;
  return true;
}

// One script statement that sets up the chat face or the window mode. True when it
// was one of those.
function tachieScript(t, s) {
  let m;
  if ((m = /^\$gameScreen\.setRemLowerBorders(\w*)\(/.exec(s))) { t.chat = m[1] === 'Chat'; return true; }
  m = /^\$gameActors\.actor\(\s*(?:ACTOR_CHAT_FACE_ID|2)\s*\)\.(\w+)\(\s*([^)]*?)\s*\)$/.exec(s);
  if (!m) return false;
  const arg = m[2].replace(/^['"]|['"]$/g, '');
  if (m[1] === 'setPose') {
    const folder = /^CHAT_FOLDER_(\w+)$/.exec(m[2]);
    t.pose = folder ? folder[1].toLowerCase() : /^[a-z0-9]+$/i.test(arg) ? arg : null;
  } else if (m[1] === 'setTachieBodyExtension') t.ext = /^\w*$/.test(arg) ? arg : '';
  else if (m[1] === 'resetTachieBodyExtension') t.ext = '';
  else if (m[1] === 'resetTachieGlasses') t.glasses = 0;
  else return false;
  return true;
}

// The file names of the chat face, bottom layer first.
function tachieLayers(t) {
  if (!t.pose || !t.body) return [];
  const out = [], add = (kind, id) => { if (id) out.push(kind + '_' + id); };
  const body = () => add('body', t.ext + t.body);
  if (t.ext) {
    // A speaker with separate clothes (a body extension): always the default, dressed set.
    const warden = t.ext === 'warden_', secretary = t.ext === 'secretary_';
    const held = t.body === 3;                        // the arms are part of the torso
    const arm = (warden || secretary) && !held ? t.ext + t.body : 0;
    const raised = secretary && t.body === 2;         // that arm goes over everything
    if (warden && t.body === 2) add('frontB_rightarm', '2_hair_purple');
    if (!raised) add('rightarm', arm);
    body();
    if (warden) add('hips', 1);
    add('hoppe', t.hoppe); add('sweat', t.sweat); add('face', t.face); add('hair', 'purple_1');
    if (warden && t.body !== 5) add('leftarm', arm);
    if (warden) add('boobs', held ? 'warden_hold_1' : 'warden_reg_1');
    if (warden && t.body === 5) add('leftarm', arm);
    add('glasses', t.glasses);
    add('hat', warden ? 1 : t.ext === 'wedding_' ? 'wedding' : 0);
    if (warden && t.body === 5) add('weapon', 1);
    if (raised) add('rightarm', arm);
  } else {
    body(); add('sweat', t.sweat); add('hoppe', t.hoppe); add('face', t.face); add('hat', t.hat);
  }
  return out;
}

// The portraits on stage as pictures, numbered from TACHIE_BASE_ID.
function tachiePictures(t) {
  const out = {};
  let id = TACHIE_BASE_ID;
  for (const slot of Object.keys(t.shown)) {
    const at = t.shown[slot], x = TACHIE_X[slot === 'left' && t.chat ? 'leftChat' : slot];
    for (const name of tachieLayers(t)) {
      out[id++] = { name: t.pose + '/' + name, dir: 'img/chatface', origin: 0, x: x + at.x, y: at.y,
        sx: 100, sy: 100, opacity: 255, blend: 0, dur: 0 };
    }
  }
  return out;
}
