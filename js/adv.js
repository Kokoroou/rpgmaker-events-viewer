/* ── TS_ADVsystem scenarios (no DOM, tested in node) ──
   Games with the TS_ADVsystem MV plugin keep their scenes in scenario/ files: one
   dialogue line or @macro per line (text lines with [Speaker:] and \n, @bs / @bg / @ev /
   @move_f pictures, @bgm / @bgs / @se / @me / @voice sound, @select choices, @if
   conditions, labels, @wait, @fade …). With TS_Decode enabled (Decode=true, Key=255 by
   default) the files are XORed per character and named .sl; without it they are .txt.
   advParse() decodes nothing itself (advDecode does) and turns a script into the command
   list the scene player already runs (scene-script.js): messages (101/401), pictures
   (231/232/235, placed from the stage centre with `center: true`), sound (241/245/249/250),
   waits (230), fades (221/222), choices (102/402/119/404), conditions (111/411/412),
   labels (118), jumps (119), switch/variable changes (121/122) and exit (115). Macros that
   only move map sprites, flash, shake or draw balloons are skipped; an unknown or
   unreadable macro never throws. */

const ADV_SCENE_MIN_MESSAGES = 1;     // a scenario with at least one message is a scene
const ADV_FILE_EXT = /\.(sl|txt)$/i;
const ADV_BS_BASE = 10;               // picture number stride of the stand layers
const ADV_LAYER = { BODY: 2, OP: 4, DEFAULT: 5, OP2: 6 };
const ADV_BG_ID = 1;                  // the plugin's background picture
const ADV_EV_LAYER = 1;               // the plugin's EV layer (shares base 1)
const ADV_EV2_LAYER = 7;              // the plugin's cut-in layer
const ADV_BS_MAX = 6;                 // base ids 1..6
const ADV_BS_MOVE = 50;               // px of the slide-in / slide-out shortcuts

// js/plugins.js text → { decode, key, ext, screen } when TS_ADVsystem is enabled, else null.
function advConfig(text) {
  if (!text) return null;
  let list;
  try { list = JSON.parse(String(text).slice(String(text).indexOf('['), String(text).lastIndexOf(']') + 1)); }
  catch { return null; }
  if (!Array.isArray(list)) return null;
  const on = name => list.find(p => p && p.name === name && p.status);
  if (!on('TS_ADVsystem')) return null;
  let decode = false, key = 255;
  const dec = on('TS_Decode');
  if (dec) {
    const p = dec.parameters || {};
    decode = /^(true|1|on)$/i.test(String(p.Decode == null ? 'false' : p.Decode).trim());
    const k = parseInt(p.Key == null ? '255' : p.Key, 10);
    if (!isNaN(k)) key = k;
  }
  const screen = typeof screenFromPlugins === 'function' ? screenFromPlugins(text) : null;
  return { decode, key, ext: decode ? '.sl' : '.txt', screen: screen || null };
}

// TS_Decode's fileLoad: every UTF-16 code unit XORed with the Key parameter.
function advDecode(text, key) {
  const k = key == null ? 255 : key;
  const out = [];
  const s = String(text == null ? '' : text);
  for (let i = 0; i < s.length; i++) out.push(String.fromCharCode(s.charCodeAt(i) ^ k));
  return out.join('');
}

async function advFileText(file) {
  if (!file) return '';
  if (typeof file.text === 'function') return file.text();
  if (typeof file.arrayBuffer === 'function') return new TextDecoder().decode(await file.arrayBuffer());
  return '';
}

// The plugin source (when the game root has it) names the default body layer suffix
// (DEFAULT_NAME.BODY) the plugin uses when a @bs line does not name one.
async function advPluginDefaults(roots) {
  for (const root of roots || []) {
    try {
      const dir = await root.list('js/plugins');
      const e = dir && dir.get('ts_advsystem.js');
      if (!e || e.isDir) continue;
      const src = await advFileText(await root.file(e));
      const m = /DEFAULT_NAME\s*=\s*\{([^}]*)\}/.exec(src || '');
      const b = m && /BODY\s*:\s*["']([^"']*)["']/.exec(m[1]);
      if (b) return { body: b[1] };
    } catch {}
  }
  return {};
}

async function advListDir(root, folder, depth) {
  let dir;
  try { dir = await root.list(folder); } catch { return []; }
  if (!dir) return [];
  const out = [];
  for (const e of dir.values()) {
    if (!e || !e.name || e.name === '.' || e.name === '..') continue;
    if (e.isDir) {
      if (depth > 0) out.push(...await advListDir(root, folder + '/' + e.name, depth - 1));
      continue;
    }
    out.push({ rel: folder + '/' + e.name, name: e.name, entry: e });
  }
  return out;
}

function advCompare(a, b) {
  try { return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); }
  catch { return a < b ? -1 : a > b ? 1 : 0; }
}

// Scenario files from the given game roots (the media root first, then the folder above
// it): the extension TS_Decode asks for (or the other one when only that exists), the
// first root winning for a name both have. Each entry is lazy (root + directory entry).
async function advScenarioFiles(roots, cfg) {
  const found = [];
  for (const root of roots || []) {
    if (!root || typeof root.list !== 'function') continue;
    for (const f of await advListDir(root, 'scenario', 2)) {
      if (ADV_FILE_EXT.test(f.name)) found.push(Object.assign({ root }, f));
    }
  }
  const want = String((cfg && cfg.ext) || '.sl').toLowerCase();
  const preferred = found.filter(f => f.name.toLowerCase().endsWith(want));
  const pick = preferred.length ? preferred : found;
  const seen = new Set(), out = [];
  for (const f of pick) {
    const key = f.rel.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const id = f.rel.replace(/^scenario\//i, '').replace(ADV_FILE_EXT, '');
    out.push({ id, name: id, root: f.root, entry: f.entry, rel: f.rel });
  }
  out.sort((a, b) => advCompare(a.id, b.id));
  return out;
}

function advRawStats(list) {
  let messages = 0, pictures = 0, sounds = 0;
  for (const c of list || []) {
    if (c.code === 101 || c.code === 105) messages++;
    else if (c.code === 231) pictures++;
    else if (c.code === 241 || c.code === 245 || c.code === 249 || c.code === 250) sounds++;
  }
  return { messages, pictures, sounds };
}

// Reads and parses every scenario of the open game, in small batches (a batch yields to
// the page). opts.cancelled(): stop when another game was opened meanwhile. Returns the
// scenes with at least one message: { id, name, list, stats }.
async function advLoadScenarios(roots, cfg, opts) {
  opts = opts || {};
  const alive = () => !opts.cancelled || !opts.cancelled();
  const defaults = opts.defaults || await advPluginDefaults(roots);
  const files = await advScenarioFiles(roots, cfg);
  const out = [];
  const batch = 8;
  for (let i = 0; i < files.length; i += batch) {
    if (!alive()) return out;
    const part = await Promise.all(files.slice(i, i + batch).map(async f => {
      try {
        const raw = (await advFileText(await f.root.file(f.entry))).replace(/^﻿/, '');
        const text = cfg && cfg.decode ? advDecode(raw, cfg.key) : raw;
        const list = advParse(text, cfg, defaults);
        const stats = typeof sceneStats === 'function' ? sceneStats(list) : advRawStats(list);
        if (stats.messages < ADV_SCENE_MIN_MESSAGES) return null;
        return { id: f.id, name: f.name, list, stats };
      } catch { return null; }
    }));
    for (const sc of part) if (sc) out.push(sc);
    if (opts.onBatch) opts.onBatch(out.slice());
    if (i + batch < files.length) await new Promise(r => setTimeout(r, 0));
  }
  return out;
}

// The plugin's makeArg(): tokens separated by an ASCII space, split on the first '='.
function advArgMap(rest) {
  const out = {};
  for (const tok of String(rest == null ? '' : rest).trim().split(' ')) {
    if (!tok) continue;
    const eq = tok.indexOf('=');
    if (eq < 0) out[tok] = '';
    else out[tok.slice(0, eq)] = tok.slice(eq + 1);
  }
  return out;
}

function advMacroParts(macro) {
  const s = String(macro || '').trim();
  const i = s.indexOf(' ');
  return i < 0 ? { name: s, args: {} } : { name: s.slice(0, i), args: advArgMap(s.slice(i + 1)) };
}

function advNum(v, def) { const n = Number(v); return isFinite(n) ? n : def; }
function advFrames(ms) { return Math.max(0, Math.floor(60 * advNum(ms, 0) / 1000)); }

// The plugin's macroChange() expansions.
function advExpand(macro) {
  const { name, args } = advMacroParts(macro);
  if (name === '@fin') {
    const out = ['@se', '@bgs', '@bgv', '@flash t=300 wt=1', '@flash t=300 wt=1', '@flash t=1000'];
    if (args.bg) out.push('@ev f=' + args.bg + (args.v ? ' v=' + args.v : ''));
    if (args.se) out.push('@se f=' + args.se);
    return out;
  }
  if (name === '@bgf') {
    const out = ['@flash t=' + (args.t != null ? args.t : 1000)];
    if (args.bg) out.push('@ev f=' + args.bg + (args.v ? ' v=' + args.v : ''));
    return out;
  }
  if (name === '@rps_ex') return ['@fadeout', '@se', '@bgs', '@bgv', '@bgm', '@bs', '@ev', '@wait t=1000', '@fadein'];
  if (name === '@rps') return ['@se', '@bgs', '@bgv', '@bgm', '@bs', '@ev', '@wait t=1000'];
  return [macro];
}

function advSplitArgs(s) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out;
}

// Scenario text → command list (see the header). cfg.screen is the game's screen size
// (the BS_L / BS_R slide shortcuts use a quarter of its width).
function advParse(text, cfg, defaults) {
  cfg = cfg || {};
  const list = [];
  const emit = (code, indent, parameters) => list.push({ code, indent: indent || 0, parameters: parameters || [] });
  const screen = cfg.screen || (typeof SCREEN_MV !== 'undefined' ? SCREEN_MV : { width: 816, height: 624 });
  const ctx = { winBack: 0, winPos: 2, bodyDefault: (defaults && defaults.body) || '',
    bs: new Map(), bgName: '', ev: false, evName: '', ev2: false, ev2Name: '' };

  const layerId = (base, layer) => base * ADV_BS_BASE + layer;
  const layerIds = base => [ADV_LAYER.BODY, ADV_LAYER.OP, ADV_LAYER.DEFAULT, ADV_LAYER.OP2].map(l => layerId(base, l));
  const showPic = (id, name, x, y, opacity, ind) => emit(231, ind, [id, name, 1, 0, x, y, 100, 100, opacity, 0, 'center']);
  const movePic = (id, x, y, sx, sy, opacity, dur, ind) =>
    emit(232, ind, [id, 0, 1, 0, x, y, sx, sy, opacity, 0, dur, 0, 'center']);
  // Moves all layers of a profile together; one wait after them (the plugin waits once).
  const moveLayers = (e, x, y, sx, sy, opacity, dur, wait, ind) => {
    for (const l of Object.keys(e.layers)) movePic(layerId(e.base, ADV_LAYER[l]), x, y, sx, sy, opacity, dur, ind);
    if (wait && dur > 0) emit(230, ind, [dur]);
    e.x = x; e.y = y;
  };
  const eraseIds = (ids, ind) => { for (const id of ids) emit(235, ind, [id]); };

  function findKey(key) {
    for (const e of ctx.bs.values()) if (e.key === key) return e;
    return null;
  }
  function allocateBase() {
    for (let b = 1; b <= ADV_BS_MAX; b++) if (!ctx.bs.has(b)) return b;
    return 1;
  }
  // findPicture(name): picture names containing the name (or base+'@' when it has '@'),
  // the highest picture number winning.
  function findPic(q) {
    const s = String(q == null ? '' : q);
    if (!s) return null;
    const needle = s.indexOf('@') !== -1 ? s.split('@')[0] + '@' : s;
    let best = null;
    for (const e of ctx.bs.values()) {
      const hit = e.key === needle || e.baseName === needle || Object.values(e.layers).some(n => n.indexOf(needle) !== -1);
      if (hit && (!best || e.base > best.base)) best = e;
    }
    return best;
  }
  function clearAll(ind) {
    eraseIds([ADV_BG_ID], ind);
    ctx.bgName = '';
    for (const b of [...ctx.bs.keys()]) { eraseIds(layerIds(b), ind); ctx.bs.delete(b); }
    if (ctx.ev) { eraseIds(layerIds(ADV_EV_LAYER), ind); ctx.bs.delete(ADV_EV_LAYER); ctx.ev = false; ctx.evName = ''; }
  }
  function removeByName(name, ind) {
    const key = String(name || '');
    if (!key) return;
    for (const b of [...ctx.bs.keys()]) {
      const e = ctx.bs.get(b);
      const hit = e.key === key || Object.values(e.layers).some(n => n.indexOf(key) !== -1);
      if (hit) { eraseIds(layerIds(e.base), ind); ctx.bs.delete(e.base); }
    }
    if (ctx.ev && ctx.evName.indexOf(key) !== -1) {
      eraseIds(layerIds(ADV_EV_LAYER), ind); ctx.bs.delete(ADV_EV_LAYER);
      ctx.ev = false; ctx.evName = '';
    }
    if (ctx.ev2 && ctx.ev2Name.indexOf(key) !== -1) {
      eraseIds(layerIds(ADV_EV2_LAYER), ind);
      ctx.ev2 = false; ctx.ev2Name = '';
    }
  }

  // Shows a @bs / @move_f profile at (x, y) with the given opacity: the expression
  // (DEFAULT), the body (BODY) and the option layers (OP / OP2), numbered like the
  // plugin's layers so they stack in the same order. face=0 shows the single picture.
  function profileShow(a, f, face0, x, y, opacity, ind) {
    const baseName = String(f).split('@')[0];
    const key = baseName + (face0 ? '' : '@');
    const entry = findKey(key);
    const base = entry ? entry.base : allocateBase();
    let body = a.body;
    if (body == null || body === '') body = entry ? entry.body : '';
    if (!body) body = ctx.bodyDefault;
    body = body == null ? '' : String(body);
    const desired = new Map();
    desired.set('DEFAULT', String(f));
    if (!face0) {
      if (body && !/^(-1|no|none|null)$/i.test(body)) desired.set('BODY', baseName + '_' + body);
      for (const [k, l] of [['op', 'OP'], ['op2', 'OP2']]) {
        const v = a[k];
        if (v && !/^(no|none|null|-1)$/i.test(String(v))) desired.set(l, baseName + '_' + v);
      }
    } else if (entry) {
      for (const l of ['BODY', 'OP', 'OP2']) if (entry.layers[l]) desired.set(l, entry.layers[l]);
    }
    const old = entry ? entry.layers : {};
    for (const l of Object.keys(old)) if (!desired.has(l)) emit(235, ind, [layerId(base, ADV_LAYER[l])]);
    for (const [l, nm] of desired) showPic(layerId(base, ADV_LAYER[l]), nm, x, y, opacity, ind);
    const layers = {};
    for (const [l, nm] of desired) layers[l] = nm;
    const out = { base, key, baseName, x, y, body, layers };
    ctx.bs.set(base, out);
    return out;
  }

  function handleText(raw) {
    let line = String(raw).trim();
    if (!line) return;
    let voice = '';
    if (line.indexOf('/') !== -1 && line.indexOf('[') !== -1 && line.indexOf(']') !== -1) {
      const slash = line.indexOf('/'), close = line.indexOf(']');
      if (slash < close) {
        voice = line.slice(slash + 1, close);
        const seg = line.split(']')[0];
        line = line.replace(seg, seg.split('/')[0]);
      }
    }
    if (voice) emit(250, 0, [{ name: voice, volume: 90, pitch: 100, kind: 'voice' }]);
    let speaker = '', body = line;
    let m = body.match(/^\[([^\[\]\n]{1,40})[:：]\](.*)$/);
    if (m) { speaker = m[1]; body = m[2]; }
    else if ((m = body.match(/^\[([^\[\]\n]{1,40})\][ \t　]+(\S.*)$/))) {
      const nm = m[1];
      if (nm && !/[.!?…。！？,，、:：;；"'“”「」『』()（）<>\\\/]/.test(nm)) { speaker = nm; body = m[2]; }
    }
    body = body.replace(/\\n/g, '\n').replace(/\\r/g, '')
      .replace(/^[ \t　]+|[ \t　]+$/g, '').replace(/\n[ \t　]+/g, '\n');
    if (!body && !speaker) return;
    emit(101, 0, ['', 0, ctx.winBack, ctx.winPos, speaker]);
    emit(401, 0, [body]);
  }

  function doActions(result, ind) {
    if (!result) return;
    const s = String(result);
    const c = s.indexOf(':');
    if (c < 0) return;
    const kind = s.slice(0, c), body = s.slice(c + 1);
    if (kind === 'jump') {
      if (body) emit(119, ind, [body.replace(/^\*/, '')]);
    } else if (kind === 'calc') {
      const lines = [];
      for (const part of advSplitArgs(body)) {
        const replaced = part.replace(/set_s\(/g, '$gameSwitches.setValue(')
          .replace(/set_v\(/g, '$gameVariables.setValue(')
          .replace(/(^|[^A-Za-z0-9_$])s\(/g, '$1$gameSwitches.value(')
          .replace(/(^|[^A-Za-z0-9_$])v\(/g, '$1$gameVariables.value(');
        if (/^\$game(?:Switches|Variables)\.setValue\(/.test(replaced)) lines.push(replaced);
      }
      if (lines.length) emit(355, ind, [lines.join('; ')]);
    }
  }

  function handleMacro(macro, ind) {
    const { name, args } = advMacroParts(macro);
    switch (name) {
      case '@bs': {
        if (!args.f) { clearAll(ind); break; }
        const f = String(args.f);
        if (f.endsWith('@')) { removeByName(f, ind); break; }
        const face0 = args.face != null && Number(args.face) === 0;
        const key = f.split('@')[0] + (face0 ? '' : '@');
        const was = findKey(key);
        const x = args.x != null ? advNum(args.x, was ? was.x : 0) : (was ? was.x : 0);
        const y = args.y != null ? advNum(args.y, was ? was.y : 0) : (was ? was.y : 0);
        const opa = args.opa != null ? advNum(args.opa, 255) : 255;
        profileShow(args, f, face0, x, y, opa, ind);
        const t = args.t != null ? advNum(args.t, 250) : 250;
        const fr = advFrames(t);
        if (fr > 0) emit(230, ind, [fr]);
        break;
      }
      case '@bs_del': {
        if (args.f) removeByName(args.f, ind);
        break;
      }
      case '@move': {
        if (!args.f) break;
        const e = findPic(args.f);
        if (!e) break;
        const rel = args.abs === '';
        const x = rel ? e.x + advNum(args.x, 0) : advNum(args.x, e.x);
        const y = rel ? e.y + advNum(args.y, 0) : advNum(args.y, e.y);
        const sx = advNum(args.w, 100), sy = advNum(args.h, 100);
        const opa = advNum(args.opa, 255);
        const dur = advFrames(advNum(args.t, 1000));
        const wait = advNum(args.wt, 0) === 1;
        moveLayers(e, x, y, sx, sy, opa, dur, wait, ind);
        break;
      }
      case '@move_f': {
        if (!args.f) break;
        const f = String(args.f);
        const face0 = args.face != null && Number(args.face) === 0;
        const baseName = f.split('@')[0];
        let type = args.type || 'in';
        let ox = advNum(args.ox, 0), oy = advNum(args.oy, 0), mx = advNum(args.mx, 0), my = advNum(args.my, 0);
        let isNew = advNum(args.new, 0) === 1;
        if (args.in != null && args.in !== '') {
          type = 'in'; isNew = true;
          if (args.in === 'r') { ox = screen.width / 4 + ADV_BS_MOVE; mx = -ADV_BS_MOVE; }
          else if (args.in === 'l') { ox = -screen.width / 4 - ADV_BS_MOVE; mx = ADV_BS_MOVE; }
          else { ox = 0; mx = 0; }
        }
        if (args.out != null && args.out !== '') {
          type = 'out';
          if (args.out === 'r') mx = ADV_BS_MOVE;
          else if (args.out === 'l') mx = -ADV_BS_MOVE;
          else mx = 0;
        }
        const dur = advFrames(advNum(args.t, 500));
        const wait = advNum(args.wt, 1) === 1;
        const opacity = advNum(args.opacity, 255);
        const key = baseName + (face0 ? '' : '@');
        if (type === 'out') {
          const e = findPic(key);
          if (!e) break;
          moveLayers(e, e.x + mx, e.y + my, 100, 100, 0, dur, wait, ind);
          eraseIds(layerIds(e.base), ind);
          ctx.bs.delete(e.base);
        } else if (isNew) {
          const e = profileShow(args, f, face0, ox, oy, type === 'in' ? 0 : 255, ind);
          moveLayers(e, ox + mx, oy + my, 100, 100, opacity, dur, wait, ind);
        } else {
          const e = findPic(key);
          if (!e) break;
          moveLayers(e, e.x + mx, e.y + my, 100, 100, opacity, dur, wait, ind);
        }
        break;
      }
      case '@bg': {
        if (!args.f) { eraseIds([ADV_BG_ID], ind); ctx.bgName = ''; break; }
        const x = advNum(args.x, 0), y = advNum(args.y, 0), op = advNum(args.opacity, 255);
        showPic(ADV_BG_ID, String(args.f), x, y, op, ind);
        ctx.bgName = String(args.f);
        break;
      }
      case '@ev': {
        if (Object.keys(args).length === 0) {
          eraseIds(layerIds(ADV_EV_LAYER), ind); ctx.bs.delete(ADV_EV_LAYER);
          ctx.ev = false; ctx.evName = '';
          break;
        }
        if (!args.f) { clearAll(ind); break; }
        if (advNum(args.del, 0) === 1) { removeByName(args.f, ind); break; }
        const x = advNum(args.x, 0), y = advNum(args.y, 0), op = advNum(args.opacity, 255);
        showPic(layerId(ADV_EV_LAYER, ADV_LAYER.DEFAULT), String(args.f), x, y, op, ind);
        ctx.ev = true; ctx.evName = String(args.f);
        break;
      }
      case '@ev2': {
        if (Object.keys(args).length === 0) {
          eraseIds(layerIds(ADV_EV2_LAYER), ind); ctx.ev2 = false; ctx.ev2Name = '';
          break;
        }
        if (!args.f) { clearAll(ind); break; }
        if (advNum(args.del, 0) === 1) { removeByName(args.f, ind); break; }
        const x = advNum(args.x, 0), y = advNum(args.y, 0), op = advNum(args.opacity, 255);
        showPic(layerId(ADV_EV2_LAYER, ADV_LAYER.DEFAULT), String(args.f), x, y, op, ind);
        ctx.ev2 = true; ctx.ev2Name = String(args.f);
        break;
      }
      case '@voice': {
        if (args.f) emit(250, ind, [{ name: String(args.f), volume: advNum(args.vol, 90), pitch: advNum(args.pitch, 100), kind: 'voice' }]);
        break;
      }
      case '@me': {
        if (args.f) emit(249, ind, [{ name: String(args.f), volume: advNum(args.vol, 90), pitch: advNum(args.pitch, 100) }]);
        break;
      }
      case '@se': {
        if (args.f) emit(250, ind, [{ name: String(args.f), volume: advNum(args.vol, 90), pitch: advNum(args.pitch, 100) }]);
        else emit(251, ind, []);
        break;
      }
      case '@bgm': {
        if (args.f) emit(241, ind, [{ name: String(args.f), volume: advNum(args.vol, 90), pitch: advNum(args.pitch, 100) }]);
        else emit(242, ind, []);
        break;
      }
      case '@bgv': {
        if (args.f) emit(245, ind, [{ name: String(args.f), volume: advNum(args.vol, 90), pitch: advNum(args.pitch, 100) }]);
        else emit(246, ind, []);
        break;
      }
      case '@bgm_save': emit(243, ind, []); break;
      case '@bgm_replay': emit(244, ind, []); break;
      case '@fade': {
        if (args.type === 'in') emit(222, ind, []);
        else if (args.type === 'out') emit(221, ind, []);
        break;
      }
      case '@fadein': emit(222, ind, []); break;
      case '@fadeout': emit(221, ind, []); break;
      case '@wait': {
        const fr = advFrames(advNum(args.t, 0));
        if (fr > 0) emit(230, ind, [fr]);
        break;
      }
      case '@mes_win': {
        if (Object.keys(args).length === 0) { ctx.winBack = 0; ctx.winPos = 2; }
        else {
          if (args.back != null) ctx.winBack = advNum(args.back, ctx.winBack);
          if (args.pos != null) ctx.winPos = advNum(args.pos, ctx.winPos);
        }
        break;
      }
      case '@switches': {
        if (args.id == null || args.val == null) break;
        const r = String(args.id).split('-');
        const start = Number(r[0]), end = Number(r[1] == null ? r[0] : r[1]);
        if (!isFinite(start) || !isFinite(end)) break;
        emit(121, ind, [start, end, Number(args.val) === 1 ? 0 : 1]);
        break;
      }
      case '@variables': {
        if (args.id == null || (args.val == null && args.rand == null)) break;
        const r = String(args.id).split('-');
        const start = Number(r[0]), end = Number(r[1] == null ? r[0] : r[1]);
        const calc = advNum(args.calc, 0), type = advNum(args.type, 0);
        if (!isFinite(start) || !isFinite(end) || type < 0 || type > 2) break;
        let val = type === 2 ? advNum(String(args.rand || '').split('-')[0], 0) : advNum(args.val, 0);
        emit(122, ind, [start, end, calc, type, val]);
        break;
      }
      case '@select': {
        const items = [], targets = [];
        for (const k of ['s1', 's2', 's3', 's4', 's5', 's6']) {
          const raw = args[k];
          if (raw == null || raw === '') continue;
          const slash = raw.indexOf('/');
          let txt = slash < 0 ? raw : raw.slice(0, slash);
          const target = slash < 0 ? '' : raw.slice(slash + 1);
          txt = txt.replace(/\s*if\([^)]*\)/, '').replace(/　/g, ' ');
          if (!txt && !target) continue;
          items.push(txt);
          targets.push(target);
        }
        if (!items.length) break;
        const d = advNum(args.default, 0);
        const def = d >= 1 && d <= items.length ? d - 1 : 0;
        emit(102, ind, [items, advNum(args.cancel, -1), def]);
        targets.forEach((t, i) => {
          emit(402, ind, [i]);
          if (t) emit(119, ind + 1, [String(t).replace(/^\*/, '')]);
        });
        emit(404, ind, []);
        break;
      }
      case '@if': {
        if (args.eval == null || (args.ok == null && args.bad == null)) break;
        const cond = String(args.eval)
          .replace(/(^|[^A-Za-z0-9_$])s\(/g, '$1$gameSwitches.value(')
          .replace(/(^|[^A-Za-z0-9_$])v\(/g, '$1$gameVariables.value(');
        emit(111, ind, [12, cond]);
        doActions(args.ok, ind + 1);
        emit(411, ind, []);
        doActions(args.bad, ind + 1);
        emit(412, ind, []);
        break;
      }
      case '@jump': {
        if (args.target) emit(119, ind, [String(args.target).replace(/^\*/, '')]);
        break;
      }
      case '@end': emit(115, ind, []); break;
    }
  }

  const lines = String(text == null ? '' : text).split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.replace(/[\r\n]/g, '').trim();
    if (!line || line[0] === ';') continue;
    if (line[0] === '*') {
      emit(118, 0, [line.replace(/^\*+/, '')]);
    } else if (line[0] === '@') {
      for (const m of advExpand(line)) handleMacro(m, 0);
    } else {
      handleText(line);
    }
  }
  return list;
}
