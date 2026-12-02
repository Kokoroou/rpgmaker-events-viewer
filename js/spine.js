/* ── Spine characters shown by the PictureSpine plugin ────
   Games with this MZ / MV plugin show an empty picture and attach a Spine skeleton to
   it from a script ($gameScreen.spine(n).setSkeleton(…).setAnimation(…)). This is our
   own small reader of Spine's JSON and atlas files for a still pose: bones, slots,
   region attachments, skins, and each track's animation at rest (a looping one at its
   start, a one-shot at its end). Meshes, constraints and motion are not drawn.
   No DOM except spineDraw()'s canvas context; tested in node. */

// js/plugins.js → { files: the skeleton files the plugin lists }, or null without it.
function spineConfig(text) {
  try {
    const list = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
    const p = list.find(x => x && x.name === 'PictureSpine' && x.status);
    if (!p) return null;
    let files = [];
    try { files = JSON.parse(p.parameters['json file']) || []; } catch {}
    return { files: files.map(f => String(f).replace(/\.json$/i, '')) };
  } catch { return null; }
}

// The file a skeleton name means: the listed one that is it or ends in "/it".
function spineFile(cfg, name) {
  return (cfg && cfg.files.find(f => f === name || f.endsWith('/' + name))) || name;
}

/* ── The script: $gameScreen.spine(n).method(args)… ── */
const SPINE_ARG = `'(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*"`;
const SPINE_CHAIN = new RegExp(`\\$gameScreen\\s*\\.\\s*spine\\(\\s*(\\d+)\\s*\\)((?:\\s*\\.\\s*\\w+\\((?:${SPINE_ARG}|[^()'"])*\\))*)\\s*;?`, 'g');
const SPINE_CALL = new RegExp(`\\.\\s*(\\w+)\\(((?:${SPINE_ARG}|[^()'"])*)\\)`, 'g');
const SPINE_VALUE = new RegExp(`\\[[^\\]]*\\]|${SPINE_ARG}|[^,\\s][^,]*`, 'g');

function spineValue(token) {
  const t = token.trim();
  if (t[0] === '[') return (t.slice(1, -1).match(SPINE_VALUE) || []).map(spineValue);
  if (t[0] === "'" || t[0] === '"') return t.slice(1, -1).replace(/\\(.)/g, '$1');
  if (t === 'true' || t === 'false') return t === 'true';
  return Number.isFinite(+t) ? +t : t;
}

// Takes the spine statements out of a script: { rest, calls: [{ id, method, args }] }.
function spineScript(src) {
  const calls = [];
  const rest = String(src).replace(SPINE_CHAIN, (_, id, chain) => {
    for (const m of chain.matchAll(SPINE_CALL)) {
      calls.push({ id: +id, method: m[1], args: (m[2].match(SPINE_VALUE) || []).map(spineValue) });
    }
    return ';';
  });
  return { rest, calls };
}

// A skeleton as the scene keeps it; every change makes a new object (states are copied
// shallowly).
function spineNew(skeleton) {
  return { skeleton, skins: [], tracks: {}, color: [1, 1, 1, 1], x: 0, y: 0, sx: 1, sy: 1, visible: true };
}

function spineApply(sp, method, args) {
  switch (method) {
    case 'setSkeleton': return spineNew(String(args[0] || ''));
    case 'setSkin': return Object.assign({}, sp, { skins: args.map(String) });
    case 'setAnimation': {
      // (track, name | [names], …, 'continue' | 'none' | 'reset'): the pose rests on the
      // last of the list, looping unless the track stops ('none').
      const list = Array.isArray(args[1]) ? args[1] : [args[1]];
      const how = Array.isArray(args[1]) ? args[3] : args[2];
      const name = String(list[list.length - 1] ?? '').split(/ *\/ *(?=times|timeScale|alpha|$)/i)[0];
      return Object.assign({}, sp, { tracks: Object.assign({}, sp.tracks, { [+args[0]]: { name, end: how === 'none' } }) });
    }
    case 'setColor':
      return args.length === 4 ? Object.assign({}, sp, { color: args.map(Number) }) : sp;
    case 'setOffset': return Object.assign({}, sp, { x: +args[0] || 0, y: +args[1] || 0 });
    case 'setScale': return Object.assign({}, sp, { sx: +args[0], sy: +args[1] });
    case 'setVisible': return Object.assign({}, sp, { visible: !!args[0] });
    default: return sp;
  }
}

// Everything the picture of a skeleton depends on, as one string (cache key).
function spineKey(sp) {
  return JSON.stringify([sp.skeleton, sp.skins, Object.keys(sp.tracks).map(k => [+k, sp.tracks[k].name, sp.tracks[k].end])]);
}

/* ── Atlas (Spine 3.x text format) ── */
function spineAtlas(text) {
  const pages = [], regions = {};
  let page = null, region = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { page = null; region = null; continue; }
    if (page === null) { page = line; pages.push(line); region = null; continue; }
    const at = line.indexOf(':');
    if (at < 0) { region = regions[line] = { page, rotate: false, x: 0, y: 0, w: 0, h: 0, ow: 0, oh: 0, ox: 0, oy: 0 }; continue; }
    if (!region) continue;
    const key = line.slice(0, at), v = line.slice(at + 1).split(',').map(s => s.trim());
    if (key === 'rotate') region.rotate = v[0] === 'true' || v[0] === '90';
    else if (key === 'xy') { region.x = +v[0]; region.y = +v[1]; }
    else if (key === 'size') { region.w = +v[0]; region.h = +v[1]; }
    else if (key === 'orig') { region.ow = +v[0]; region.oh = +v[1]; }
    else if (key === 'offset') { region.ox = +v[0]; region.oy = +v[1]; }
  }
  return { pages, regions };
}

/* ── Pose ── */
// 2×3 matrices [a, b, c, d, x, y]: x' = a·x + b·y + x, y' = c·x + d·y + y.
function spineMul(p, q) {
  return [p[0] * q[0] + p[1] * q[2], p[0] * q[1] + p[1] * q[3], p[2] * q[0] + p[3] * q[2], p[2] * q[1] + p[3] * q[3],
    p[0] * q[4] + p[1] * q[5] + p[4], p[2] * q[4] + p[3] * q[5] + p[5]];
}

function spineLocal(x, y, rotation, sx, sy, shx = 0, shy = 0) {
  const rx = (rotation + shx) * Math.PI / 180, ry = (rotation + 90 + shy) * Math.PI / 180;
  return [Math.cos(rx) * sx, Math.cos(ry) * sy, Math.sin(rx) * sx, Math.sin(ry) * sy, x, y];
}

function spineAnimation(data, name) {
  const all = data.animations || {};
  if (all[name]) return all[name];
  const k = Object.keys(all).find(n => n.endsWith('/' + name));
  return k ? all[k] : null;
}

function spineDuration(anim) {
  let max = 0;
  const walk = v => {
    if (Array.isArray(v)) { for (const k of v) if (k && k.time > max) max = k.time; return; }
    if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(anim);
  return max;
}

// The key of a timeline in force at time t (the last one not after it), or null.
function spineKeyAt(keys, t) {
  let hit = null;
  for (const k of keys || []) { if ((k.time || 0) > t + 1e-6) break; hit = k; }
  return hit;
}

function spineDrawOrder(slots, offsets) {
  const n = slots.length, out = new Array(n).fill(-1), unchanged = [];
  let at = 0;
  for (const o of offsets) {
    const i = slots.findIndex(s => s.name === o.slot);
    if (i < 0) continue;
    while (at < i) unchanged.push(at++);
    out[at + o.offset] = at++;
  }
  while (at < n) unchanged.push(at++);
  for (let i = n - 1; i >= 0; i--) if (out[i] === -1) out[i] = unchanged.pop();
  return out;
}

const spineAlpha = hex => (hex && hex.length >= 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1);

// data: the skeleton JSON; atlas: spineAtlas(); sp: the scene's skeleton state.
// → { parts, x, y, w, h } in skeleton units with y down; a part draws the page rectangle
// (sx, sy, sw, sh) through matrix m (from that rectangle's own pixels).
function spinePose(data, atlas, sp) {
  const bones = (data.bones || []).map(b => ({ name: b.name, parent: b.parent,
    x: b.x || 0, y: b.y || 0, rotation: b.rotation || 0, scaleX: b.scaleX ?? 1, scaleY: b.scaleY ?? 1, shearX: b.shearX || 0, shearY: b.shearY || 0, setup: b }));
  const boneBy = new Map(bones.map(b => [b.name, b]));
  const setup = data.slots || [];
  const slots = setup.map(s => ({ name: s.name, bone: s.bone, blend: s.blend, attachment: s.attachment || null, alpha: spineAlpha(s.color) }));
  const slotBy = new Map(slots.map(s => [s.name, s]));
  let order = slots.map((_, i) => i);

  for (const id of Object.keys(sp.tracks).map(Number).sort((a, b) => a - b)) {
    const track = sp.tracks[id], anim = spineAnimation(data, track.name);
    if (!anim) continue;
    const t = track.end ? spineDuration(anim) : 0;
    for (const name in anim.slots || {}) {
      const s = slotBy.get(name), tl = anim.slots[name];
      if (!s) continue;
      const a = spineKeyAt(tl.attachment, t);
      if (a) s.attachment = a.name || null;
      const c = spineKeyAt(tl.color || tl.rgba || tl.twoColor, t);
      if (c) s.alpha = spineAlpha(c.color || c.light);
    }
    for (const name in anim.bones || {}) {
      const b = boneBy.get(name), tl = anim.bones[name];
      if (!b) continue;
      const base = b.setup;
      const r = spineKeyAt(tl.rotate, t), m = spineKeyAt(tl.translate, t), z = spineKeyAt(tl.scale, t);
      if (r) b.rotation = (base.rotation || 0) + (r.angle ?? r.value ?? 0);
      if (m) { b.x = (base.x || 0) + (m.x || 0); b.y = (base.y || 0) + (m.y || 0); }
      if (z) { b.scaleX = (base.scaleX ?? 1) * (z.x ?? 1); b.scaleY = (base.scaleY ?? 1) * (z.y ?? 1); }
    }
    const d = spineKeyAt(anim.drawOrder || anim.draworder, t);
    if (d) order = spineDrawOrder(setup, d.offsets || []);
  }

  for (const b of bones) {   // parents come first in the file
    const local = spineLocal(b.x, b.y, b.rotation, b.scaleX, b.scaleY, b.shearX, b.shearY);
    const parent = b.parent && boneBy.get(b.parent);
    b.world = parent && parent.world ? spineMul(parent.world, local) : local;
  }

  const skins = Array.isArray(data.skins) ? data.skins
    : Object.keys(data.skins || {}).map(name => ({ name, attachments: data.skins[name] }));
  const chain = [...sp.skins].reverse().concat('default')
    .map(n => skins.find(s => s.name === n || s.name.endsWith('/' + n))).filter(Boolean);

  const parts = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const i of order) {
    const s = slots[i];
    if (!s || !s.attachment || s.alpha <= 0) continue;
    const skin = chain.find(k => k.attachments[s.name] && k.attachments[s.name][s.attachment]);
    const bone = boneBy.get(s.bone);
    if (!skin || !bone) continue;
    const a = skin.attachments[s.name][s.attachment];
    if (a.type && a.type !== 'region') continue;
    const g = atlas.regions[a.path || a.name || s.attachment];
    const alpha = s.alpha * spineAlpha(a.color);
    if (!g || !g.w || !g.h || alpha <= 0) continue;
    const ow = g.ow || g.w, oh = g.oh || g.h, kx = (a.width || ow) / ow, ky = (a.height || oh) / oh;
    // Region pixels (y down, the stripped whitespace given back) → attachment space (y up).
    const quad = [kx, 0, 0, -ky, -(a.width || ow) / 2 + g.ox * kx, -(a.height || oh) / 2 + (g.oy + g.h) * ky];
    let m = spineMul(spineMul(bone.world, spineLocal(a.x || 0, a.y || 0, a.rotation || 0, a.scaleX ?? 1, a.scaleY ?? 1)), quad);
    m = spineMul([1, 0, 0, -1, 0, 0], m);   // the screen's y goes down
    for (const [u, v] of [[0, 0], [g.w, 0], [0, g.h], [g.w, g.h]]) {
      const x = m[0] * u + m[1] * v + m[4], y = m[2] * u + m[3] * v + m[5];
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    // A rotated region lies on the page turned a quarter: its rectangle is h × w there.
    if (g.rotate) m = spineMul(m, [0, -1, 1, 0, g.w, 0]);
    parts.push({ page: g.page, sx: g.x, sy: g.y, sw: g.rotate ? g.h : g.w, sh: g.rotate ? g.w : g.h, m, alpha, blend: s.blend || 'normal' });
  }
  if (!parts.length) return { parts, x: 0, y: 0, w: 0, h: 0 };
  return { parts, x: Math.floor(minX), y: Math.floor(minY), w: Math.ceil(maxX) - Math.floor(minX), h: Math.ceil(maxY) - Math.floor(minY) };
}

const SPINE_BLEND = { additive: 'lighter', multiply: 'multiply', screen: 'screen' };

// Draws a pose on a canvas context, k canvas pixels to a skeleton unit.
function spineDraw(ctx, pose, images, k) {
  for (const p of pose.parts) {
    const img = images[p.page];
    if (!img) continue;
    ctx.setTransform(k * p.m[0], k * p.m[2], k * p.m[1], k * p.m[3], k * (p.m[4] - pose.x), k * (p.m[5] - pose.y));
    ctx.globalAlpha = p.alpha;
    ctx.globalCompositeOperation = SPINE_BLEND[p.blend] || 'source-over';
    ctx.drawImage(img, p.sx, p.sy, p.sw, p.sh, 0, 0, p.sw, p.sh);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
