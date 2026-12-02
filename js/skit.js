/* ── Stand-up portraits of the TRP_Skit plugin (no DOM, tested in node) ──
   The game shows a character with plugin commands (`スキット スライドイン <name> t 右`,
   `スキット 表情 <name> t 8`, `スキット 衣装 オフ <name> 服2` …, or the English `skit …`).
   Her pictures are layers in img/pictures/busts/<file>/, all the same size: the pose
   (`normal.png`), the expression (`normal_<n>.png`, `normal_default.png`) and the costumes
   (`costume_<name>_<pose>.png`, TRP_SkitExCostume), drawn on top of each other. Her place
   is set by the plugin's x position (tenths of the screen width, a name such as 右 / 中)
   and an offset: the picture is centred on x with its bottom edge at screen height + offset.
   skitConfig() reads the plugin parameters in js/plugins.js; the timeline keeps a SkitState
   and asks skitPictures() for the layers to show. Movements, shakes and fades are skipped. */

// The value stored under key k of a settings or state table, or undefined. Keys come from the
// game (plugin parameters, command text), so a name such as __proto__ or constructor must not
// reach Object.prototype: only the table's own entries count.
function skitOwn(o, k) { return o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
// A name the tables may store: '__proto__' would replace a table's prototype instead.
function skitKey(k) { return k !== undefined && k !== null && k !== '' && String(k) !== '__proto__'; }

// A plugin parameter: strings that hold JSON (also nested) are parsed all the way down.
function skitParam(v) {
  if (typeof v === 'string') { try { return skitParam(JSON.parse(v)); } catch { return v; } }
  if (Array.isArray(v)) return v.map(skitParam);
  return v;
}

// js/plugins.js text → { files, names, x, defX, defExp, scale, types, typeOf, defaults, invalid } or null
// (TRP_Skit and its settings plugin not both enabled).
function skitConfig(text) {
  let list;
  try { list = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); } catch { return null; }
  const on = name => (list.find(p => p && p.name === name && p.status) || {}).parameters;
  const base = on('TRP_SkitConfig');
  if (!base || !on('TRP_Skit')) return null;
  const cfg = { files: {}, names: {}, x: {}, defX: 'center', defExp: skitParam(base.useDefaultExpression) === true,
    scale: (+base.bustsScale || 100) / 100, types: {}, typeOf: {}, defaults: {}, invalid: {}, actorId: {}, equip: { w: {}, a: {} } };
  for (const a of skitParam(base.SkitActorSettings) || []) {
    if (!a || typeof a !== 'object') continue;
    const file = a.fileName || a.inputName || a.name;
    if (!skitKey(file)) continue;
    cfg.files[file] = { offsetY: +a.displayOffsetY || 0 };
    for (const n of [a.name, a.inputName]) if (skitKey(n)) cfg.names[n] = file;
  }
  for (const p of skitParam(base.xPosition) || []) if (p && skitKey(p.name)) cfg.x[p.name] = +p.position;
  cfg.defX = skitParam(base.defaultPositionX);
  if (cfg.defX === undefined || cfg.defX === '') cfg.defX = '中';
  const ex = on('TRP_SkitExCostume');
  if (ex) {
    for (const t of skitParam(ex.types) || []) {
      if (!t || !skitKey(t.name)) continue;
      const costumes = (typeof t.costumes === 'string' ? skitParam(t.costumes) : t.costumes) || [];
      cfg.types[t.name] = { name: t.name, priority: +t.priority || 1, costumes };
      for (const c of costumes) if (skitKey(c)) cfg.typeOf[c] = t.name;
    }
    for (const a of skitParam(ex.actorSetting) || []) {
      if (!a || !skitKey(a.fileName)) continue;
      const arr = k => (typeof a[k] === 'string' ? skitParam(a[k]) : a[k]) || [];
      cfg.defaults[a.fileName] = arr('defaultCostumes');
      cfg.invalid[a.fileName] = arr('invalidPose');
      if (+a.actorId) cfg.actorId[a.fileName] = +a.actorId;
    }
  }
  return cfg;
}

function skitState() { return { act: {}, cos: {}, order: [] }; }
function skitClone(s) {
  const act = {};
  for (const k in s.act) act[k] = Object.assign({}, s.act[k]);
  const cos = {};
  for (const k in s.cos) cos[k] = s.cos[k].slice();
  return { act, cos, order: s.order.slice() };
}

const SKIT_SHOW = ['表示', '出現', 'show', 'フェードイン', 'fadein', 'スライドイン', 'slidein', 'ムーブイン', 'movein'];
const SKIT_HIDE = ['非表示', 'hide', 'フェードアウト', 'fadeout', 'スライドアウト', 'slideout', 'ムーブアウト', 'moveout'];

// Is this plugin command text (a Plugin Command, 356) one of the plugin's?
function skitIsCommand(text) { return /^(スキット|skit)\s/i.test(String(text || '').trim()); }

function skitFile(cfg, name) {
  if (skitOwn(cfg.files, name)) return name;
  const file = skitOwn(cfg.names, name);
  return file !== undefined && skitOwn(cfg.files, file) ? file : null;
}

function skitPosition(cfg, arg) {
  if (arg === undefined || arg === '' || /^(default|def|d|デフォルト)$/i.test(arg)) arg = cfg.defX;
  const x = skitOwn(cfg.x, arg);
  if (x !== undefined) return x;
  return isNaN(arg) ? 2 : +arg;
}

// What stays of a costume list once one more is put on / taken off, as the plugin does it.
function skitCostumeData(cfg, file, data, sub, arg) {
  const all = /^(all|全て)$/i.test(arg);
  let type = skitOwn(cfg.typeOf, arg) !== undefined ? skitOwn(cfg.types, cfg.typeOf[arg]) || null : null, name = arg;
  if (!type && skitOwn(cfg.types, arg)) { type = cfg.types[arg]; name = ''; }
  const drop = x => { const i = data.indexOf(x); if (i >= 0) data.splice(i, 1); };
  if (type) { drop('NONE_' + type.name); for (const c of type.costumes) drop(c); }
  else if (!all) drop(name);
  if (sub === 'on' || sub === 'オン') { if (name && data.indexOf(name) < 0) data.push(name); }
  else if (sub === 'off' || sub === 'オフ') {
    if (all) { data.length = 0; for (const t in cfg.types) data.push('NONE_' + t); }
    else if (type) data.push('NONE_' + type.name);
  } else if (all) data.length = 0;
}

// The commands that change what is on stage. args: the command text split on spaces, without
// the leading スキット / skit.
function skitCommand(s, cfg, args) {
  const cmd = String(args[0] || '').toLowerCase();
  const actor = () => skitFile(cfg, args[1]);
  const get = f => skitOwn(s.act, f) || (s.act[f] = { show: false, pos: 1, pose: 'normal', exp: cfg.defExp ? 'default' : '' });
  if (SKIT_SHOW.indexOf(cmd) >= 0) {
    const f = actor();
    if (!f) return;
    const a = get(f);
    a.show = true;
    a.pos = skitPosition(cfg, args[3]);
    if (s.order.indexOf(f) < 0) s.order.push(f);
  } else if (SKIT_HIDE.indexOf(cmd) >= 0) {
    if (/^(all|全員)$/i.test(args[1])) { for (const k in s.act) s.act[k].show = false; return; }
    const f = actor();
    if (f) get(f).show = false;
  } else if (cmd === '終了' || cmd === 'end' || cmd === 'クリア' || cmd === 'クリアー' || cmd === 'clear') {
    for (const k in s.act) s.act[k].show = false;
  } else if (cmd === '表情' || cmd === 'expression' || cmd === 'exp') {
    const f = actor();
    if (f) get(f).exp = args[3] || (cfg.defExp ? 'default' : '');
  } else if (cmd === 'ポーズ' || cmd === 'pose') {
    const f = actor();
    if (!f) return;
    const a = get(f);
    a.pose = args[3] || 'normal';
    a.exp = args[4] || (cfg.defExp ? 'default' : '');
  } else if (cmd === '衣装' || cmd === 'costume') {
    const sub = String(args[1] || '').toLowerCase();
    if (/^(all|全員)$/i.test(args[2])) { if (sub !== 'on' && sub !== 'off' && sub !== 'オン' && sub !== 'オフ') s.cos = {}; return; }
    const f = skitFile(cfg, args[2]);
    if (f) skitCostumeData(cfg, f, skitOwn(s.cos, f) || (s.cos[f] = []), sub, args[3] || '');
  }
}

// Equipment notes `<costume:name>` (Weapons.json / Armors.json: arrays of items with notes)
// → cfg.equip, which skitCostumes() looks up. Items without the note are left out.
function skitEquipLoad(cfg, kind, text) {
  let list;
  try { list = JSON.parse(text.replace(/^﻿/, '')); } catch { return; }
  if (!Array.isArray(list)) return;
  for (const it of list) {
    const m = it && /<costume:\s*([^>\s]+)\s*>/i.exec(String(it.note || ''));
    if (m && (typeof it.id === 'number' || /^\d+$/.test(it.id))) cfg.equip[kind][it.id] = m[1];
  }
}

// The costume names the equipment of an actor gives: equips = item ids by slot (0 the weapon).
function skitEquipCostumes(cfg, equips) {
  const out = [];
  (equips || []).forEach((id, slot) => { const c = id && skitOwn(cfg.equip[slot === 0 ? 'w' : 'a'], id); if (c) out.push(c); });
  return out;
}

// The costumes an actor wears: the settings' own, the equipment's, then the commands' in order.
function skitCostumes(cfg, s, file, equipCostumes) {
  const out = (skitOwn(cfg.defaults, file) || []).slice();
  for (const c of (equipCostumes || []).concat(skitOwn(s.cos, file) || [])) {
    const none = c.indexOf('NONE_') === 0, type = none ? c.slice(5) : skitOwn(cfg.typeOf, c);
    if (type && skitOwn(cfg.types, type)) for (const x of cfg.types[type].costumes) { const i = out.indexOf(x); if (i >= 0) out.splice(i, 1); }
    if (!none) out.push(c);
  }
  return out;
}

// The layers on stage, as pictures for the player: origin 2 = bottom centre, skit = x is
// a fraction of the screen width and y an offset from its bottom edge.
function skitPictures(cfg, s, equipsOf) {
  const pics = [];
  for (const file of s.order) {
    const a = skitOwn(s.act, file);
    if (!a || !a.show) continue;
    const base = `busts/${file}/`, x = a.pos / 10, y = cfg.files[file].offsetY;
    const names = [a.pose];
    if (a.exp) names.push(`${a.pose}_${a.exp}`);
    if ((skitOwn(cfg.invalid, file) || []).indexOf(a.pose) < 0) {
      const list = skitCostumes(cfg, s, file, skitEquipCostumes(cfg, equipsOf && equipsOf(file))).map(c => ({ c, p: (skitOwn(cfg.types, skitOwn(cfg.typeOf, c)) || {}).priority || 1 }));
      list.sort((u, v) => u.p - v.p);
      for (const l of list) names.push(`costume_${l.c}_${a.pose}`);
    }
    for (const n of names) {
      pics.push({ name: base + n, origin: 2, skit: true, x, y, sx: cfg.scale * 100, sy: cfg.scale * 100, opacity: 255, blend: 0, dur: 0 });
    }
  }
  return pics;
}

/* ── Stand-up pictures of LL_StandingPictureMV (no DOM, tested in node) ──
   The plugin lists pictures by id (`sPictures`: file in img/pictures, origin, x / y for
   each of 4 places, scale, reverse for places 2 and 4, opacity). A message shows them
   with control codes: \F[id] \FF[id] \FFF[id] \FFFF[id] (place 1-4), \FH[ON] keeps them
   after the window closes, \FH[OFF] drops them. Motions, focus and fades are skipped. */

// js/plugins.js text → { pics: { id: {...} } } or null (plugin not enabled / no pictures).
function llConfig(text) {
  let list;
  try { list = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); } catch { return null; }
  const pl = list.find(p => p && p.name === 'LL_StandingPictureMV' && p.status);
  if (!pl) return null;
  const pics = {}, num = (v, d) => (v === undefined || v === '' || isNaN(+v) ? d : +v);
  for (const e of skitParam(pl.parameters && pl.parameters.sPictures) || []) {
    if (!e || typeof e !== 'object' || !skitKey(e.id) || !e.imageName) continue;
    const at = k => [num(e[k], 0), num(e[k + '2'], 0), num(e[k + '3'], 0), num(e[k + '4'], 0)];
    pics[e.id] = { name: String(e.imageName), origin: num(e.origin, 0), x: at('x'), y: at('y'), sx: num(e.scaleX, 100), sy: num(e.scaleY, 100), rev: num(e.reverse, 1), opacity: num(e.opacity, 255) };
  }
  return Object.keys(pics).length ? { pics } : null;
}

function llState() { return { slots: [null, null, null, null], hold: false }; }
function llClone(s) { return { slots: s.slots.slice(), hold: s.hold }; }

// One message's control codes → the state. varValue(n) gives \V[n]. A message with no
// code and no hold shows nothing; a processChar command (keep: true) adds to what is there.
function llApply(s, text, varValue, keep) {
  if (!s.hold && !keep) s.slots = [null, null, null, null];
  const re = /\\(FH|F{1,4})\[([^\]]*)\]/gi;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const arg = m[2].replace(/\\V\[(\d+)\]/gi, (_, n) => { const v = varValue && varValue(+n); return v === undefined ? '' : v; }).trim();
    if (m[1].toUpperCase() === 'FH') {
      s.hold = /^on$/i.test(arg);
      if (!s.hold) s.slots = [null, null, null, null];
    } else s.slots[m[1].length - 1] = arg || null;
  }
}

function llPictures(cfg, s) {
  const out = [];
  s.slots.forEach((id, k) => {
    const e = id && skitOwn(cfg.pics, id);
    if (!e) return;
    out.push({ name: e.name, origin: e.origin, x: e.x[k], y: e.y[k], sx: e.sx * (k === 1 || k === 3 ? e.rev : 1), sy: e.sy, opacity: e.opacity, blend: 0, dur: 0 });
  });
  return out;
}
