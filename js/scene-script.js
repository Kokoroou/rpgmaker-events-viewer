/* ── Scene script: runs a command list the way the game does, for the player ──
   No DOM here (tests run it in node). sceneRun() walks the commands like RPG Maker's
   Game_Interpreter and stops at every message: each stop is a STEP holding what the
   screen shows at that moment (pictures, message, choices, music) plus the
   interpreter state, so a different choice can resume from there (sceneChoose()).
   Rules the viewer asked for:
   - choices (102) are offered to the viewer; the timeline follows the chosen one.
     Until the viewer picks, the branch with the most to show is preselected (each
     option is tried ahead, SCENE_LOOKAHEAD steps at most), so "Skip this scene?"
     does not skip it; on a tie, the game's own default;
   - conditions (111) take their "true" branch, never the else (411), except on a
     switch or variable the scene has not set: its first check tries both answers
     ahead and keeps the one that shows more (on a tie, true), then REMEMBERS it, so
     later checks of the same one agree (a "day == 24 … day == 25 …" chain plays one
     day, not all of them; a bed that sleeps by day and plays a scene by night plays
     the scene). A switch behind which an event-end routine only puts the game's own
     screen back is OFF (sceneScreenRestore()). Control Switches / Variables inside the
     scene are followed too (a random number takes its minimum);
   - checks on an actor (equipment, name, class, party, state) use the game's STARTING
     state (Actors.json, System.json), changed by the scene's own Change Equipment /
     Name / Party / State commands: the default outfit, not every outfit at once.
     A wardrobe kept in the party (3+ "actor in party" branches in a row, all drawing
     on one picture number, none of those actors in) wears the first (sceneWardrobe).
     Unknown skills are tried both ways like unknown switches;
   - simple scripts are followed: script conditions on variables, switches and shown
     pictures, $gameVariables / $gameSwitches assignments, $gameScreen.showPicture /
     erasePicture (also in a for loop) / clearPictures, the child pictures and fades of
     the "advanced_pictures" MZ plugin (sceneAdvancedPictures), and the picture commands of Triacontane's
     PictureVariableSetting (P_VARIABLE_VALID, P_TARGET_*, P_D_FILENAME); sound plugins
     that name files by an id are followed too (list-audio.js). A script we
     cannot read leaves the values it assigns unknown;
   - loops (112/413) run once, backward label jumps (119) once, calls (117) inline.
   Picture changes split by waits (230, or a Move Picture that waits) are kept as the
   step's ANIMATION frames ({ pics, wait } in 1/60 s), played before its message; each
   sound remembers the frame it starts on (at). */
const SCENE_MAX_STEPS = 5000;
const SCENE_MAX_COMMANDS = 300000;
const SCENE_MAX_DEPTH = 20;
const SCENE_LOOKAHEAD = 400;            // steps tried ahead per option
const SCENE_LOOKAHEAD_COMMANDS = 20000;
const SCENE_LOOKAHEAD_BUDGET = 400000;  // commands tried ahead per timeline: then unknown checks take "true"
const SCENE_POPUP_X = 800;             // a picture shown at or beyond this x and moved in is a one-message popup
const SCENE_POPUP_SLIDE = 100;         // … and moved in by at least this much (a panel that only settles in place stays)
const SCENE_MAX_FRAMES = 240;           // animation frames kept per step
const SCENE_LABEL_HABIT = 20;           // messages opening with "Name:" that make it the game's way to name speakers

// ctx: { mapId, evId } of a map event page (its self switches), or nothing.
function sceneState(list, ctx) {
  const st = {
    frames: [sceneFrame(list)], pics: {}, bgm: null, bgs: null, lines: null, savedBgm: null, fade: false, ran: 0, sw: {}, vars: {}, ne: {}, guess: {},
    look: { left: SCENE_LOOKAHEAD_BUDGET },   // shared by the copies
    actors: {}, party: null,                  // changes to the starting actors / party
    picVar: false, target: null, dname: null, // PictureVariableSetting
    skit: skitConfigOf() ? skitState() : null,  // stand-up portraits (skit.js)
    ll: llConfigOf() ? llState() : null,        // LL_StandingPictureMV pictures (skit.js)
    popup: typeof popupConfigOf === 'function' && popupConfigOf() ? popupSeed(popupState(popupConfigOf()), list) : null,   // balloon messages (popup.js)
    tachieName: null, standee: false,           // Saba_Tachie: the speaker's name; it showed a stand picture not drawn
    tachie: typeof S !== 'undefined' && S.tachie && typeof tachieState === 'function' ? tachieState() : null,   // chat face portraits (tachie.js)
    rows: 0, mwl: 0,                            // message window lines set by a command (sceneRows)
    pages: null,                                // pages of a long message still to show (scenePages)
    base: null,                                 // the base layer's list (sceneBaseLayer)
    dispatched: false,                          // a dispatcher chose this scene (sceneFromCallers)
  };
  sceneFromSave(st, ctx);
  if (!(typeof S !== 'undefined' && S.save)) {
    sceneFromStart(st, list);
    sceneFromSetup(st, list, ctx);
    sceneFromCallers(st, list);
    sceneBaseLayer(st, list);
  }
  return st;
}

/* ── The game's own starting values (no save open) ──
   The start map's autorun / parallel pages set the starting switches and variables
   (the outfit worn, the difficulty …) with constants; the first value set wins. */
function sceneStartValues() {
  const out = { sw: {}, vars: {} };
  const map = typeof S !== 'undefined' && S.maps && S.startMapId && S.maps.get(S.startMapId);
  if (!map) return out;
  for (const ev of map.events) for (const pg of ev.pages) {
    if (pg.trigger !== 3 && pg.trigger !== 4) continue;
    for (const c of pg.list) {
      const p = c.parameters || [];
      if (c.code === 121) for (let id = p[0]; id <= p[1]; id++) { if (!(id in out.sw)) out.sw[id] = p[2] === 0; }
      else if (c.code === 122 && p[2] === 0 && p[3] === 0) for (let id = p[0]; id <= p[1]; id++) { if (!(id in out.vars)) out.vars[id] = +p[4]; }
    }
  }
  return out;
}

function sceneFromStart(st, list) {
  const v = sceneStartValues();
  Object.assign(st.vars, v.vars);
  for (const id of sceneRestingOff(list)) st.sw[id] = false;
}

/* ── Switches that rest OFF between uses ──
   Two kinds of switch are not part of the story, and trying both answers (which takes
   the one drawing more) stacks pictures the game never shows together.
   - An argument of the common events that read it: set just before a call ("draw this
     one on the right") and turned OFF again, outside any branch, by the event that
     checked it (SCENE_ARGUMENT_USES such events or more).
   - A battle mode: turned ON, outside any branch, only by the common event the troops'
     battle events call (SCENE_BATTLE_TROOPS troops or more, S.troops), and OFF
     somewhere else. A troop's own battle event setting it ON is still inside battle,
     not "elsewhere". Not for a scene that is itself played in battle (a troop calls it,
     directly or through other common events).
   Both start OFF; what the scene, its callers or a save sets still holds. */
const SCENE_ARGUMENT_USES = 5;
const SCENE_BATTLE_TROOPS = 5;
let sceneResting = { cevs: null, troops: null, maps: null, size: -1 };
function sceneRestingOff(list) {
  if (typeof S === 'undefined' || !S.commonEvents) return [];
  const size = S.maps ? S.maps.size : 0, r = sceneResting;
  if (r.cevs !== S.commonEvents || r.troops !== S.troops || r.maps !== S.maps || r.size !== size) {
    sceneResting = { cevs: S.commonEvents, troops: S.troops, maps: S.maps, size,
      args: sceneArgumentSwitches(), ...sceneBattleModes() };
  }
  const own = S.commonEvents.find(e => e && e.list === list);
  return own && sceneResting.battle.has(own.id) ? sceneResting.args : sceneResting.args.concat(sceneResting.modes);
}

function sceneArgumentSwitches() {
  const uses = {};
  for (const e of S.commonEvents) {
    if (!e) continue;
    const checked = new Set(), reset = new Set();
    for (const c of e.list) {
      const p = c.parameters || [];
      if (c.code === 111 && p[0] === 0) checked.add(p[1]);
      else if (c.code === 121 && !c.indent && p[2] === 1 && p[0] === p[1] && checked.has(p[0])) reset.add(p[0]);
    }
    for (const id of reset) uses[id] = (uses[id] || 0) + 1;
  }
  return Object.keys(uses).filter(id => uses[id] >= SCENE_ARGUMENT_USES).map(Number);
}

// { modes: the battle mode switches, battle: ids of the common events played in battle }
function sceneBattleModes() {
  const modes = [], battle = new Set();
  if (!S.troops) return { modes, battle };
  const commons = new Map(S.commonEvents.filter(Boolean).map(e => [e.id, e.list]));
  const callers = {};   // common event → how many troops call it
  for (const lists of S.troops) {
    const called = new Set();
    for (const list of lists) for (const c of list) if (c.code === 117) called.add(c.parameters[0]);
    for (const id of called) callers[id] = (callers[id] || 0) + 1;
  }
  const todo = Object.keys(callers).map(Number);
  while (todo.length) {
    const id = todo.pop();
    if (battle.has(id)) continue;
    battle.add(id);
    for (const c of commons.get(id) || []) if (c.code === 117) todo.push(c.parameters[0]);
  }
  const starts = new Set(Object.keys(callers).map(Number).filter(id => callers[id] >= SCENE_BATTLE_TROOPS));
  if (!starts.size) return { modes, battle };
  const on = new Set(), off = new Set(), elsewhere = new Set();
  const scan = (list, start, battleOnly) => {
    for (const c of list || []) {
      if (c.code !== 121) continue;
      const [from, to, value] = c.parameters;
      for (let id = from; id <= to; id++) {
        if (value !== 0) off.add(id);
        else if (start && !c.indent) on.add(id);
        else if (!battleOnly) elsewhere.add(id);   // a troop battle event runs in battle only
      }
    }
  };
  for (const [id, list] of commons) scan(list, starts.has(id));
  for (const lists of S.troops) for (const list of lists) scan(list, false, true);
  for (const m of (S.maps ? S.maps.values() : [])) for (const ev of m.events) for (const pg of ev.pages) scan(pg.list);
  for (const id of on) if (off.has(id) && !elsewhere.has(id)) modes.push(id);
  return { modes, battle };
}

/* ── What the callers of a common event have checked ──
   A scene split off into its own common event is often reached through one chain of calls
   (a dispatcher on WHO it is about, then the part to play), and does not check those
   switches again. While exactly one Call Common Event of another common event leads to
   it, the switches and "variable = constant" checks around that call hold when it is
   played on its own. Switches checked by branches in a row next to such a check, each
   only calling an event, are the other choices of the dispatcher: OFF. Behind such a
   dispatcher, a compound script condition reads a switch nothing set as OFF (it is not
   "true" just because unreadable: that would draw another choice's pictures). */
function sceneFromCallers(st, list) {
  if (typeof S === 'undefined' || !S.commonEvents) return;
  let target = S.commonEvents.find(e => e && e.list === list);
  const found = { sw: {}, vars: {} };
  const seen = new Set();
  while (target && !seen.has(target.id)) {
    seen.add(target.id);
    const sites = [];
    for (const e of S.commonEvents) {
      if (!e || e === target) continue;
      e.list.forEach((c, i) => { if (c.code === 117 && c.parameters[0] === target.id) sites.push({ e, i }); });
    }
    if (sites.length !== 1) break;
    sceneFromSite(st, found, sites[0].e.list, sites[0].i);
    target = sites[0].e;
  }
  Object.assign(st.sw, found.sw);       // stronger than the starting values
  Object.assign(st.vars, found.vars);
}

// The checks around list[at], added to found (the nearest call wins: a value there stays).
function sceneFromSite(st, found, list, at) {
  let indent = list[at].indent || 0, inElse = false;
  for (let i = at - 1; i >= 0 && indent > 0; i--) {
    const c = list[i];
    if ((c.indent || 0) !== indent - 1) continue;
    if (c.code === 411) { inElse = true; continue; }
    indent--;
    if (c.code === 111) {
      const p = c.parameters;
      if (p[0] === 0) {
        if (!(p[1] in found.sw)) found.sw[p[1]] = (p[2] === 0) !== inElse;
        if (!inElse && p[2] === 0) sceneOtherChoices(st, found, list, i, indent);
      } else if (p[0] === 1 && !inElse && p[2] === 0 && p[4] === 0) {
        if (!(p[1] in found.vars)) found.vars[p[1]] = p[3];
      }
    }
    inElse = false;
  }
}

function sceneOtherChoices(st, found, list, at, indent) {
  const callsOnly = i => {
    let calls = 0;
    for (let j = i + 1; j < list.length && (list[j].indent || 0) > indent; j++) {
      if (list[j].code === 117) calls++;
      else if (list[j].code !== 0) return false;
    }
    return calls > 0;
  };
  if (!callsOnly(at)) return;
  for (const i of sceneSiblings(list, at, indent)) {
    const p = list[i].parameters;
    if (i === at || p[0] !== 0 || p[2] !== 0 || !callsOnly(i)) continue;
    if (!(p[1] in found.sw)) found.sw[p[1]] = false;
    st.dispatched = true;
  }
}

/* ── What the event before a map scene set up ──
   An autorun / parallel page behind a switch is often started by one other event of the
   same map, which chose WHO the scene is about and turned that switch on. While exactly
   one command on the map (outside this event) turns the page's switch on, the switches
   and constant variables its page sets outside any branch hold at the start. A switch
   turned on there that the game also clears as one small range (Control Switches OFF on
   the range, then one of them ON) is one choice of several: the others are OFF. */
const SCENE_CHOICE_RANGE = 10;
function sceneFromSetup(st, list, ctx) {
  const map = ctx && typeof S !== 'undefined' && S.maps && S.maps.get(ctx.mapId);
  const ev = map && map.events.find(e => e && e.id === ctx.evId);
  const page = ev && ev.pages.find(p => p.list === list);
  if (!page || !page.switchId || (page.trigger !== 3 && page.trigger !== 4)) return;
  const id = page.switchId, sites = [];
  for (const e of map.events) {
    if (!e || e === ev) continue;
    for (const p of e.pages) for (const c of p.list) {
      if (c.code === 121 && c.parameters[2] === 0 && c.parameters[0] <= id && id <= c.parameters[1]) sites.push(p.list);
    }
  }
  if (sites.length !== 1) return;
  const sw = {}, vars = {};
  for (const c of sites[0]) {
    const p = c.parameters || [];
    if (c.indent) continue;
    if (c.code === 121) for (let i = p[0]; i <= p[1]; i++) sw[i] = p[2] === 0;
    else if (c.code === 122 && p[2] === 0 && p[3] === 0) for (let i = p[0]; i <= p[1]; i++) vars[i] = +p[4];
  }
  sw[id] = true;
  for (const k of Object.keys(sw)) {
    const range = sw[k] && sceneChoiceRange(+k);
    if (!range) continue;
    for (let i = range[0]; i <= range[1]; i++) if (!(i in sw)) sw[i] = false;
    st.dispatched = true;
  }
  Object.assign(st.sw, sw);
  Object.assign(st.vars, vars);
}

// The small range [first, last] around switch id that a common event clears and then
// turns one switch of on, or null.
function sceneChoiceRange(id) {
  for (const e of S.commonEvents || []) {
    if (!e) continue;
    for (let i = 0; i + 1 < e.list.length; i++) {
      const a = e.list[i], b = e.list[i + 1];
      if (a.code !== 121 || b.code !== 121) continue;
      const [from, to, off] = a.parameters, [one, last, on] = b.parameters;
      if (off === 1 && on === 0 && from < to && to - from < SCENE_CHOICE_RANGE &&
          from <= id && id <= to && one === last && from <= one && one <= to) return [from, to];
    }
  }
  return null;
}

/* ── Stand-up layers a scene leaves to the game ──
   A layered stand-up (body, outfit, face, hat …) is drawn by a common event that the
   map events call before the scene; a scene that only shows the upper layers has no
   body when played on its own. The first common event that shows 3+ different files on
   one picture number below the scene's own pictures (not as the timed frames of an
   animation, sceneIsFlipbook) runs first, with the starting values above (the outfit the
   game starts with). It only draws: its frames are QUIET, and so are
   those of the events it calls (no messages or choices). The events that draw a menu screen
   are never one (sceneScreenCommons). */
const SCENE_BASE_GAP = 10;   // picture numbers below the scene's own that a base layer may use
const SCENE_BASE_FRAMES = 3;  // timed picture changes on one number that make it an animation

// Does the list play picture num as frames: another file, a Wait, another file …? That is
// an animation of its own, not the layers of a stand-up (those are drawn at once).
function sceneIsFlipbook(list, num) {
  let last = null, waited = false, frames = 0;
  for (const c of list) {
    if (c.code === 230) waited = true;
    if (c.code !== 231 || !c.parameters || +c.parameters[0] !== num) continue;
    if (waited && last !== null && c.parameters[1] !== last) frames++;
    last = c.parameters[1];
    waited = false;
  }
  return frames >= SCENE_BASE_FRAMES;
}
function sceneBaseLayer(st, list) {
  if (typeof S === 'undefined' || !S.commonEvents) return;
  const own = list.filter(c => c.code === 231 && c.parameters).map(c => +c.parameters[0]);
  if (!own.length) return;
  const low = Math.min(...own);
  const screens = sceneScreenCommons();
  const found = S.commonEvents.find(e => {
    if (screens.has(e.id)) return false;
    // A dress event mostly draws: one with choices or a run of messages is a scene itself
    // (a CG sequence also shows many files on one picture), and what it calls would drag
    // the game's own screen (a mini map, the top bar) into the player.
    if (e.list.some(c => c.code === 102) || e.list.filter(c => c.code === 101 || c.code === 105).length > 2) return false;
    // The body sits just under the layers the scene shows: a far lower number is something else.
    const names = {};
    for (const c of e.list) if (c.code === 231 && c.parameters && c.parameters[1] && +c.parameters[0] < low && +c.parameters[0] >= low - SCENE_BASE_GAP) (names[c.parameters[0]] = names[c.parameters[0]] || new Set()).add(c.parameters[1]);
    return Object.keys(names).some(k => names[k].size >= 3 && !sceneIsFlipbook(e.list, +k));
  });
  if (!found) return;
  st.base = found.list;
  const common = id => (S.commonEvents.find(e => e && e.id === id) || {}).list;
  const picks = list.some((c, i) => c.code === 111 && sceneAlternatives(found.list, list, i, c.indent || 0, common));
  // Behind a dispatcher the base layer draws only what is known (an unset switch is OFF:
  // else its screen buttons appear), and what it assumed must not steer the scene.
  if (st.dispatched) st.offSw = true;
  st.frames.push(Object.assign(sceneFrame(found.list, true), { picks: picks || st.dispatched, off: st.dispatched }));
}

// The common events that draw a menu screen: those a menu plugin runs there (S.menuCommons,
// menuCommonIds in scenes.js) and those only they call (no other common event and no map
// event read so far). Cached until the plugin list or the number of maps read changes.
let sceneScreens = { menus: null, maps: null, size: -1, ids: null };
function sceneScreenCommons() {
  const menus = typeof S !== 'undefined' && S.menuCommons;
  if (!menus || !menus.length) return new Set();
  const size = S.maps ? S.maps.size : 0;
  if (sceneScreens.menus === menus && sceneScreens.maps === S.maps && sceneScreens.size === size) return sceneScreens.ids;
  const out = new Set(menus);
  sceneScreens = { menus, maps: S.maps, size, ids: out };
  const callers = new Map(), onMap = new Set();
  const calls = (list, fn) => { for (const c of list || []) if (c.code === 117) fn(c.parameters[0]); };
  for (const e of S.commonEvents) if (e) calls(e.list, id => (callers.get(id) || callers.set(id, []).get(id)).push(e.id));
  for (const m of (S.maps ? S.maps.values() : [])) for (const ev of m.events) for (const pg of ev.pages) calls(pg.list, id => onMap.add(id));
  for (let grew = true; grew;) {
    grew = false;
    for (const [id, by] of callers) {
      if (out.has(id) || onMap.has(id) || !by.every(x => out.has(x))) continue;
      out.add(id);
      grew = true;
    }
  }
  return out;
}

// Drops the values only assumed (sceneAssume), not set by a command.
function sceneForgetGuesses(st) {
  for (const k in st.guess) {
    if (k[0] === 'v') delete st.vars[k.slice(1)];
    else delete st.sw[k.startsWith('self:') ? k : k.slice(1)];
  }
  st.guess = {};
  st.ne = {};
}

/* ── The base layer of one alternative ──
   Branches in a row on different switches may pick WHO a scene is about (one per
   opponent, each putting its picture on the same number), and the base layer checks the
   same switches to draw that opponent's body under it. What the base layer guessed in its
   first run is then forgotten, so it picks no opponent. Entering such a branch, what the
   earlier ones did to switches and variables is undone (in the game only one of them
   runs), the base layer runs again as in a new game with that switch ON (every switch
   nothing set is OFF), and its pictures replace the ones it drew before (the scene's own
   pictures stay). */

// The Conditional Branches directly one after the other that list[at] is one of.
function sceneSiblings(list, at, indent) {
  const is = (i, code) => i >= 0 && i < list.length && list[i].code === code && (list[i].indent || 0) === indent;
  let first = at;
  while (is(first - 1, 412)) {
    let i = first - 2;
    while (i >= 0 && !is(i, 111)) i--;
    if (i < 0) break;
    first = i;
  }
  const out = [];
  for (let i = first; is(i, 111);) {
    out.push(i);
    let j = i + 1;
    while (j < list.length && !is(j, 412)) j++;
    i = j + 1;
  }
  return out;
}

// A switch a script condition reads, with its number.
const SCENE_SWITCH_READ = /\$gameSwitches\s*(?:\.value\(|\._data\[)\s*(\d+)\s*[)\]]/g;

// Does the list, or a common event it calls, check switch id?
function sceneChecksSwitch(list, id, getCommon, seen = new Set()) {
  return list.some(c => {
    const p = c.parameters || [];
    if (c.code === 111) return (p[0] === 0 && p[1] === id) || (p[0] === 12 && [...String(p[1]).matchAll(SCENE_SWITCH_READ)].some(m => m[1] === String(id)));
    if (c.code !== 117 || seen.has(p[0])) return false;
    seen.add(p[0]);
    const called = getCommon && getCommon(p[0]);
    return !!called && sceneChecksSwitch(called, id, getCommon, seen);
  });
}

// Is list[at] a "switch ON" branch that is one of several alternatives the base layer
// tells apart? { id, own: the picture numbers it shows, others: the other switches }.
function sceneAlternatives(base, list, at, indent, getCommon) {
  const head = list[at].parameters;
  if (head[0] !== 0 || head[2] !== 0) return null;
  const shown = new Map();   // switch → the picture numbers its branch shows
  for (const i of sceneSiblings(list, at, indent)) {
    const p = list[i].parameters;
    if (p[0] === 0 && p[2] === 0) shown.set(p[1], sceneBranchPics(list, i, indent));
  }
  const id = head[1], own = shown.get(id) || [];
  const others = [...shown.keys()].filter(k => k !== id);
  if (!others.some(k => shown.get(k).some(n => own.indexOf(n) >= 0))) return null;
  return sceneChecksSwitch(base, id, getCommon) ? { id, own, others } : null;
}

// On entering the branch at f.list[at]; true when the base layer was redrawn.
function sceneVariantBase(st, f, at, indent, getCommon) {
  const list = f.list, ch = f.chain && f.chain[indent];
  const alt = st.base && sceneAlternatives(st.base, list, at, indent, getCommon);
  if (!alt) return false;
  const { id, own, others } = alt;
  if (ch && ch.at === at && ch.overlap) {   // an earlier alternative ran: as if it had not
    st.sw = Object.assign({}, ch.sw, { [id]: true });
    st.vars = Object.assign({}, ch.vars);
    st.guess = Object.assign({}, ch.guess, { ['s' + id]: true });
  }
  // The checks the branch opens with hold when its lines play (a counter below a limit).
  const opening = [];
  for (let i = at + 1, d = indent + 1; i < list.length && list[i].code === 111 && (list[i].indent || 0) === d; i++, d++) {
    if (list[i].parameters[0] <= 2) opening.push(list[i].parameters);
  }
  const draw = recount => {
    const sub = cloneSceneState(st);
    sceneForgetGuesses(sub);
    for (const k of others) sub.sw[k] = false;
    sub.sw[id] = true;
    sub.offSw = true;
    if (recount) for (const q of opening) if (q[0] === 1) delete sub.vars[q[1]];
    for (const q of opening) if (sceneCondition(sub, q) === null) sceneAssume(sub, q, true);
    sub.frames = [sceneFrame(st.base, true)];
    sub.pics = {};
    sub.ran = 0;
    while (sceneNext(sub, getCommon));
    return sub.pics;
  };
  // A counter the branch opens with may start at a value these lines never play with:
  // another value that passes the check is tried, and kept when it draws more under them.
  const under = pics => Object.keys(pics).filter(n => own.indexOf(+n) < 0).length;
  let pics = draw(false);
  if (opening.some(q => q[0] === 1)) {
    const other = draw(true);
    if (under(other) > under(pics)) pics = other;
  }
  for (const n in st.pics) if (st.pics[n].base && !pics[n]) delete st.pics[n];
  for (const n in pics) if (!st.pics[n] || st.pics[n].base) st.pics[n] = pics[n];
  return true;
}

// With a save file open (save.js, S.save) every switch and variable is known from the
// start: unset ones are OFF / 0, as in the game. Self switches only for a map event.
function sceneFromSave(st, ctx) {
  const save = typeof S !== 'undefined' && S.save;
  if (!save) return;
  const top = (o, names) => Math.max(names ? names.length - 1 : 0, ...Object.keys(o).map(Number), 0);
  for (let id = 1, n = top(save.switches, S.switches); id <= n; id++) st.sw[id] = save.switches[id] === true;
  for (let id = 1, n = top(save.variables, S.variables); id <= n; id++) {
    const v = save.variables[id];
    st.vars[id] = v === null || v === undefined ? 0 : v;
  }
  if (ctx && ctx.mapId && ctx.evId) {
    for (const ch of ['A', 'B', 'C', 'D']) st.sw['self:' + ch] = !!save.self[`${ctx.mapId},${ctx.evId},${ch}`];
  }
}

function sceneFrame(list, quiet) {
  return { list: list || [], i: 0, branch: {}, jumps: {}, quiet: !!quiet };
}

function clonePics(pics) {
  const out = {};
  for (const id in pics) out[id] = Object.assign({}, pics[id]);
  return out;
}

// The TRP_Skit settings of the open game (S.skit, read at commit), or null.
function skitConfigOf() { return typeof S !== 'undefined' && S.skit ? S.skit : null; }
function spineConfigOf() { return typeof S !== 'undefined' && S.spine ? S.spine : null; }
function llConfigOf() { return typeof S !== 'undefined' && S.ll ? S.ll : null; }

// The pictures on stage: the game's own, then the skit portraits' layers (numbered from
// SKIT_BASE_ID, over the others).
const SKIT_BASE_ID = 20000;
const LL_BASE_ID = 21000;
function scenePicsOf(st) {
  const out = sceneInherit(clonePics(st.pics)), cfg = skitConfigOf(), ll = llConfigOf();
  if (st.tachie) Object.assign(out, tachiePictures(st.tachie));
  if (ll && st.ll) llPictures(ll, st.ll).forEach((p, k) => { out[LL_BASE_ID + k] = p; });
  if (cfg && st.skit) skitPictures(cfg, st.skit, file => { const id = skitOwn(cfg.actorId, file), a = id && sceneActor(st, id); return a ? a.equips : null; }).forEach((p, k) => { out[SKIT_BASE_ID + k] = p; });
  return out;
}

/* ── Child pictures (the "advanced_pictures" MZ plugin) ──
   attachChildren hangs pictures on a parent (pic.parent): they move, zoom and fade
   with it and go when it is erased. The stage gets the combined values
   (sceneInherit); the state keeps each picture's own, like the game. */
const SCENE_TRANSITIONS = { default: 60, fast: 30, instant: 1, slow: 120 };   // transitionTyped, in frames

function sceneInherit(pics) {
  const done = {};
  const of = (id, seen) => {
    const p = pics[id];
    if (done[id] || !p || !p.parent || !pics[p.parent] || seen[p.parent]) return done[id] || p;
    seen[id] = true;
    const up = of(p.parent, seen);
    done[id] = Object.assign({}, p, { x: p.x + up.x, y: p.y + up.y, sx: p.sx * up.sx / 100, sy: p.sy * up.sy / 100,
      opacity: p.opacity * up.opacity / 255, dur: p.dur || up.dur });
    return done[id];
  };
  const out = {};
  for (const id in pics) out[id] = of(id, {});
  return out;
}

function sceneChildren(st, id) {
  return Object.keys(st.pics).map(Number).filter(n => st.pics[n].parent === +id);
}

// Erase Picture: the picture's children go with it.
function sceneErase(st, id) {
  if (!st.pics[id]) return false;
  const kids = sceneChildren(st, id);
  delete st.pics[id];
  for (const k of kids) sceneErase(st, k);
  return true;
}

// A picture shown again under a number keeps the parent it had.
function sceneShow(st, id, pic) {
  const old = st.pics[id];
  if (old && old.parent) pic.parent = old.parent;
  st.pics[id] = pic;
}

// A picture and its children, copied to other numbers (the same distance apart).
function sceneCopyPicture(st, src, dst, seen) {
  const from = st.pics[src];
  if (!from || seen[dst]) return;
  seen[dst] = true;
  const kids = sceneChildren(st, src), copy = Object.assign({}, from);
  delete copy.parent;
  sceneShow(st, dst, copy);
  for (const k of kids) {
    const to = k + dst - src;
    sceneCopyPicture(st, k, to, seen);
    if (st.pics[to]) st.pics[to].parent = dst;
  }
}

// Its plugin commands (357). Returns { wait: frames } when the pictures changed, else null.
function sceneAdvancedPictures(st, p) {
  if (!/(^|\/)advanced_pictures$/i.test(String(p[0] || ''))) return null;
  const name = p[1], a = p[3] || {}, pic = k => st.pics[+a[k]];
  let wait = 0;
  if (name === 'attachChildren') {
    let ids;
    try { ids = [].concat(JSON.parse(a.childrenIds)); } catch (e) { return null; }
    for (const k of ids) if (st.pics[+k] && +k !== +a.parentId) st.pics[+k].parent = +a.parentId;
  } else if (name === 'transition' || name === 'transitionTyped') {
    const dur = name === 'transition' ? +a.duration || 0 : SCENE_TRANSITIONS[a.transitionType] || SCENE_TRANSITIONS.default;
    const from = pic('oldPictureId'), to = pic('newPictureId');
    if (!from && !to) return null;
    if (from) Object.assign(from, { opacity: 0, dur });
    if (to) Object.assign(to, { opacity: 255, dur });
    if (String(a.waitForCompletion) === 'true') wait = dur;
  } else if (name === 'copyPictureHierarchy') {
    sceneCopyPicture(st, +a.copyIdSrc, +a.copyIdDst, {});
    if (!pic('copyIdDst')) return null;
    pic('copyIdDst').opacity = +a.copyOpacity || 0;
  } else if (name === 'transferPictureToId') {
    const from = pic('srcId'), to = pic('dstId');
    if (!from || !to || !(from.opacity > 0)) return null;
    Object.assign(to, { name: from.name, opacity: from.opacity });
    from.opacity = 0;
  } else return null;
  return { wait };
}

function cloneSceneState(st) {
  return {
    frames: st.frames.map(f => ({ list: f.list, i: f.i, branch: Object.assign({}, f.branch), jumps: Object.assign({}, f.jumps),
      quiet: f.quiet, picks: f.picks, off: f.off, chain: cloneChains(f.chain) })),
    base: st.base, offSw: st.offSw, dispatched: st.dispatched, read: st.read,
    tachieName: st.tachieName, standee: st.standee, tachie: st.tachie && tachieClone(st.tachie), rows: st.rows, mwl: st.mwl, pages: st.pages && st.pages.slice(),
    pics: clonePics(st.pics), bgm: st.bgm, bgs: st.bgs, lines: st.lines, savedBgm: st.savedBgm, fade: st.fade, ran: st.ran, look: st.look,
    sw: Object.assign({}, st.sw), vars: Object.assign({}, st.vars), ne: Object.assign({}, st.ne), guess: Object.assign({}, st.guess),
    actors: cloneActors(st.actors), party: st.party && st.party.slice(),
    blank: st.blank && clonePics(st.blank),
    picVar: st.picVar, target: st.target, dname: st.dname, skit: st.skit && skitClone(st.skit), ll: st.ll && llClone(st.ll), live2d: st.live2d,
    popup: st.popup && popupClone(st.popup),
  };
}

function cloneChains(chains) {
  if (!chains) return chains;
  const out = {};
  for (const k in chains) out[k] = Object.assign({}, chains[k], { touched: new Set(chains[k].touched) });
  return out;
}

function cloneActors(actors) {
  const out = {};
  for (const id in actors) out[id] = Object.assign({}, actors[id], { equips: actors[id].equips.slice() });
  return out;
}

// Conditional Branch (111). Switch [0, id, 0 ON / 1 OFF], variable [1, id, 0 constant /
// 1 variable, operand, 0 == / 1 >= / 2 <= / 3 > / 4 < / 5 !=], self switch [2, 'A', 0 ON / 1 OFF].
// Returns true / false, or null when it checks a value not known yet (sceneAssume decides).
// Every other kind of condition (actor, item, script …) is true.
const SCENE_COMPARE = [(a, b) => a === b, (a, b) => a >= b, (a, b) => a <= b, (a, b) => a > b, (a, b) => a < b, (a, b) => a !== b];
const SCENE_SATISFY = [b => b, b => b, b => b, b => b + 1, b => b - 1, () => null];
const SCENE_FAIL    = [() => null, b => b - 1, b => b + 1, b => b, b => b, b => b];   // a value that makes it false
function sceneCondition(st, p) {
  if (p[0] === 0 || p[0] === 2) {
    const key = p[0] === 0 ? p[1] : 'self:' + p[1];
    return key in st.sw ? st.sw[key] === (p[2] === 0) : null;
  }
  if (p[0] === 1) {
    const rhs = sceneRhs(st, p);
    const cmp = SCENE_COMPARE[p[4]];
    if (rhs === undefined || !cmp) return true;
    if (typeof rhs !== 'number' && p[4] !== 0 && p[4] !== 5) return true;   // "> 'text'": not followed
    if (p[1] in st.vars) return cmp(st.vars[p[1]], rhs);
    if (st.ne[p[1] + ':' + rhs]) return p[4] === 5;          // known "!= rhs"
    const def = sceneVarDefault(p[1]);
    if (def !== undefined && !st.ne[p[1] + ':' + def]) return cmp(def, rhs);
    return SCENE_SATISFY[p[4]](rhs) === null ? true : null;   // "!=" on an unknown: true
  }
  return true;
}

/* A variable the game sets in ONE place only, to a constant (a language chosen at the
   start: 0 = one language, 1 = another), and tests in many branches (SCENE_SETTING_CHECKS),
   holds that value in play: an unknown check of it takes it, instead of trying both
   answers (which picks the first language when the branches are alike). Common events and
   the maps read so far are scanned, cached until their number changes; a script that
   writes game variables makes it unknown. */
const SCENE_SETTING_CHECKS = 20;
let sceneSettings = { key: null, vars: {} };
function sceneVarDefault(id) {
  if (typeof S === 'undefined' || !S.maps) return undefined;
  const key = S.maps.size + ':' + (S.commonEvents || []).length;
  if (sceneSettings.maps !== S.maps || sceneSettings.key !== key) {
    const sets = {}, checks = {}, bad = {};
    let scripts = false;
    const scan = list => {
      for (const c of list || []) {
        const p = c.parameters || [];
        if (c.code === 122) {
          for (let v = p[0]; v <= p[1] && v - p[0] < 1000; v++) {
            if (p[2] === 0 && p[3] === 0 && typeof p[4] === 'number') (sets[v] = sets[v] || new Set()).add(p[4]);
            else bad[v] = true;
          }
        } else if (c.code === 111 && p[0] === 1) checks[p[1]] = (checks[p[1]] || 0) + 1;
        else if ((c.code === 355 || c.code === 655) && /gameVariables\.(setValue|_data)|\$game_variables\[[^\]]*\]\s*[-+*\/]?=[^=]/.test(String(p[0]))) scripts = true;
      }
    };
    for (const cev of S.commonEvents || []) scan(cev && cev.list);
    for (const m of S.maps.values()) for (const ev of m.events) for (const pg of ev.pages) scan(pg.list);
    const vars = {};
    for (const v in sets) if (!scripts && !bad[v] && sets[v].size === 1 && checks[v] >= SCENE_SETTING_CHECKS) vars[v] = [...sets[v]][0];
    sceneSettings = { maps: S.maps, key, vars };
  }
  return sceneSettings.vars[id];
}

// The right-hand side of a variable check: a constant (a number, or a string or boolean
// from a script condition) or another variable (undefined while unknown).
function sceneRhs(st, p) {
  if (p[2] !== 0) return st.vars[p[3]];
  return typeof p[3] === 'number' || typeof p[3] === 'string' || typeof p[3] === 'boolean' ? p[3] : +p[3];
}

// Remember the answer taken for an unknown value, so later checks agree with it.
function sceneGuessKey(p) { return p[0] === 0 ? 's' + p[1] : p[0] === 2 ? 'self:' + p[1] : p[0] === 1 ? 'v' + p[1] : ''; }
function sceneAssume(st, p, truth) {
  st.guess[sceneGuessKey(p)] = true;
  if (p[0] === 0 || p[0] === 2) {
    st.sw[p[0] === 0 ? p[1] : 'self:' + p[1]] = (p[2] === 0) === truth;
  } else if (p[0] === 1) {
    const rhs = sceneRhs(st, p);
    if (rhs === undefined || (typeof rhs !== 'number' && p[4] !== 0 && p[4] !== 5)) return truth;
    const v = (truth ? SCENE_SATISFY : SCENE_FAIL)[p[4]](rhs);
    if (v !== null) st.vars[p[1]] = v;
    else if (!truth) st.ne[p[1] + ':' + rhs] = true;          // "== rhs" was false: any other value
  }
  return truth;
}

// Both answers tried ahead (SCENE_LOOKAHEAD steps): the one that shows more, true on a tie.
function sceneBestCondition(st, p, indent, getCommon) {
  let best = true, most = -1;
  for (const truth of [true, false]) {
    const t = cloneSceneState(st);
    sceneAssume(t, p, truth);
    const f = t.frames[t.frames.length - 1];
    f.branch[indent] = truth;
    if (!truth) sceneSkipBranch(f, indent);
    const n = sceneScore(t, getCommon);
    if (n > most) { best = truth; most = n; }
  }
  return sceneAssume(st, p, best);
}

// Control Variables (122): [first, last, 0 set / 1 + / 2 - / 3 × / 4 ÷ / 5 mod,
// 0 constant / 1 variable / 2 random min..max / 3 game data / 4 script, operand, max].
function sceneControlVariables(st, p) {
  const val = p[3] === 0 || p[3] === 2 ? +p[4] : p[3] === 1 ? st.vars[p[4]] : p[3] === 4 ? sceneScriptName(st, p[4]) : undefined;
  for (let id = p[0]; id <= p[1]; id++) {
    const cur = st.vars[id];
    delete st.guess['v' + id];
    if (val === undefined || (p[2] !== 0 && cur === undefined)) { delete st.vars[id]; continue; }
    const out = [val, cur + val, cur - val, cur * val, val ? Math.trunc(cur / val) : 0, val ? cur % val : 0][p[2]];
    if (out === undefined) delete st.vars[id];
    else st.vars[id] = out;
  }
}

// A script operand that reads an actor's name: $gameActors.actor(N).name(),
// $game_actors[N].name or $gameParty.members()[I].name(); undefined for anything else.
function sceneScriptName(st, src) {
  const t = String(src || '').trim().replace(/;$/, '');
  // A string literal ('Fire Sword', "\\I[4]Fire Sword"): a text variable, shown by \V[n].
  const lit = /^'((?:[^'\\]|\\.)*)'$|^"((?:[^"\\]|\\.)*)"$/.exec(t);
  if (lit) return (lit[1] !== undefined ? lit[1] : lit[2]).replace(/\\(.)/g, '$1');
  let m = /^\$gameActors\.actor\(\s*(\d+)\s*\)\.name(?:\(\))?$/.exec(t) || /^\$game_actors\[\s*(\d+)\s*\]\.name$/.exec(t);
  let id = m ? +m[1] : 0;
  if (!m && (m = /^\$gameParty\.members\(\)\[\s*(\d+)\s*\]\.name\(\)$/.exec(t))) id = sceneParty(st)[+m[1]] || 0;
  const a = id ? sceneActor(st, id) : null;
  return a && a.name ? a.name : undefined;
}

/* ── Actors: the game's starting state ──
   S.actorStart[id] = { name, classId, equips } from Actors.json and S.party from
   System.json (loader.js), or the save's (S.save) when one is open. The scene's own
   changes live in st.actors / st.party. */
function sceneActor(st, id) {
  if (st.actors[id]) return st.actors[id];
  const a = typeof S !== 'undefined' && ((S.save && S.save.actors[id]) || (S.actorStart && S.actorStart[id]));
  return a ? { name: a.name || '', classId: a.classId || 0, equips: (a.equips || []).slice() } : null;
}

function sceneActorEdit(st, id) {
  if (!st.actors[id]) { const a = sceneActor(st, id); if (!a) return null; st.actors[id] = a; }
  return st.actors[id];
}

function sceneParty(st) {
  return st.party || (typeof S !== 'undefined' && ((S.save && S.save.party) || S.party)) || [];
}

// Conditional Branch on an actor: [4, actorId, 0 in party / 1 name / 2 class / 3 skill /
// 4 weapon / 5 armor / 6 state, operand]. Equipment slot 0 is the weapon, the rest armor.
// A skill is unknown (checked like a switch); no state at the start.
function sceneActorCondition(st, p) {
  const a = sceneActor(st, p[1]);
  if (!a) return true;
  switch (p[2]) {
    case 0: return sceneParty(st).indexOf(p[1]) >= 0;
    case 1: return a.name === p[3];
    case 2: return a.classId === p[3];
    case 3: return [0, 'skill:' + p[1] + ':' + p[3], 0];
    case 4: return a.equips[0] === p[3];
    case 5: return a.equips.slice(1).indexOf(p[3]) >= 0;
    case 6: return !!st.sw['state:' + p[1] + ':' + p[3]];
  }
  return true;
}

/* Some games keep what a character wears as a stand-in actor in the party: one Conditional
   Branch per outfit, in a row, each drawing the body on the same picture number. The start
   of the game has none of them (the player picks one later), so the scene would show a face
   without a body. Without a save, the first of 3 or more such branches (none with an Else)
   is worn: its actor joins the party, so later checks agree. */
const SCENE_WARDROBE = 3;
function sceneWardrobe(st, list, at, indent) {
  if (typeof S !== 'undefined' && S.save) return false;
  const sibs = sceneSiblings(list, at, indent);
  if (sibs.length < SCENE_WARDROBE || sibs[0] !== at) return false;
  const party = sceneParty(st);
  let shared = null;
  for (const i of sibs) {
    const p = list[i].parameters;
    if (p[0] !== 4 || p[2] !== 0 || party.indexOf(p[1]) >= 0) return false;
    for (let j = i + 1; j < list.length && !(list[j].code === 412 && (list[j].indent || 0) === indent); j++)
      if (list[j].code === 411 && (list[j].indent || 0) === indent) return false;
    const pics = sceneBranchPics(list, i, indent);
    shared = shared ? shared.filter(n => pics.indexOf(n) >= 0) : pics;
  }
  if (!shared.length) return false;
  st.party = party.concat(list[at].parameters[1]);
  return true;
}

/* ── Scripts: only the simple forms games use to pick pictures ── */
const SCENE_JS_TOKEN = new RegExp([
  String.raw`\$gameSwitches\s*(?:\.value\(\s*(\d+)\s*\)|\._data\[\s*(\d+)\s*\])`,   // 1, 2
  String.raw`\$gameVariables\s*(?:\.value\(\s*(\d+)\s*\)|\._data\[\s*(\d+)\s*\])`,  // 3, 4
  String.raw`\$gameScreen\.picture\(\s*(\d+)\s*\)`,                                  // 5
  String.raw`(-?\d+(?:\.\d+)?)`,                                                     // 6
  String.raw`'([^'\\]*)'|"([^"\\]*)"`,                                               // 7, 8
  String.raw`(true|false)\b`,                                                        // 9
  String.raw`(===|!==|==|!=|>=|<=|>|<|&&|\|\||!|\(|\))`,                             // 10
].join('|'), 'y');

function sceneJsTokens(src) {
  const out = [];
  let i = 0;
  src = src.trim().replace(/;$/, '');
  while (i < src.length) {
    if (/\s/.test(src[i])) { i++; continue; }
    SCENE_JS_TOKEN.lastIndex = i;
    const m = SCENE_JS_TOKEN.exec(src);
    if (!m) return null;
    i = SCENE_JS_TOKEN.lastIndex;
    if (m[1] || m[2]) out.push({ sw: +(m[1] || m[2]) });
    else if (m[3] || m[4]) out.push({ v: +(m[3] || m[4]) });
    else if (m[5]) out.push({ pic: m[5] });
    else if (m[6] !== undefined) out.push({ lit: +m[6] });
    else if (m[7] !== undefined || m[8] !== undefined) out.push({ lit: m[7] !== undefined ? m[7] : m[8] });
    else if (m[9]) out.push({ lit: m[9] === 'true' });
    else out.push({ op: m[10] });
  }
  return out;
}

const SCENE_JS_CMP = { '==': 0, '===': 0, '>=': 1, '<=': 2, '>': 3, '<': 4, '!=': 5, '!==': 5 };
const SCENE_JS_NOT = [5, 4, 3, 2, 1, 0];          // the opposite check
const SCENE_JS_FLIP = [0, 2, 1, 4, 3, 5];         // a OP b → b OP' a

// A script condition as a tree: { or / and: [...] }, { not }, { sw }, { pic }, { lit },
// or a comparison { v, cmp, rhs, left } (the variable on the left). null: unreadable.
function sceneJsParse(src) {
  const t = sceneJsTokens(src);
  if (!t || !t.length) return null;
  let k = 0;
  const peek = () => t[k] && t[k].op;
  function expr() {
    const parts = [and()];
    while (peek() === '||') { k++; parts.push(and()); }
    return parts.length > 1 ? { or: parts } : parts[0];
  }
  function and() {
    const parts = [unary()];
    while (peek() === '&&') { k++; parts.push(unary()); }
    return parts.length > 1 ? { and: parts } : parts[0];
  }
  function unary() {
    if (peek() === '!') { k++; return { not: unary() }; }
    if (peek() === '(') { k++; const e = expr(); if (peek() !== ')') throw 0; k++; return e; }
    const a = t[k++];
    if (!a || a.op) throw 0;
    const op = peek();
    if (!(op in SCENE_JS_CMP)) return a;
    k++;
    const b = t[k++];
    if (!b || b.op) throw 0;
    const loose = op.length === 2;
    if (a.v === undefined && b.v !== undefined) return { v: b.v, cmp: SCENE_JS_FLIP[SCENE_JS_CMP[op]], rhs: a, left: b, loose };
    return { v: a.v, cmp: SCENE_JS_CMP[op], rhs: b, left: a, loose };
  }
  try {
    const e = expr();
    return k === t.length ? e : null;
  } catch { return null; }
}

// One switch or variable check → Conditional Branch params, so an unknown one is tried
// both ways and remembered like the editor's own checks; else null.
function sceneJsNative(e, neg) {
  if (e.not) return sceneJsNative(e.not, !neg);
  if (e.sw !== undefined) return [0, e.sw, neg ? 1 : 0];
  if (e.cmp !== undefined && e.v !== undefined) {
    const cmp = neg ? SCENE_JS_NOT[e.cmp] : e.cmp;
    if (e.rhs.lit !== undefined) return [1, e.v, 0, e.rhs.lit, cmp];
    if (e.rhs.v !== undefined) return [1, e.v, 1, e.rhs.v, cmp];
  }
  return null;
}

// A value in a condition, null while unknown (off: an unknown switch is OFF).
function sceneJsValueOf(st, a, off) {
  if (a.lit !== undefined) return a.lit;
  if (a.v !== undefined) return a.v in st.vars ? st.vars[a.v] : null;
  if (a.sw !== undefined) return a.sw in st.sw ? st.sw[a.sw] : off ? false : null;
  if (a.pic !== undefined) return !!st.pics[a.pic];
  return null;
}

// true / false, or null when it depends on a value not known yet.
function sceneJsEval(st, e, off) {
  if (e.or || e.and) {
    const any = !!e.or;
    let unknown = false;
    for (const x of e.or || e.and) {
      const r = sceneJsEval(st, x, off);
      if (r === null) unknown = true;
      else if (r === any) return any;
    }
    return unknown ? null : !any;
  }
  if (e.not) { const r = sceneJsEval(st, e.not, off); return r === null ? null : !r; }
  if (e.cmp !== undefined) {
    const a = sceneJsValueOf(st, e.left, off), b = sceneJsValueOf(st, e.rhs, off);
    if (a === null || b === null) return null;
    const eq = e.loose ? a == b : a === b;
    return [eq, a >= b, a <= b, a > b, a < b, !eq][e.cmp];
  }
  const r = sceneJsValueOf(st, e, off);
  return r === null ? null : !!r;
}

// Script condition (111 [12, script]): true / false, Conditional Branch params for one
// unknown check, or true when it cannot be read (like before). In a base layer redrawn
// for one alternative (st.offSw) or behind a dispatcher (st.dispatched), an unknown
// switch in a compound condition is OFF.
function sceneScriptCondition(st, src) {
  const e = sceneJsParse(src);
  if (!e) return true;
  const r = sceneJsEval(st, e);
  if (r !== null) return r;
  const one = sceneJsNative(e);
  if (one) return one;
  const off = st.offSw || st.dispatched ? sceneJsEval(st, e, true) : null;
  return off === null ? true : off;
}

// One script value: a literal, a variable or a switch (undefined: unknown or unreadable).
function sceneJsValue(st, src) {
  const t = sceneJsTokens(src);
  if (!t || t.length !== 1 || t[0].op) return undefined;
  const a = t[0];
  if (a.lit !== undefined) return a.lit;
  if (a.v !== undefined) return st.vars[a.v];
  if (a.sw !== undefined) return st.sw[a.sw];
  return undefined;
}

function sceneSetVar(st, id, op, src) {
  const v = sceneJsValue(st, src), cur = st.vars[id];
  if (v === undefined) delete st.vars[id];
  else if (op === '=') st.vars[id] = v;
  else if (typeof v === 'number' && typeof cur === 'number') st.vars[id] = op === '+=' ? cur + v : cur - v;
  else delete st.vars[id];
}

/* ── Actor names set by a script ──
   $gameActors.actor(N).setName(x): x is a string, $dataActors[M].name (Actors.json) or a
   variable (var v = …) assigned earlier in the same script. A game's start-up common
   event often gives the placeholder actors of Actors.json their real default name this
   way. Returns [{ id, name, data }] (data: the name came from Actors.json). */
function sceneSetNames(src, db) {
  const vars = {}, out = [];
  const value = e => {
    let m = /^"((?:[^"\\]|\\.)*)"$/.exec(e) || /^'((?:[^'\\]|\\.)*)'$/.exec(e);
    if (m) return { name: m[1].replace(/\\(.)/g, '$1'), data: false };
    if ((m = /^\$dataActors\[\s*(\d+)\s*\]\.name$/.exec(e))) return db && typeof db[+m[1]] === 'string' ? { name: db[+m[1]], data: true } : null;
    return /^\w+$/.test(e) && vars[e] ? vars[e] : null;
  };
  for (const raw of String(src).split(/[;\n]/)) {
    const s = raw.trim();
    let m;
    if ((m = /^(?:var|let|const)\s+(\w+)\s*=\s*(.+)$/.exec(s))) {
      const v = value(m[2].trim());
      if (v) vars[m[1]] = v; else delete vars[m[1]];
    } else if ((m = /^\$gameActors\.actor\(\s*(\d+)\s*\)\.setName\((.+)\)$/.exec(s))) {
      const v = value(m[2].trim());
      if (v) out.push({ id: +m[1], name: v.name, data: v.data });
    }
  }
  return out;
}

// The names the common events give from Actors.json (not literals, which are scene
// text): { actorId: name }, the first common event to set an actor wins.
function sceneDefaultNames(cevs, db) {
  const names = {};
  for (const e of cevs || []) {
    const list = (e && e.list) || [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].code !== 355) continue;
      const lines = [String(list[i].parameters[0] ?? '')];
      while (i + 1 < list.length && list[i + 1].code === 655) lines.push(String(list[++i].parameters[0] ?? ''));
      for (const n of sceneSetNames(lines.join('\n'), db)) if (n.data && !(n.id in names)) names[n.id] = n.name;
    }
  }
  return names;
}

// Runs the statements of a Script command (355 + 655 lines) that we can follow.
// Returns true when the pictures changed.
function sceneScript(st, src) {
  let changed = false;
  for (const n of sceneSetNames(src, S.actorDb)) { const a = sceneActorEdit(st, n.id); if (a) a.name = n.name; }
  const erase = id => { if (sceneErase(st, id)) changed = true; };
  src = src.replace(/for\s*\(\s*(?:var|let)\s+(\w+)\s*=\s*(\d+)\s*;\s*\1\s*(<=?)\s*(\d+)\s*;\s*(?:\1\s*\+\+|\+\+\s*\1|\1\s*\+=\s*1)\s*\)\s*\{?\s*\$gameScreen\.erasePicture\(\s*\1\s*\)\s*;?\s*\}?/g,
    (_, v, a, op, b) => {
      const last = op === '<' ? +b - 1 : +b;
      for (const id of Object.keys(st.pics)) if (+id >= +a && +id <= last) erase(id);
      return ';';
    });
  if (spineConfigOf() && src.includes('spine')) {
    const spine = spineScript(src);
    for (const call of spine.calls) if (sceneSpine(st, call)) changed = true;
    src = spine.rest;
  }
  for (const raw of src.split(/[;\n]/)) {
    const s = raw.trim();
    let m;
    if (!s || s.startsWith('//')) continue;
    if (st.tachie && tachieScript(st.tachie, s)) changed = true;
    else if (/^\$gameScreen\.clearPictures\(\s*\)$/.test(s)) {
      for (const id of Object.keys(st.pics)) erase(id);
      delete st.blank;
    } else if ((m = s.match(/^\$gameScreen\.erasePicture\((.+)\)$/))) {
      const id = sceneJsValue(st, m[1]);
      if (typeof id === 'number') erase(id);
    } else if ((m = s.match(/^\$gameScreen\.showPicture\((.+)\)$/))) {
      const a = m[1].split(',').map(x => sceneJsValue(st, x));
      if (a.length >= 9 && typeof a[0] === 'number' && typeof a[1] === 'string' && a.slice(2, 9).every(x => typeof x === 'number')) {
        if (a[1]) sceneShow(st, a[0], Object.assign({ name: a[1], dur: 0 }, scenePlace([a[0], a[1], a[2], 0, a[3], a[4], a[5], a[6], a[7], a[8]])));
        else delete st.pics[a[0]];
        changed = true;
      }
    } else if ((m = s.match(/^\$gameVariables\.setValue\(\s*(\d+)\s*,(.+)\)$/))) sceneSetVar(st, +m[1], '=', m[2]);
    else if ((m = s.match(/^\$gameVariables\._data\[\s*(\d+)\s*\]\s*([-+]?=)(?!=)(.+)$/))) sceneSetVar(st, +m[1], m[2], m[3]);
    else if ((m = s.match(/^\$gameSwitches\.setValue\(\s*(\d+)\s*,(.+)\)$/) || s.match(/^\$gameSwitches\._data\[\s*(\d+)\s*\]\s*=(?!=)(.+)$/))) {
      const v = sceneJsValue(st, m[2]);
      if (typeof v === 'boolean') st.sw[+m[1]] = v;
      else delete st.sw[+m[1]];
    } else {
      // A change we cannot follow (inside an if, a computed value …): the value is unknown.
      for (const x of s.matchAll(/\$gameVariables(?:\.setValue\(\s*(\d+)|\._data\[\s*(\d+)\s*\]\s*[-+*\/%]?=(?!=))/g)) delete st.vars[x[1] || x[2]];
      for (const x of s.matchAll(/\$gameSwitches(?:\.setValue\(\s*(\d+)|\._data\[\s*(\d+)\s*\]\s*=(?!=))/g)) delete st.sw[x[1] || x[2]];
    }
  }
  return changed;
}

/* ── PictureSpine (spine.js): the characters ──
   A skeleton lives on a picture: st.pics[n].spine, placed, moved and erased like any
   picture. The empty Show Picture before it waits in st.blank. */
function sceneSpine(st, call) {
  const { id, method, args } = call, pic = st.pics[id];
  if (method === 'setSkeleton') {
    const place = (st.blank && st.blank[id]) || pic;
    if (!place) return false;
    const sp = spineApply(null, method, args);
    st.pics[id] = Object.assign({}, place, { name: 'spine:' + sp.skeleton, spine: sp });
    if (st.blank) delete st.blank[id];
    return true;
  }
  if (!pic || !pic.spine) return false;
  const next = spineApply(pic.spine, method, args);
  if (next === pic.spine) return false;
  pic.spine = next;
  return true;
}

// SU_FadeSpine's commands: S-in / S-out / S-delete / S-setA picture […], shown at once.
function sceneSpineCommand(st, text) {
  const a = String(text || '').trim().split(/\s+/), m = /^S-(in|out|delete|setA)$/i.exec(a[0] || '');
  const pic = m && st.pics[+a[1]];
  if (!pic || !pic.spine) return false;
  const kind = m[1].toLowerCase();
  if (kind === 'delete') sceneErase(st, +a[1]);
  else {
    const alpha = kind === 'in' ? 1 : kind === 'out' ? 0 : +a[2];
    pic.spine = Object.assign({}, pic.spine, { color: pic.spine.color.slice(0, 3).concat(alpha) });
  }
  return true;
}

/* ── PictureVariableSetting (Triacontane), the usual picture plugin ──
   P_VARIABLE_VALID: picture numbers name a variable that holds the number;
   P_TARGET_ALL / P_TARGET_RANGE a b / P_TARGET_MULTI a,b: the next picture command
   applies to those pictures; P_D_FILENAME name\V[n]: the next Show Picture without a
   file uses that name. */
function scenePluginCommand(st, text) {
  const a = String(text || '').trim().split(/\s+/), cmd = (a[0] || '').toUpperCase();
  const num = x => { const m = String(x).match(/^\\v\[(\d+)\]$/i); return m ? st.vars[m[1]] : +x; };
  if (cmd === 'P_VARIABLE_VALID') st.picVar = true;
  else if (cmd === 'P_VARIABLE_INVALID') st.picVar = false;
  else if (cmd === 'P_TARGET_ALL') st.target = { all: true };
  else if (cmd === 'P_TARGET_RANGE') st.target = { from: num(a[1]), to: num(a[2]) };
  else if (cmd === 'P_TARGET_MULTI') st.target = { ids: String(a[1] || '').split(',').map(num) };
  else if (cmd === 'P_D_FILENAME') st.dname = a.slice(1).join(' ');
}

// The picture number a command means (P_VARIABLE_VALID: the variable's value). With
// the variable unknown the number is unknown too (null): the game keeps stand-up
// pictures there, which this scene does not show, so a face on its own would stay on
// the stage with nothing to erase it.
function scenePicId(st, id) {
  if (!st.picVar) return id;
  return typeof st.vars[id] === 'number' ? st.vars[id] : null;
}

// The pictures a Move / Erase Picture applies to (P_TARGET_* applies once).
function scenePicTargets(st, id) {
  const t = st.target;
  st.target = null;
  if (!t) { const n = scenePicId(st, id); return n === null ? [] : [n]; }
  return Object.keys(st.pics).map(Number).filter(n =>
    t.all || (t.ids ? t.ids.indexOf(n) >= 0 : n >= t.from && n <= t.to));
}

// A Show Picture's file: P_D_FILENAME's (its \V[n] filled in) when the command has none.
function scenePicName(st, name) {
  if (name || st.dname === null) return name;
  const d = st.dname;
  st.dname = null;
  let unknown = false;
  const out = d.replace(/\\v\[(\d+)\]/gi, (_, n) => { if (st.vars[n] === undefined) unknown = true; return st.vars[n]; });
  return unknown ? '' : out;
}

function sceneAudio(a) {
  return a && a.name ? { name: a.name, volume: a.volume == null ? 90 : a.volume, pitch: a.pitch || 100 } : null;
}

// Show Picture (231) / Move Picture (232): [id, name, origin, designation, x, y, scaleX, scaleY, opacity, blend, …].
// Coordinates held in variables (designation 1): their value when known, else 0.
function scenePlace(p, st) {
  const at = k => !p[3] ? (+p[k] || 0) : (st && typeof st.vars[p[k]] === 'number' ? st.vars[p[k]] : 0);
  return {
    origin: p[2] || 0,
    x: at(4),
    y: at(5),
    sx: p[6] == null ? 100 : +p[6],
    sy: p[7] == null ? 100 : +p[7],
    opacity: p[8] == null ? 255 : +p[8],
    blend: p[9] || 0,
  };
}

// Text codes: actor names resolved, the speaker of "\n<Name>" (Yanfly message core)
// lifted out, HTML-like tags handled by textTags() (<br> = new line), every other
// control code (\C[2], \I[5], \., \|, \# …) dropped. \V[n]: the scene's value when
// known, else the variable's name in System.json (a name-input placeholder shows the
// actor's default name or "Player", constants.js), else "?".
function sceneText(str, st) {
  return textTags(typeof locText === 'function' ? locText(str) : str)
    .replace(/\\\\/g, '\u0000')
    .replace(/\\[Nn]\[(\d+)\]/g, (_, n) => {
      const a = st && sceneActor(st, +n);
      return sceneName((a && a.name) || (typeof S !== 'undefined' && S.actors[+n]) || '');
    })
    .replace(/\\[Vv]\[(\d+)\]/g, (_, n) => {
      if (st && +n in st.vars) return String(st.vars[+n]);
      const label = typeof variableLabel === 'function'
        ? variableLabel(+n, id => { const a = st && sceneActor(st, id); return a && a.name; })
        : (typeof S !== 'undefined' && S.variables && S.variables[+n]);
      return label || '?';
    })
    .replace(/\\[A-Za-z]+\[[^\]]*\]/g, '')
    .replace(/\\[A-Za-z]+<[^>]*>/g, '')
    .replace(/\\[.|!><^{}$#]/g, '')
    .replace(/\\[A-Za-z]+/g, '')
    .replace(/\u0000/g, '\\');
}

// Message lines → text. A line that ends in a space was wrapped by a tool (a translation
// patch, a word-wrap script) for a narrower window: it is joined to the next one so the
// player's window wraps the text itself. Any other line end is the author's own break,
// and so is one after a sentence end or a speaker header ("【Name】" padded with spaces,
// a first line "Name:"), which a wrapping tool does not leave at the end of a line.
function sceneWrapped(line, i) {
  return /[ \t]$/.test(line) && !/[.!?…。！？」』】)）~～♥♡★☆"”'’][ \t]*$/.test(line) &&
    !(i === 0 && sceneLabel(line));
}
function sceneJoinLines(lines) {
  if (typeof translatedWraps === 'function' && translatedWraps()) return translatedJoin(lines, !!sceneLabel(lines[0] ?? '')).text;
  return lines.reduce((out, l, i) => i === 0 ? l : out + (sceneWrapped(lines[i - 1], i - 1) ? '' : '\n') + l, '');
}

// A header line as a key: colour codes, \pop[…] and other control codes that draw
// rather than say (LL_StandingPictureMV's \F[pic] / \FH[ON], icons…) dropped; \N[n] and
// \V[n] stay, they are the name.
function sceneHeaderKey(l) {
  return String(l).replace(/\\[Cc]\[\d+\]|\\pop\[[^\n]*?\](?!\])/gi, '')
    .replace(/\\(?![NnVv]\[)[A-Za-z]+\[[^\]\n]*\]|\\[.|!<>^{}$]/g, '').trim();
}

// A line that is only "Name:" (colour codes and \N[n] allowed, control codes after the
// colon, a plugin's \m[5], do not matter): the name with its codes, else ''.
function sceneLabel(line) {
  const m = String(line).match(/^[ \t]*([^:：\n]+?)[:：](?:[ \t]|\\[A-Za-z]+\[[^\]\n]*\]|\\[.|!<>^{}$])*$/);
  if (!m) return '';
  const bare = sceneHeaderKey(m[1]).replace(/\\[Nn]\[\d+\]/g, 'N');
  return bare && bare.length <= 30 && !/^[\d\s]+$/.test(bare) && !/[.!…。,，、;；"“”「」『』【】()<>\[\]\\]/.test(bare) ? m[1] : '';
}

function sceneIsActor(name) {
  return !!name && typeof S !== 'undefined' && !!S.actors && S.actors.indexOf(name) > 0;
}

// A name that says so itself: in a colour of its own, or an actor (\N[n], an actor's name).
function sceneStrongLabel(label) {
  const key = sceneHeaderKey(label);
  return /^[ \t]*\\[Cc]\[0*[1-9]\d*\]/.test(label) || /\\[Nn]\[\d+\]/.test(key) || sceneIsActor(key);
}

// The lines of the message whose 401s start at list[at], with the line breaks written as
// codes (newlineCodes) split like the others. next: the first command after them.
function sceneLines(list, at) {
  const lines = [];
  let next = at;
  for (; next < list.length && list[next].code === 401; next++)
    lines.push(...newlineCodes(String(list[next].parameters[0] ?? '')).split('\n'));
  return { lines, next };
}

// How the game writes its speakers, read from all its common events: the labels that open
// two or more messages there, and whether that is its habit (SCENE_LABEL_HABIT messages
// with a repeated or strong label). Cached per game.
const LABEL_CACHE = new WeakMap();
function sceneGameLabels() {
  const commons = typeof S !== 'undefined' && S.commonEvents;
  if (!commons) return null;
  let out = LABEL_CACHE.get(commons);
  if (out) return out;
  const count = new Map(), inline = new Map();
  let actorInline = 0;
  for (const ev of commons) {
    const list = (ev && ev.list) || [];
    for (let i = 0; i + 1 < list.length; i++) {
      if (list[i].code !== 101) continue;
      const { lines } = sceneLines(list, i + 1);
      const said = sceneInline(lines.find(l => sceneBare(l).trim()) || '');
      if (said) {
        const k = sceneHeaderKey(said.label);
        inline.set(k, (inline.get(k) || 0) + 1);
        if (sceneActorLabel(k)) actorInline++;
      }
      const label = lines.length > 1 ? sceneLabel(lines[0]) : '';
      if (!label) continue;
      const k = sceneHeaderKey(label), e = count.get(k) || { n: 0, strong: sceneStrongLabel(label) };
      e.n++;
      count.set(k, e);
    }
  }
  out = { repeated: new Set(), habit: false, inline, inlineHabit: actorInline >= SCENE_LABEL_HABIT };
  let uses = 0;
  for (const [k, e] of count) {
    if (e.n >= 2) out.repeated.add(k);
    if (e.n >= 2 || e.strong) uses += e.n;
  }
  out.habit = uses >= SCENE_LABEL_HABIT;
  LABEL_CACHE.set(commons, out);
  return out;
}

// A message line without a plugin's speech bubble tag.
function sceneBare(line) { return String(line).replace(SCENE_BUBBLE_TAG, ''); }

// "Name: text" on one line, control codes before it dropped → { label, rest }, else null.
// The label is short and has no sentence punctuation ("？？？" is a name; a short note in
// brackets after the name, "Guard (old)", is part of it).
function sceneInline(line) {
  const m = sceneBare(line)
    .replace(/^(?:[ \t　]|\\(?![NnVv]\[)[A-Za-z]+\[[^\]\n]*\]|\\[.|!<>^{}$])+/, '')
    .match(/^([^:：\n]{1,60}?)[:：][ \t　]*(\S.*)$/);
  if (!m) return null;
  const bare = sceneHeaderKey(m[1]).replace(/\\[Nn]\[\d+\]/g, 'N').replace(/(\S)\s*[(（][^()（）]{1,12}[)）]$/, '$1');
  if (!bare || bare.length > 40 || /^[\d\s]+$/.test(bare)) return null;
  if (/[.!…。,，、;；"“”「」『』【】()（）<>\[\]\\\/]/.test(bare) || /[?？]/.test(bare) && !/^[?？]+$/.test(bare)) return null;
  return { label: m[1], rest: m[2] };
}

function sceneActorLabel(key) { return /^\\[Nn]\[\d+\]$/.test(key) || sceneIsActor(key); }

// Is "Name: text" on one line a speaker? Only in a game that writes its actors' lines that
// way (SCENE_LABEL_HABIT messages of the common events). An actor always is. Another label
// must start with a capital and not be followed by a value ("Reward: 200"). Up to four
// words: all capitalised, or seen twice. Up to eight: it ends in two capitalised words (a
// title before a name, not a sentence) and is all capitalised or seen twice.
function sceneIsInlineSpeaker(said) {
  const game = sceneGameLabels();
  if (!game || !game.inlineHabit) return false;
  const key = sceneHeaderKey(said.label);
  if (sceneActorLabel(key)) return true;
  if (/^(?:\\[CcIi]\[\d+\]|[ \t　])*(?:\\[Vv]\[|[+\-]?\d)/.test(said.rest)) return false;
  const words = key.split(/\s+/).filter(w => !/^[(（]/.test(w)), lower = w => w[0] !== w[0].toUpperCase();
  const seen = game.inline.get(key) >= 2;
  if (!words.length || lower(words[0]) || words.length > 8) return false;
  if (words.length > 4 && words.slice(-2).some(lower)) return false;
  return !words.some(lower) || seen;
}

// Is the "Name:" that opens a message a speaker, and not a heading of the text ("Note:")?
// Yes with a face, a strong label, or one that opens two or more messages of the list or of
// the common events. In a game with that habit, so is a name seen once, written like one
// (up to four words, none starting in lower case).
function sceneIsSpeaker(label, face, speakers) {
  const key = sceneHeaderKey(label);
  if (face || sceneStrongLabel(label) || (speakers && speakers.has(key + ':'))) return true;
  const game = sceneGameLabels();
  if (!game) return false;
  const words = key.split(/\s+/);
  return game.repeated.has(key) || game.habit && words.length <= 4 && !words.some(w => /^[a-z]/.test(w));
}

// A repeated first line is a speaker only when it reads like a short name, not a
// sentence or a sound effect ("Ah \I[122] ah ...", "The wind blew ..."): one word,
// or two or three words with no lower-case word of a sentence in them.
function sceneNameLine(k) {
  const words = k.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3) return false;
  return words.length === 1 || !words.some(w => /^[a-z]/.test(w));
}

// First lines that are a speaker written as a plain first line of a message: the same
// short line (no sentence punctuation) opens two or more messages of the list that have
// more lines under it. "Name:" labels that do are kept with their colon. A "[Name]" that
// opens two or more messages with text after it (sceneBracketHead) is kept as "[]Name".
// Cached per list.
const SPEAKER_CACHE = new WeakMap();
function sceneSpeakers(list) {
  let set = SPEAKER_CACHE.get(list);
  if (set) return set;
  const count = new Map(), heads = new Map();
  for (let i = 0; i + 1 < list.length; i++) {
    if (list[i].code !== 101) continue;
    const { lines } = sceneLines(list, i + 1);
    const b = sceneBracketHead(lines.join('\n'));
    if (b) heads.set(b.key, (heads.get(b.key) || 0) + 1);
    if (lines.length < 2) continue;
    const line = lines[0], label = sceneLabel(line);
    const k = label ? sceneHeaderKey(label) + ':' : sceneHeaderKey(line);
    if (k) count.set(k, (count.get(k) || 0) + 1);
  }
  set = new Set();
  for (const [k, n] of count) {
    if (n < 2) continue;
    if (sceneLabel(k)) { set.add(k); continue; }
    if (k.length > 30 || /[.!?…。！？,，、:：;；"”」』)）~～♥♡\\]/.test(k)) continue;
    if (/^[\[［]/.test(k) || sceneNameLine(k)) set.add(k);
  }
  for (const [k, n] of heads) if (n >= 2) set.add('[]' + k);
  SPEAKER_CACHE.set(list, set);
  return set;
}

// "[Name]" alone on a line (a translation's speaker header): a short name in square
// brackets, up to three words, none starting in lower case and no sentence punctuation
// (a short note in brackets after it, "[Guard (old)]", is part of the name), so a note
// such as "[Item obtained]" stays text. Control codes around them are dropped, and a
// name placeholder (\N[n] / \V[n], e.g. "[\V[12]]" or "[\V[12] / \V[14]]") counts as
// one word: its brackets belong to the code, not to the header.
function sceneBracketName(key) {
  const k = sceneHeaderKey(key);
  const m = k.match(/^[\[［]\s*((?:\\[NnVv]\[\d+\]|[^\[\]［］\n]){1,30}?)\s*[\]］]$/);
  if (!m) return false;
  const bare = m[1].replace(/\\[NnVv]\[\d+\]/g, 'Name')
    .replace(/(\S)\s*[(（][^()（）]{1,12}[)）]$/, '$1');   // a short note after the name is part of it
  const words = bare.split(/\s+/);
  return words.length <= 3 && !words.some(w => /^[a-z]/.test(w)) &&
    !/^[\d\s]+$/.test(bare) && !/[.!?…。！？,，、:：;；"“”「」『』()（）<>\\~～♥♡]/.test(bare);
}

// A message that opens with a speaker in square brackets, the text on the same line or
// below: "[Name] @tag > text" (a translation tool's header: an id after "@", a ">" before
// the text) or "[Name] text". Control codes around or inside them are dropped. → { label,
// key, rest, marked } (marked: an "@tag" or a ">" says it is a header), else null.
const SCENE_CODES = '(?:[ \\t\u3000]|\\\\(?![NnVv]\\[)[A-Za-z]+\\[[^\\]\\n]*\\]|\\\\[.|!<>^{}$])*';
const SCENE_BRACKET_HEAD = new RegExp('^' + SCENE_CODES +
  '([\\[［](?:\\\\[A-Za-z]+\\[[^\\]\\n]*\\]|[^\\[\\]［］\\n]){1,30}?[\\]］])' +
  SCENE_CODES + '(@[\\w.\\-]+)?' + SCENE_CODES + '([>＞》])?' + SCENE_CODES);
function sceneBracketHead(raw) {
  const m = String(raw).match(SCENE_BRACKET_HEAD);
  if (!m || !sceneBracketName(m[1])) return null;
  const rest = raw.slice(m[0].length).replace(/^[ \t]*\n/, '');
  if (!sceneText(rest).trim()) return null;
  return { label: m[1], key: m[1].replace(/^[\[［]\s*|\s*[\]］]$/g, ''), rest, marked: !!(m[2] || m[3]) };
}

// Show Text (101): [faceName, faceIndex, background, position, speakerName (MZ)].
// flow: the window is there to wrap the text (lines were joined, or the game wraps them
// itself), so a wide line does not shrink it (Player.fitText).
// popup: a balloon around the lines (popup.js); it keeps the author's breaks.
function sceneMessage(p, lines, st, speakers) {
  // A GALV_MessageStyles \pop[…] message is a balloon of its own; the code is not text.
  const galv = typeof galvPopup === 'function' ? galvPopup(galvConfigOf(), lines[0], p[3], id => st.vars[id]) : null;
  if (galv) lines = [galv.line, ...lines.slice(1)];
  const popup = galv ? galv.popup : st.popup ? popupOf(st.popup, popupConfigOf()) : null;
  const join = popup ? l => l.join('\n') : sceneJoinLines;
  // Saba_Tachie names the speaker of its chat window (a "window" background, at the bottom).
  const tachie = !p[2] && (p[3] == null || p[3] === 2) && st.tachieName || '';
  let raw = join(lines), name = p[4] || tachie;
  if (typeof locText === 'function') raw = locText(raw);   // plugin text keys first: the text may name the speaker
  raw = sceneBare(raw).replace(/^(?:[ \t]*\n)+/, '');      // blank first lines say nothing about the speaker
  const tag = raw.match(/\\n[cr]?<([^>]*)>/i);
  if (tag) { if (!name) name = tag[1]; raw = raw.replace(tag[0], '').replace(/^[ 	]+/, ''); }
  // A speaker written as a header, 【Name】 first, goes to the name box like the others.
  const head = !name && raw.match(/^((?:[ \t]|\\[A-Za-z]+\[[0-9]*\]|\\[.|!<>^{}$])*)【([^】\n]{1,40})】(?:\\C\[0\]|[ \t])*\n?[ \t]*/);
  if (head) { name = head[2]; raw = raw.slice(head[0].length); }
  // A first line that is only "Name:" with the text on the lines below is the speaker too
  // (a translation's own header), when something says it is a name (sceneIsSpeaker).
  const br = raw.indexOf('\n'), label = !name && br > 0 ? sceneLabel(raw.slice(0, br)) : '';
  if (label && /\S/.test(raw.slice(br)) && sceneIsSpeaker(label, p[0], speakers) && sceneText(label, st).trim()) {
    name = label;
    raw = raw.slice(br + 1);
  }
  // A speaker alone on the first line: a (coloured) \N[n], a name that opens several
  // messages of the list, an actor's name, or a name in square brackets ("[Name]").
  if (!name && !head && !tag && lines.length > 1) {
    const first = String(lines[0]), key = sceneHeaderKey(first);
    if (/^\\[Nn]\[\d+\]$/.test(key) || (speakers && speakers.has(key)) || sceneIsActor(key) || sceneBracketName(key)) {
      name = first;
      raw = join(lines.slice(1));
      if (typeof locText === 'function') raw = locText(raw);
    }
  }
  // "[Name] @tag > text": a speaker in square brackets with a header's marks, or one that
  // opens two or more messages of the list.
  if (!name && !head && !tag) {
    const b = sceneBracketHead(raw);
    if (b && (b.marked || speakers && speakers.has('[]' + b.key))) { name = b.label; raw = b.rest; }
  }
  // "Name: text" written on one line, in a game that names its speakers that way.
  if (!name && !head && !tag) {
    const end = raw.indexOf('\n'), said = sceneInline(end < 0 ? raw : raw.slice(0, end));
    if (said && sceneIsInlineSpeaker(said) && sceneText(said.label, st).trim()) {
      name = said.label;
      raw = said.rest + (end < 0 ? '' : raw.slice(end));
    }
  }
  return {
    face: p[0] || '', faceIndex: p[1] || 0,
    background: p[2] || 0, position: p[3] == null ? 2 : p[3],
    name: sceneName(sanitizeName(sceneText(name, st))),
    text: sceneText(raw, st).replace(/^\s*\n/, ''),
    popup,
    // A word-wrap plugin of the game (S.autoWrap) wraps long lines there too.
    flow: !popup && (typeof S !== 'undefined' && !!S.autoWrap || (typeof translatedWraps === 'function' && translatedWraps()
      ? translatedJoin(lines, !!sceneLabel(lines[0] ?? '')).joined
      : lines.some((l, i) => i < lines.length - 1 && sceneWrapped(l, i)))),
  };
}

/* ── Long messages ──
   A text with more lines than the window (plugin text keys, "\n" line breaks, a row
   plugin) is not shrunk into it: the game waits for a click when the window is full and
   goes on in an empty one (Window_Message.needsNewPage), and so does the player. A page
   never starts or ends with blank lines. */
const SCENE_ROWS = 4;

function sceneRows(st) { return st.mwl || st.rows || (typeof S !== 'undefined' && S.msgRows) || SCENE_ROWS; }

// MessageRows n (YEP_MessageCore), MWL_CHANGE_LINES n / MWL_RESET_LINES
// (FTKR_MessageWindowLines); true when the command was one of these.
function sceneRowsCommand(st, text) {
  const a = String(text || '').trim().split(/\s+/), n = Math.max(0, Math.floor(+a[1]) || 0);
  if (a[0] === 'MessageRows') st.rows = n;
  else if (/^MWL_(CHANGE_LINES|行数変更)$/i.test(a[0])) st.mwl = n;
  else if (/^MWL_(RESET_LINES|行数リセット)$/i.test(a[0])) st.mwl = 0;
  else return false;
  return true;
}

function scenePages(text, rows) {
  const lines = String(text).split('\n');
  if (lines.length <= rows) return [text];
  const blank = l => !l.trim(), pages = [];
  for (let i = 0; i < lines.length;) {
    if (blank(lines[i])) { i++; continue; }
    const page = lines.slice(i, i + rows);
    while (blank(page[page.length - 1])) page.pop();
    pages.push(page.join('\n'));
    i += rows;
  }
  return pages.length ? pages : [''];
}

// A text that does not fit the window at the smallest font (lines the author wrote too
// long for it: they wrap into more rows than the page has) is cut into chunks that each
// fit, at word boundaries (a CJK character is a boundary of its own). `fits(text)` says
// whether a chunk fits; the player measures it in the real window. A single word wider
// than the window is kept whole, so this always ends. Chunks never start or end with
// blank space, and joined with the spaces cut away they are the whole text again.
function sceneFitChunks(text, fits) {
  const tokens = String(text).match(/\n|[^\s\u2E80-\u9FFF\uFF00-\uFFEF]+[^\S\n]*|[\s\S]/gu) || [];
  const chunks = [];
  let cur = '';
  for (const tok of tokens) {
    if (!cur.trim() || !tok.trim() || fits((cur + tok).trimEnd())) { cur += tok; continue; }   // blank space never ends a chunk
    chunks.push(cur.trim());
    cur = tok.trimStart();
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks.length ? chunks : [''];
}

// Saba_Tachie (tachieCommand, scenes.js): the speaker's name is followed, and the chat
// face portraits (tachie.js); other stand pictures are not drawn (the step says so).
// True when the command was one of its own.
function sceneTachieCommand(st, text) {
  if (typeof S === 'undefined' || !S.tachie) return false;
  const t = tachieCommand(text);
  if (!t) return false;
  if (t.sub === 'showName') st.tachieName = t.rest || null;
  else if (t.sub === 'hideName') st.tachieName = null;
  else if (st.tachie ? !tachieApply(st.tachie, t) : TACHIE_PORTRAIT.test(t.sub)) st.standee = true;
  return true;
}

// A speaker or actor name in a translated game (translated.js).
function sceneName(name) { return typeof translatedName === 'function' ? translatedName(name) : name; }

function sceneSkipBranch(f, indent) {
  while (f.i < f.list.length && (f.list[f.i].indent || 0) > indent) f.i++;
}

// Pictures a Conditional Branch at list[at] shows (231), down to its End (412).
function sceneBranchPics(list, at, indent) {
  const ids = [];
  for (let j = at + 1; j < list.length && !(list[j].code === 412 && (list[j].indent || 0) === indent); j++)
    if (list[j].code === 231 && typeof list[j].parameters[0] === 'number') ids.push(list[j].parameters[0]);
  return ids;
}

/* ── The game's own screen coming back ──
   An event-end routine (a common event called after the lines) puts the game's screen
   back behind a switch: "in a dungeon → call the mini map". Taken as true like other
   unknown switches, it would draw that screen over the scene. The shape: after a line,
   inside a called event, a "switch ON" branch without Else that holds nothing but calls
   of common events which only draw (pictures, never a message or choice). Such a switch
   reads OFF, as in a new game. Not when a branch next to it has the same shape: those
   are alternatives, and one of them is to be seen. */
function sceneOnlyDraws(id, getCommon, seen) {
  const list = getCommon && getCommon(id);
  if (!list || seen.has(id)) return !!list;
  seen.add(id);
  return list.every(c => c.code !== 101 && c.code !== 102 && c.code !== 105 &&
    (c.code !== 117 || sceneOnlyDraws(c.parameters[0], getCommon, seen)));
}

// Is list[at] a "switch ON" branch with only calls of drawing events and no Else?
function sceneDrawCalls(list, at, indent, getCommon) {
  const head = list[at].parameters;
  if (head[0] !== 0 || head[2] !== 0) return false;
  const seen = new Set();
  let calls = 0;
  for (let i = at + 1; i < list.length; i++) {
    const c = list[i];
    if ((c.indent || 0) <= indent) return c.code === 412 && calls > 0 &&
      [...seen].some(id => getCommon(id).some(x => x.code === 231));
    if (c.code === 117 && sceneOnlyDraws(c.parameters[0], getCommon, seen)) calls++;
    else if (c.code !== 0 && c.code !== 108 && c.code !== 408) return false;
  }
  return false;
}

function sceneScreenRestore(st, f, at, indent, getCommon) {
  return !!st.read && !f.quiet && st.frames.length > 1 && sceneDrawCalls(f.list, at, indent, getCommon) &&
    !sceneSiblings(f.list, at, indent).some(i => i !== at && sceneDrawCalls(f.list, i, indent, getCommon));
}

// Branches in a row, one after the other, on values we do not know (enemy 1 / enemy 2 /
// …) are alternatives in the game, but the scene takes each as true. When one shows a
// picture an earlier one showed (the same slot), the pictures go back to what they were
// before the first, so the alternatives do not pile up on the stage. Branches on other
// slots (layers: outfit, expression) still add up.
function sceneAlternative(st, f, at, indent) {
  const all = f.chain || (f.chain = {});
  let ch = all[indent];
  if (!ch || ch.end !== at) {
    ch = all[indent] = { pics: clonePics(st.pics), sw: Object.assign({}, st.sw), vars: Object.assign({}, st.vars),
      guess: Object.assign({}, st.guess), touched: new Set(), end: -1 };
  }
  ch.at = at;
  ch.ids = sceneBranchPics(f.list, at, indent);
  ch.overlap = ch.ids.some(id => ch.touched.has(id));
}

// Runs until the next message and returns that step, or null at the end.
// How much a branch shows from here: its steps plus the different pictures in them
// (SCENE_LOOKAHEAD steps at most, taking the game's defaults on the way).
function sceneScore(t, getCommon) {
  const start = t.ran = SCENE_MAX_COMMANDS - SCENE_LOOKAHEAD_COMMANDS;
  const pics = new Set();
  let n = 0, s;
  while (n < SCENE_LOOKAHEAD && (s = sceneNext(t, getCommon, true))) {
    n++;
    for (const id in s.pics) pics.add(s.pics[id].name);
  }
  t.look.left -= Math.min(t.ran, SCENE_MAX_COMMANDS) - start;
  return n + pics.size;
}

// The option whose branch shows the most from here.
function sceneBestChoice(st, indent, count, fallback, getCommon) {
  let best = fallback, most = -1;
  for (let k = 0; k < count; k++) {
    const t = cloneSceneState(st);
    t.frames[t.frames.length - 1].branch[indent] = k;
    const n = sceneScore(t, getCommon);
    if (n > most || (n === most && k === fallback)) { best = k; most = n; }
  }
  return best;
}

// plain: take the game's default choices (used while looking ahead).
function sceneNext(st, getCommon, plain) {
  const sounds = [], anim = [];
  let changed = false, picsMoved = false;
  const frame = wait => {   // the pictures stay like this for `wait` frames
    if (plain || !picsMoved || anim.length >= SCENE_MAX_FRAMES) return;
    anim.push({ pics: scenePicsOf(st), wait });
    picsMoved = false;
  };
  // While looking ahead (plain) only the pictures are read, right away: no copies.
  // A notification that slides in from beyond the right edge (the Show Picture is out
  // there, the Move Picture brings it in) is shown for one message: the game hides it
  // on its own, and nothing in the data says when.
  const step = (msg, choices, page) => {   // page: a later page of the same message
    if ((msg || choices) && !page) { sceneDropPopups(st); st.read = true; }
    const out = plain ? { msg, choices, pics: st.pics } : {
      msg, choices, sounds, anim: anim.length ? anim : null,
      pics: scenePicsOf(st), bgm: st.bgm, bgs: st.bgs, lines: st.lines, fade: st.fade,
      state: cloneSceneState(st), live2d: !!st.live2d, standee: !!st.standee,
    };
    if (msg || choices) for (const id in st.pics) if (st.pics[id].popup) st.pics[id].shown = true;
    return out;
  };
  // Show Choices (102): [choices, cancelType, defaultType, …]. The richest branch is
  // taken until the viewer picks another one (sceneChoose).
  const choicesOf = cmd => {
    const p = cmd.parameters || [], parts = (p[0] || []).map(choiceParts), items = plain ? parts : parts.map(c => sceneText(c.text, st));
    const def = p[2] >= 0 && p[2] < items.length ? p[2] : 0;
    const top = st.frames[st.frames.length - 1];
    const forced = top.force && top.force[top.i - 1];   // Play from here: the branch on the way (sceneForcePath)
    const chosen = forced !== undefined ? forced : plain || items.length < 2 ? def : sceneBestChoice(st, cmd.indent || 0, items.length, def, getCommon);
    top.branch[cmd.indent || 0] = chosen;
    return { items, hints: parts.map(c => c.hints), chosen, indent: cmd.indent || 0, frame: st.frames.length - 1 };
  };

  // The next page of a long message: nothing runs in between.
  if (st.pages && st.pages.length) {
    const page = st.pages.shift();
    return step(page.msg, page.choices, true);
  }

  while (st.frames.length) {
    const f = st.frames[st.frames.length - 1];
    if (f.i >= f.list.length) {
      st.frames.pop();
      if (f.picks) sceneForgetGuesses(st);   // the base layer must not pick the alternative
      if (f.off) st.offSw = false;
      continue;
    }
    if (++st.ran > SCENE_MAX_COMMANDS) { st.frames = []; break; }
    const cmd = f.list[f.i], p = cmd.parameters || [], ind = cmd.indent || 0;
    f.i++;
    switch (cmd.code) {
      case 101: {
        const { lines, next } = sceneLines(f.list, f.i);
        f.i = next;
        if (f.quiet) break;
        if (st.ll) llApply(st.ll, lines.join('\n'), n => st.vars[n]);
        // Looking ahead only counts the message: its text is not worked out.
        const msg = plain || sceneMessage(p, lines, st, sceneSpeakers(f.list));
        let choices = null;
        if (f.i < f.list.length && f.list[f.i].code === 102) choices = choicesOf(f.list[f.i++]);
        if (plain || msg.popup) return step(msg, choices);
        // Longer than the game's window: one step per page, the choices with the last.
        const pages = scenePages(msg.text, sceneRows(st)).map(text => ({ msg: Object.assign({}, msg, { text }), choices: null }));
        pages[pages.length - 1].choices = choices;
        const first = pages.shift();
        st.pages = pages;
        return step(first.msg, first.choices);
      }
      case 105: {   // Scrolling text
        const lines = [];
        while (f.i < f.list.length && f.list[f.i].code === 405) lines.push(String(f.list[f.i++].parameters[0] ?? ''));
        if (f.quiet) break;
        return step(plain || { face: '', faceIndex: 0, background: 1, position: 1, name: '', text: sceneText(lines.join('\n'), st), scroll: true }, null);
      }
      case 102:
        if (f.quiet) { f.branch[ind] = p[2] >= 0 ? p[2] : 0; break; }
        return step(null, choicesOf(cmd));
      case 402: if (f.branch[ind] !== p[0]) sceneSkipBranch(f, ind); break;
      case 403: sceneSkipBranch(f, ind); break;   // "When Cancel": never taken
      case 111: {
        const q = p[0] === 4 ? sceneActorCondition(st, p) : p[0] === 12 ? sceneScriptCondition(st, String(p[1] || '')) : p;
        const forced = f.force && f.force[f.i - 1];   // Play from here (sceneForcePath)
        let r = forced !== undefined ? forced : typeof q === 'boolean' ? q : sceneCondition(st, q);
        if (r === false && p[0] === 4 && p[2] === 0) r = sceneWardrobe(st, f.list, f.i - 1, ind);
        if (!plain && Array.isArray(q) && (r === null || st.guess[sceneGuessKey(q)])) sceneAlternative(st, f, f.i - 1, ind);
        if (r === null && st.offSw && q[0] === 0) r = sceneAssume(st, q, false);   // a base layer redrawn
        else if (r === null && q === p && sceneScreenRestore(st, f, f.i - 1, ind, getCommon)) r = sceneAssume(st, q, false);
        else if (r === null) r = plain || st.look.left <= 0 ? sceneAssume(st, q, true) : sceneBestCondition(st, q, ind, getCommon);
        f.branch[ind] = r;
        const ch = f.chain && f.chain[ind];
        if (r && ch && ch.at === f.i - 1) {
          if (ch.overlap) st.pics = clonePics(ch.pics);
          for (const id of ch.ids) ch.touched.add(id);
        }
        if (r && !plain && !f.quiet && p[0] === 0 && st.guess['s' + p[1]] &&
            sceneVariantBase(st, f, f.i - 1, ind, getCommon)) changed = picsMoved = true;
        if (!r) sceneSkipBranch(f, ind);
        break;
      }
      case 412: if (f.chain && f.chain[ind]) f.chain[ind].end = f.i; break;
      case 121: for (let id = p[0]; id <= p[1]; id++) { st.sw[id] = p[2] === 0; delete st.guess['s' + id]; } break;
      case 122: sceneControlVariables(st, p); break;
      case 123: st.sw['self:' + p[0]] = p[1] === 0; delete st.guess['self:' + p[0]]; break;
      case 411: if (f.branch[ind] !== false) sceneSkipBranch(f, ind); break;
      case 113: {   // Break Loop: past the matching Repeat Above
        let depth = 0;
        while (f.i < f.list.length) {
          const c = f.list[f.i++];
          if (c.code === 112) depth++;
          else if (c.code === 413) { if (depth > 0) depth--; else break; }
        }
        break;
      }
      case 115: f.i = f.list.length; break;   // Exit Event Processing
      case 117: {
        const list = getCommon && getCommon(p[0]);
        if (list && st.frames.length < SCENE_MAX_DEPTH) st.frames.push(sceneFrame(list, f.quiet));
        break;
      }
      case 119: {
        const to = f.list.findIndex(c => c.code === 118 && c.parameters && c.parameters[0] === p[0]);
        if (to < 0) break;
        if (to >= f.i) { f.i = to + 1; break; }                 // forward: always
        if (!f.jumps[p[0]]) { f.jumps[p[0]] = 1; f.i = to + 1; } // backward: once
        break;
      }
      case 221: st.fade = true; changed = true; break;
      case 222: st.fade = false; changed = true; break;
      case 231: {   // an empty name clears the picture, like the game
        const id = scenePicId(st, p[0]), name = scenePicName(st, p[1]);
        if (id === null) break;   // P_VARIABLE_VALID with the number's variable unknown
        if (st.blank) delete st.blank[id];
        // p[10] = 'center': x/y are offsets from the stage centre (the TS_ADVsystem scenes, adv.js)
        const place = scenePlace(p, st);
        if (p[10] === 'center') place.center = true;
        if (name) sceneShow(st, id, Object.assign({ name, dur: 0 }, place, f.quiet ? { base: true } : null));
        else {
          delete st.pics[id];
          // PictureSpine: an empty picture is where a script then puts a Spine character.
          if (spineConfigOf()) (st.blank || (st.blank = {}))[id] = Object.assign({ dur: 0 }, place, f.quiet ? { base: true } : null);
        }
        changed = picsMoved = true;
        break;
      }
      case 232: {   // Move Picture: […, duration (frames), wait]
        let moved = false;
        // p[12] = 'center': the picture is placed from the stage centre (adv.js)
        const place = scenePlace(p, st);
        if (p[12] === 'center') place.center = true;
        for (const id of scenePicTargets(st, p[0])) {
          if (st.blank && st.blank[id]) Object.assign(st.blank[id], place);
          if (!st.pics[id]) continue;
          const pic = st.pics[id], from = pic.x;
          Object.assign(pic, place, { dur: +p[10] || 0 });
          if (from >= SCENE_POPUP_X && from - pic.x >= SCENE_POPUP_SLIDE && pic.dur > 0) pic.popup = true;
          moved = true;
        }
        if (!moved) break;
        changed = picsMoved = true;
        if (p[11]) frame(+p[10] || 0);
        break;
      }
      case 233: case 234: st.target = null; break;   // rotate / tint: not shown, but they use the targets up
      case 235:
        for (const id of scenePicTargets(st, p[0])) { sceneErase(st, id); if (st.blank) delete st.blank[id]; }
        changed = picsMoved = true;
        break;
      case 355: {   // Script (+ 655 lines)
        const lines = [String(p[0] ?? '')];
        while (f.i < f.list.length && f.list[f.i].code === 655) lines.push(String(f.list[f.i++].parameters[0] ?? ''));
        if (sceneScript(st, lines.join('\n'))) changed = picsMoved = true;
        break;
      }
      case 357: {   // MZ plugin command that shows / erases a picture by file name
        const adv = sceneAdvancedPictures(st, p);
        if (adv) { changed = picsMoved = true; if (adv.wait) frame(adv.wait); break; }
        if (p[0] === 'EventCommandByCode' && p[3] && String(p[3].code) === '356') {   // an MV plugin command sent from MZ
          let text = '';
          try { text = String(JSON.parse(p[3].parameters)[0]); } catch {}
          if (sceneSpineCommand(st, text)) changed = picsMoved = true;
          break;
        }
        if (typeof listAudioConfigOf === 'function' && listAudioConfigOf() &&
            listAudioCommand(listAudioConfigOf(), p, st, sounds, anim.length)) changed = true;
        const pp = pluginPicture(cmd);
        if (!pp) break;
        if (pp.show) st.pics[pp.show.id] = Object.assign({ name: pp.show.name, dur: 0, fit: true }, scenePlace([0, '', 0, 0, 0, 0], st));
        else for (const k of Object.keys(st.pics).map(Number)) if (k >= 5000 && (pp.erase === null || k === pp.erase)) delete st.pics[k];
        changed = picsMoved = true;
        break;
      }
      case 356:
        if (sceneRowsCommand(st, p[0])) break;
        if (sceneTachieCommand(st, p[0])) { if (st.tachie) changed = picsMoved = true; break; }
        if (st.popup && popupCommand(st.popup, p[0], id => st.vars[id])) break;
        if (sceneSpineCommand(st, p[0])) changed = picsMoved = true;
        else if (st.ll && /^LL_StandingPictureMV\s+processChar\s/i.test(String(p[0]).trim())) {
          llApply(st.ll, String(p[0]).trim().replace(/^\S+\s+\S+\s+/, ''), n => st.vars[n], true);
          changed = picsMoved = true;
        } else if (st.skit && skitIsCommand(p[0])) {
          skitCommand(st.skit, skitConfigOf(), String(p[0]).trim().split(/\s+/).slice(1));
          changed = picsMoved = true;
        } else { if (/^Live2d/i.test(String(p[0]).trim())) st.live2d = true; scenePluginCommand(st, p[0]); }
        break;
      case 129: {   // Change Party Member: [actorId, 0 add / 1 remove, initialize]
        const party = sceneParty(st).filter(id => id !== p[0]);
        if (p[1] === 0) party.push(p[0]);
        st.party = party;
        break;
      }
      case 313: case 318:   // Change State / Skill: [0 fixed / 1 variable, actorId, 0 add / 1 remove, id]
        if (p[0] === 0 && p[1] > 0) st.sw[(cmd.code === 313 ? 'state:' : 'skill:') + p[1] + ':' + p[3]] = p[2] === 0;
        break;
      case 319: {   // Change Equipment: [actorId, equipment type, item id]; type n is slot n-1
        const a = sceneActorEdit(st, p[0]);
        if (a && p[1] > 0) a.equips[p[1] - 1] = p[2];
        break;
      }
      case 320: { const a = sceneActorEdit(st, p[0]); if (a) a.name = String(p[1] ?? ''); break; }   // Change Name
      case 230: frame(+p[0] || 0); break;
      case 241: st.bgm = sceneAudio(p[0]); break;
      case 242: st.bgm = null; break;
      case 243: st.savedBgm = st.bgm; break;
      case 244: st.bgm = st.savedBgm; break;
      case 245: st.bgs = sceneAudio(p[0]); break;
      case 246: st.bgs = null; break;
      case 249: case 250: {
        const a = sceneAudio(p[0]);
        // 250 with kind 'voice': the TS_ADVsystem @voice / [Name/voice] sound (audio/voice)
        const kind = cmd.code === 249 ? 'me' : p[0] && p[0].kind === 'voice' ? 'voice' : 'se';
        if (a) { sounds.push(Object.assign({ kind, at: anim.length }, a)); changed = true; }
        break;
      }
      case 251: sounds.push({ kind: 'se', stop: true, at: anim.length }); break;   // Stop SE
    }
  }
  // After the last message: a closing picture or sound still gets its own step.
  return changed ? step(null, null) : null;
}

// Pictures marked as popups (see sceneNext) that a message has already shown go away.
function sceneDropPopups(st) {
  for (const id in st.pics) if (st.pics[id].shown) delete st.pics[id];
}

function sceneRun(st, getCommon) {
  const steps = [];
  let s;
  while (steps.length < SCENE_MAX_STEPS && (s = sceneNext(st, getCommon))) steps.push(s);
  return steps;
}

function sceneTimeline(list, getCommon, ctx) {
  return sceneRun(sceneState(list, ctx), getCommon);
}

/* ── Play from here ──
   The inspector's "Play from here" starts the player at one command of the list (a node of
   the graph). The run goes the way that leads there: each Conditional Branch and Show
   Choices around it takes the branch holding it, so the pictures, music and values built
   up on the way are those of that path. The steps before it stay (the viewer can go back);
   the player opens on the first step at or after the command. A command the run still does
   not reach (a "When Cancel" branch, behind a jump) opens on the next step that is. */
function sceneForcePath(list, at) {
  const force = {};
  let level = list[at] ? list[at].indent || 0 : 0;
  for (let j = at - 1; j >= 0 && level > 0; j--) {
    const c = list[j], ind = c.indent || 0;
    if (ind !== level - 1) continue;   // a command of a deeper branch beside the way
    let opener = j, value = true;      // a command right inside a Conditional Branch: its true side
    if (c.code === 402 || c.code === 403 || c.code === 411) {
      const want = c.code === 411 ? 111 : 102;
      value = c.code === 402 ? (c.parameters || [])[0] : c.code === 411 ? false : undefined;
      while (opener > 0 && !(list[opener].code === want && (list[opener].indent || 0) === ind)) opener--;
      j = opener;
    }
    const code = list[opener].code;
    if ((code === 111 || code === 102) && value !== undefined) force[opener] = value;
    level = ind;
  }
  return force;
}

// The timeline of sceneTimeline, going the way to list[at]; start: the step to open on.
function sceneTimelineFrom(list, getCommon, ctx, at) {
  const st = sceneState(list, ctx), main = st.frames[0];
  main.force = sceneForcePath(list, at);
  const steps = [];
  let start = -1, s;
  while (steps.length < SCENE_MAX_STEPS && (s = sceneNext(st, getCommon))) {
    steps.push(s);
    if (start < 0 && (st.frames[0] !== main || main.i > at)) start = steps.length - 1;
  }
  return { steps, start: Math.max(0, start) };
}

// The viewer picked choice k at step i: the timeline from there follows that branch.
function sceneChoose(steps, i, k, getCommon) {
  const step = steps[i], c = step.choices;
  if (!c || k < 0 || k >= c.items.length) return steps;
  const st = cloneSceneState(step.state);
  st.look = { left: SCENE_LOOKAHEAD_BUDGET };
  st.frames[c.frame].branch[c.indent] = k;
  const picked = Object.assign({}, step, { choices: Object.assign({}, c, { chosen: k }) });
  return steps.slice(0, i).concat([picked], sceneRun(st, getCommon));
}
