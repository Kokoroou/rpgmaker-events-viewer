/* Balloon messages of two plugins. No DOM: tested in node. In the game such a message is
   not the wide window of its Show Text position: it is a small box around the lines, in
   the plugin's own font, above a character or at a fixed point of the screen.
   GALV_MessageStyles (galvConfig, galvPopup): a message whose first line holds
     \pop[<character>] or \pop[<x>,<y>]
   MessageWindowPopup (triacontane), also with the extra windows of FTKR_ExMessageWindow2:
     MWP_VALID <character> [window] [side]  the window (0 without one) pops up
     MWP_FREE <x> <y>                       balloons stand on that point (\V[n] allowed)
     MWP_INVALID [window]                   back to the plain window
     EMW_メッセージウィンドウ指定 <window>      which window the next messages use
   Where a character stands on the map is not known here: its balloon goes to the bottom
   of the stage, clear of the middle of the pictures. */
const POPUP_MIN_FONT = 18;   // game px: smaller is hard to read on a scaled-down stage

// The plugin list of js/plugins.js ([] when it cannot be read).
function popupPlugins(text) {
  try { return JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); }
  catch { return []; }
}

// The plugin's settings from js/plugins.js, or null when it is not enabled.
function popupConfig(text) {
  const list = popupPlugins(text);
  const plugin = list.find(p => p && p.status && p.name === 'MessageWindowPopup');
  if (!plugin) return null;
  const prm = plugin.parameters || {};
  const get = (...keys) => keys.map(k => prm[k]).find(v => v !== undefined && v !== '');
  const font = +get('FontSize', 'フォントサイズ') || 22, pad = get('Padding', '余白');
  return {
    font: Math.max(font, POPUP_MIN_FONT),
    line: Math.max(font, POPUP_MIN_FONT) + (+get('BetweenLines', '行間') || 0) + 2,
    padding: pad === undefined ? 10 : +pad || 0,
    ex: list.some(p => p && p.status && p.name === 'FTKR_ExMessageWindow2'),
    auto: /^(true|on)$/i.test(String(get('AutoPopup', '自動設定') || '')),
  };
}

function popupConfigOf() { return typeof S !== 'undefined' && S.msgPopup ? S.msgPopup : null; }

/* ── GALV_MessageStyles ── */
const GALV_POP = /(?<!\\)\\pop\[((?:\\v\[\d+\]|[-a\d, ])*)\]/gi;

// The plugin's settings from js/plugins.js, or null when it is not enabled.
function galvConfig(text) {
  const plugin = popupPlugins(text).find(p => p && p.status && /^galv_messagestyles$/i.test(p.name));
  if (!plugin) return null;
  const prm = plugin.parameters || {}, offset = prm['Y Offset'];
  const font = Math.max(+prm['Font Size'] || 28, POPUP_MIN_FONT);
  return { font, line: font + 8, padding: 18, offset: offset === undefined || offset === '' ? 60 : +offset || 0 };
}

function galvConfigOf() { return typeof S !== 'undefined' && S.galvPop ? S.galvPop : null; }

// A message whose first line holds \pop[…] → { popup, line: that line without the code },
// else null. position: the Show Text window position (0 above the target, 1 on it, 2
// under it). Only a screen point (x,y) is a place known here. varOf: as popupCommand.
function galvPopup(cfg, first, position, varOf) {
  const text = String(first === undefined ? '' : first);
  const m = cfg && text.match(new RegExp(GALV_POP.source, 'i'));
  if (!m) return null;
  const at = m[1].replace(/\\v\[(\d+)\]/gi, (_, n) => { const v = varOf(+n); return v === undefined ? '?' : v; })
    .split(',').map(v => v.trim());
  const popup = { font: cfg.font, line: cfg.line, padding: cfg.padding };
  if (at.length === 2 && at.every(v => /^\d+$/.test(v))) {
    popup.x = +at[0];
    popup.y = +at[1] + (position === 2 ? 15 : position === 1 ? 0 : -cfg.offset);
    if (position === 1 || position === 2) popup.anchor = position === 1 ? 'middle' : 'under';
  }
  return { popup, line: text.replace(GALV_POP, '') };
}

/* ── MessageWindowPopup ── */

// win: the window the next messages use; ids: window → the character it pops up on
// (0 / unset = a plain window); free: the point MWP_FREE gave, or null.
function popupState(cfg) { return { ex: !!(cfg && cfg.ex), win: 0, ids: cfg && cfg.auto ? { 0: '0' } : {}, free: null }; }

function popupClone(p) { return { ex: p.ex, win: p.win, ids: Object.assign({}, p.ids), free: p.free }; }

// Follows a plugin command; false when it is not one of these. varOf(id): a variable's
// value, or undefined when unknown.
function popupCommand(p, text, varOf) {
  const a = String(text || '').trim().split(/\s+/), cmd = a[0].toUpperCase();
  const num = x => {
    const m = String(x === undefined ? '' : x).match(/^\\v\[(\d+)\]$/i);
    const v = m ? varOf(+m[1]) : x;
    return v === undefined || v === '' || !isFinite(+v) ? null : +v;
  };
  if (cmd === 'MWP_VALID' || cmd === 'フキダシウィンドウ有効化') {
    const id = a[1] === undefined ? '0' : a[1];
    p.free = null;
    p.ids[0] = id;
    if (p.ex && a[2] !== undefined) p.ids[num(a[2]) || 0] = id;   // else a[2] is the side
  } else if (cmd === 'MWP_FREE' || cmd === 'フキダシウィンドウフリー配置') {
    const x = num(a[1]), y = num(a[2]);
    p.free = x === null || y === null ? null : { x, y };
    p.ids[0] = '1';
  } else if (cmd === 'MWP_INVALID' || cmd === 'フキダシウィンドウ無効化') {
    p.free = null;
    if (a[1] === undefined) p.ids = {};
    else p.ids[num(a[1]) || 0] = 0;
  } else {
    const m = cmd.match(/^EMW_(?:メッセージウィンドウ|MESSAGEWINDOW_)(指定|SET|リセット|RESET)$/);
    if (!m) return false;
    p.win = m[1] === 'RESET' || m[1] === 'リセット' ? 0 : num(a[1]) || 0;
  }
  return true;
}

// The game keeps an extra window popped up from one event to the next, so a scene often
// speaks from a window only some other branch of it pops up: what the scene's own list
// pops up anywhere holds from its start, until its commands say otherwise.
function popupSeed(p, list) {
  if (!p.ex) return p;
  for (const cmd of list) {
    if (cmd.code !== 356) continue;
    const a = String(cmd.parameters[0] || '').trim().split(/\s+/);
    if (/^(MWP_VALID|フキダシウィンドウ有効化)$/i.test(a[0]) && +a[2] > 0 && !p.ids[+a[2]]) p.ids[+a[2]] = a[1];
  }
  return p;
}

// The balloon the next message uses ({ font, line, padding, x?, y? }), or null.
function popupOf(p, cfg) {
  if (!p || !cfg || !p.ids[p.win]) return null;
  return Object.assign({ font: cfg.font, line: cfg.line, padding: cfg.padding }, p.free);
}

// Where a balloon of w×h goes on a W×H stage: on the point given (centred, above it, or
// below it when there is no room above; anchor 'middle' / 'under': around / below it),
// else at the bottom. top: room it needs above
// itself (a name box). → { left, top, below: the choices go under it }.
function popupPlace(popup, w, h, W, H, top = 0) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  const free = popup.x !== undefined;
  const left = clamp(free ? popup.x - w / 2 : (W - w) / 2, 0, Math.max(0, W - w));
  let y = H - h - 8;
  if (free && popup.anchor) y = popup.anchor === 'middle' ? popup.y - h / 2 : popup.y;
  else if (free) y = popup.y - h >= 0 ? popup.y - h : popup.y + 8;
  y = clamp(y, top, Math.max(top, H - h));
  return { left: Math.round(left), top: Math.round(y), below: y + h / 2 < H / 2 };
}
