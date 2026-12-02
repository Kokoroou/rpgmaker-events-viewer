/* ── Sounds named by an id in a list file ─────────────────
   The SH_PlayBGMMZ / SH_PlayBGSMZ / SH_PlaySEMZ / SH_PlayMEMZ plugins (MZ): the events
   hold plugin commands with an id, and data/BgmList.json, SeList.json … (loaded by
   UniqueDataLoader) give the file it means. Without them such a game is silent in the
   player. No DOM; tested in node. */

// UniqueDataLoader's property → the data/ file, unless its settings say otherwise.
const LA_LISTS = { bgmlist: 'BgmList', bgslist: 'BgsList', bgvlist: 'BgvList', selist: 'SeList', talklist: 'TalkList', melist: 'MeList' };
const LA_EVENT_LINE = 2;   // ParallelBgs lines: 1 is the ordinary BGS,
const LA_VOICE_LINE = 5;   // 2 the event BGS, 5 the looping voice

// js/plugins.js → the plugins' settings, or null without them.
function listAudioConfig(text) {
  try {
    const list = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
    const on = name => list.find(p => p && p.name === name && p.status);
    const params = name => (on(name) || {}).parameters || {};
    if (!['SH_PlayBGMMZ', 'SH_PlayBGSMZ', 'SH_PlaySEMZ', 'SH_PlayMEMZ'].some(on)) return null;
    const files = Object.assign({}, LA_LISTS);
    try {
      for (const s of JSON.parse(params('UniqueDataLoader').UniqueDataList)) {
        const e = JSON.parse(s);
        if (e.PropertyName in files) files[e.PropertyName] = String(e.JsonFileName);
      }
    } catch {}
    return {
      bgm: params('SH_PlayBGMMZ'), bgs: params('SH_PlayBGSMZ'), se: params('SH_PlaySEMZ'), me: params('SH_PlayMEMZ'),
      files, lists: {},
    };
  } catch { return null; }
}

// Reads the list files into cfg.lists; read(path) → Promise of the text, or null.
function listAudioLoad(cfg, read) {
  return Promise.all(Object.entries(cfg.files).map(([key, file]) => read(`data/${file}.json`).then(t => {
    try { if (t) cfg.lists[key] = JSON.parse(t.replace(/^﻿/, '')); } catch {}
  })));
}

function listAudioConfigOf() { return typeof S !== 'undefined' && S.listAudio || null; }

// The list's entry for an id, undefined without one.
function laEntry(cfg, key, id) {
  const list = cfg.lists[key];
  return list && Object.prototype.hasOwnProperty.call(list, id) ? list[id] : undefined;
}

// A file with a command's volume ("default": the plugin's setting, "variable": the
// variable's value) → what sceneAudio() gives, or null without a file.
function laSound(name, args, vars, def, variable) {
  if (typeof name !== 'string' || !name) return null;
  let v = args.volume;
  if (v === 'variable') v = typeof vars[variable] === 'number' ? vars[variable] : def;
  else if (v === 'default' || v == null || v === '') v = def;
  v = Number.isFinite(+v) ? Math.max(0, Math.min(100, +v)) : 90;
  return { name, volume: v, pitch: +args.pitch || 100 };
}

// A BGS on one of the extra lines (null stops it). A new object: scene states share it.
function laLine(st, line, sound) {
  const lines = Object.assign({}, st.lines);
  if (sound) lines[line] = sound;
  else delete lines[line];
  st.lines = lines;
}

// A Plugin Command (357) of these plugins changes the scene state's music (st.bgm,
// st.bgs, st.lines) or adds a one-shot to `sounds` (at: its animation frame).
// → true when a one-shot was added. The voice switches count as on unless the save or
// the scene turned them off (the game's settings start them on).
function listAudioCommand(cfg, p, st, sounds, at) {
  const plugin = String(p[0] || ''), cmd = String(p[1] || ''), a = p[3] || {};
  const off = n => +n > 0 && st.sw[+n] === false;
  const once = (kind, sound, more) => {
    if (sound) sounds.push(Object.assign({ kind, at }, sound, more));
    return !!sound;
  };
  if (plugin === 'SH_PlayBGMMZ' && cmd === 'PlayBGM') {
    const id = String(a.bgmid), c = cfg.bgm;
    // "map" (the map's own music, which the player does not know) ends the scene's.
    if (id !== '-1') st.bgm = laSound(laEntry(cfg, 'bgmlist', id), a, st.vars, c.defvolume, c.varvolume);
  } else if (plugin === 'SH_PlayBGSMZ') {
    const c = cfg.bgs, bgs = (id, def) => laSound(laEntry(cfg, 'bgslist', String(id)), a, st.vars, def, c.varvolume);
    if (cmd === 'StopEventBGS') laLine(st, LA_EVENT_LINE, null);
    else if (cmd === 'StopBGV') laLine(st, LA_VOICE_LINE, null);
    else if (cmd === 'PlayBGS' && String(a.bgsid) !== '-1') st.bgs = bgs(a.bgsid, c.defvolume);
    else if (cmd === 'PlayEventBGS' && String(a.bgsid) !== '-1') laLine(st, LA_EVENT_LINE, bgs(a.bgsid, c.defevevolume));
    else if (cmd === 'PlayBGV' && !off(c.bgvswitch)) {
      const e = laEntry(cfg, 'bgvlist', String(a.bgvid));
      const sound = e && laSound(e.File, a, st.vars, c.defbgvvolume, c.varvolume);
      if (!sound) return false;
      const loop = e.noLoopFlag !== 'on';
      laLine(st, LA_VOICE_LINE, loop ? sound : null);
      // A voice that does not loop plays once, from the BGS folder, replacing the last.
      if (!loop) return once('voice', sound, { dir: 'bgs' });
    }
  } else if (plugin === 'SH_PlaySEMZ' && (cmd === 'PlaySE' || cmd === 'PlayVoice')) {
    const voice = cmd === 'PlayVoice', c = cfg.se;
    if (String(a.seid) === '-1' || (voice && off(c.voiceswitch))) return false;
    return once('se', laSound(laEntry(cfg, voice ? 'talklist' : 'selist', String(a.seid)), a, st.vars, c.defvolume, c.varvolume));
  } else if (plugin === 'SH_PlayMEMZ' && cmd === 'PlayME') {
    const me = cfg.lists.melist, i = me && Array.isArray(me.Id) ? me.Id.indexOf(String(a.meid)) : -1;
    if (i < 0 || !me.File) return false;
    return once('me', laSound(me.File[i], a, st.vars, cfg.me.defvolume, cfg.me.varvolume));
  }
  return false;
}
