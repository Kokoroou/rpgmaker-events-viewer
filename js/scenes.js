/* ── Scenes: command lists that show pictures with dialogue ──
   Found by CONTENT, not by name: a common event or an event page with at least
   SCENE_MIN_PICTURES "Show Picture" (231) and SCENE_MIN_MESSAGES messages (101 / 105)
   is a scene the player (player.js) can preview; in a Saba_Tachie game, so are messages
   staged with its commands (tachieStages). Listed in the sidebar's "Scenes"
   section and first in the event picker. Wrappers that only call a common event
   are not scenes themselves: the common event is. */
const SCENE_MIN_PICTURES = 2;
const SCENE_MIN_MESSAGES = 3;

/* MZ plugin commands (357: [plugin, command, text, args]) that show or erase a picture
   by file name, whatever the plugin is called: a command "DisplayPic" / "ShowPic…" with
   a `picname` argument, and "ErasePic" / "EracePic" (optionally with a `pictype`). The
   picture goes to its own slot per type (event-like types share one), above the
   numbers Show Picture uses. Returns { show: {name, id} } / { erase: id | null } / null. */
function pluginPicture(cmd) {
  if (!cmd || cmd.code !== 357) return null;
  const p = cmd.parameters || [], name = String(p[1] || ''), args = p[3] || {};
  const type = String(args.pictype || '').toUpperCase();
  const id = 5000 + (/^(|EVENT|EROEVENT|ANIME|EVENT_MINI)$/.test(type) ? 0 : 1 + [...type].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 9);
  if (/^(display|show)pic/i.test(name) && typeof args.picname === 'string' && args.picname) return { show: { name: args.picname, id } };
  if (/^(erase|erace)pic/i.test(name)) return { erase: args.pictype ? id : null };
  return null;
}

/* js/plugins.js text → the common events Triacontane's MenuCommonEvent runs inside a menu
   screen (its parameter lists { SceneName, CommonEventId }; those bound to the map or the
   battle are left out). They draw that screen with pictures: the scene player must not
   take one for a base layer (sceneBaseLayer). */
function menuCommonIds(text) {
  let list;
  try { list = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); } catch { return []; }
  const pl = Array.isArray(list) && list.find(p => p && p.name === 'MenuCommonEvent' && p.status);
  const ids = new Set();
  const walk = v => {
    if (typeof v === 'string') { if (/^\s*[[{]/.test(v)) { try { walk(JSON.parse(v)); } catch {} } return; }
    if (!v || typeof v !== 'object') return;
    if (+v.CommonEventId > 0 && !/^Scene_(Map|Battle)$/.test(v.SceneName)) ids.add(+v.CommonEventId);
    Object.values(v).forEach(walk);
  };
  if (pl) walk(pl.parameters);
  return [...ids];
}

/* ── Saba_Tachie: visual-novel conversations without Show Picture ──
   The plugin draws its stand pictures and the speaker's name from plugin commands
   ("Tachie showLeft 2 …", "Tachie showName …", also "立ち絵 …"), often through a common
   event per speaker. A game with it enabled (S.tachie, from js/plugins.js) stages its
   talk that way: messages with such a command are a scene (isSceneList). */
const TACHIE_PORTRAIT = /^show(left|right|center|main)$/i;

function tachieEnabled(text) { return /"name":\s*"Saba_Tachie",\s*"status":\s*true/.test(text); }

// A plugin command (356) text → { sub, rest } of a Tachie command, or null.
function tachieCommand(text) {
  const a = String(text || '').trim().split(/\s+/);
  return a[0] === 'Tachie' || a[0] === '立ち絵' ? { sub: a[1] || '', rest: a.slice(2).join(' ') } : null;
}

const TACHIE_CACHE = new WeakMap();   // S.commonEvents → ids of the events that show a stand picture
function tachiePortraitCommons() {
  let ids = TACHIE_CACHE.get(S.commonEvents);
  if (!ids) {
    ids = new Set(S.commonEvents.filter(ev => (ev.list || []).some(c => {
      const t = c.code === 356 && tachieCommand(c.parameters[0]);
      return t && TACHIE_PORTRAIT.test(t.sub);
    })).map(ev => ev.id));
    TACHIE_CACHE.set(S.commonEvents, ids);
  }
  return ids;
}

// A command that stages a Tachie conversation: shows a stand picture (itself or through
// the common event it calls) or names the speaker.
function tachieStages(cmd) {
  if (cmd.code === 117) return tachiePortraitCommons().has((cmd.parameters || [])[0]);
  const t = cmd.code === 356 && tachieCommand(cmd.parameters[0]);
  return !!t && (TACHIE_PORTRAIT.test(t.sub) || t.sub === 'showName' && !!t.rest);
}

/* js/plugins.js text → the lines of the message window: YEP_MessageCore's "Default
   Rows" when it is enabled, else 0 (the engine's own). A longer message is shown in
   pages, in the game and in the player (scenePages). */
function messageRows(text) {
  const m = /"name":\s*"YEP_MessageCore",\s*"status":\s*true[^}]*?"Default Rows":\s*"(\d+)"/.exec(text);
  return m ? +m[1] : 0;
}

// data/Troops.json text → per troop the command lists of its battle event pages (for
// the battle mode switches, sceneBattleModes), or null.
function troopLists(text) {
  let troops;
  try { troops = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { return null; }
  if (!Array.isArray(troops)) return null;
  return troops.filter(t => t && Array.isArray(t.pages)).map(t => t.pages.map(p => (p && p.list) || []));
}

function sceneStats(list) {
  let pictures = 0, messages = 0, sounds = 0, staged = 0;
  const tachie = typeof S !== 'undefined' && S.tachie;
  for (const cmd of list || []) {
    if (tachie && tachieStages(cmd)) staged++;
    if (cmd.code === 231) pictures++;
    else if (cmd.code === 357) { const pp = pluginPicture(cmd); if (pp && pp.show) pictures++; }
    else if (cmd.code === 356 && /^(スキット|skit)\s+(表示|出現|show|フェードイン|fadein|スライドイン|slidein|ムーブイン|movein)\s/i.test(String(cmd.parameters[0] || '').trim())) pictures++;
    else if (cmd.code === 401 && typeof S !== 'undefined' && S.ll) pictures += (String((cmd.parameters || [])[0]).match(/\\F{1,4}\[[^\]]+\]/gi) || []).length;   // LL_StandingPictureMV
    else if (cmd.code === 101 || cmd.code === 105) messages++;
    else if (cmd.code === 241 || cmd.code === 245 || cmd.code === 249 || cmd.code === 250) sounds++;
  }
  return Object.assign({ pictures, messages, sounds }, staged ? { staged } : null);
}

function isSceneList(list) {
  const s = sceneStats(list);
  return (s.pictures >= SCENE_MIN_PICTURES || !!s.staged) && s.messages >= SCENE_MIN_MESSAGES;
}

// Common events first (where most games keep their scenes), then event pages of the
// maps read so far, by map id. Each entry carries what openScene() needs.
function findScenes() {
  const out = [];
  for (const cev of S.commonEvents) {
    if (!isSceneList(cev.list)) continue;
    out.push({ kind: 'common', evId: cev.id, page: 0, name: cev.name, where: 'Common', stats: sceneStats(cev.list), list: cev.list });
  }
  for (const mapId of [...S.maps.keys()].sort((a, b) => a - b)) {
    const data = S.maps.get(mapId);
    for (const ev of data.events) {
      ev.pages.forEach((page, pi) => {
        if (!isSceneList(page.list)) return;
        const name = ev.pages.length > 1 ? `${ev.name} · p${pi + 1}` : ev.name;
        out.push({ kind: 'map', mapId, evId: ev.id, page: pi, name, where: data.mapName, stats: sceneStats(page.list), list: page.list });
      });
    }
  }
  // TS_ADVsystem scenarios (adv.js): files of the game's scenario/ folder, already decoded
  // and turned into command lists; their names are the scenario ids.
  for (const sc of (typeof S !== 'undefined' && S.advScenes) || []) {
    out.push({ kind: 'adv', advId: sc.id, page: 0, name: sc.name, where: 'Scenario',
      title: sc.name, sub: 'Scenario', stats: sc.stats || sceneStats(sc.list), list: sc.list });
  }
  return out;
}
