import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const plugins = (extra = []) => 'var $plugins = ' + JSON.stringify([
  { name: 'MessageWindowPopup', status: true, parameters: { 'フォントサイズ': '20', '余白': '8', '行間': '4', '自動設定': 'false' } },
  ...extra,
]) + ';';
const FTKR = { name: 'FTKR_ExMessageWindow2', status: true, parameters: {} };

function setup(text = plugins([FTKR])) {
  const run = load(['constants.js', 'scenes.js', 'skit.js', 'popup.js', 'scene-script.js']);
  run(`var S = { actors: [], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  run('globalThis').__t = text;
  run('S.msgPopup = popupConfig(__t)');
  run('S.galvPop = null');
  return run;
}
const cmd = text => c(356, 0, [text]);
const say = (...t) => [c(101, 0, ['', 0, 0, 1]), ...t.map(x => c(401, 0, [x]))];
function messages(run, list) {
  run('globalThis').__l = [...list, c(0)];
  return plain(run('sceneTimeline(__l)')).map(s => s.msg);
}

test('plugin settings; a small font is raised to a readable one; no plugin gives null', () => {
  const run = setup();
  assert.deepEqual(plain(run('S.msgPopup')), { font: 20, line: 26, padding: 8, ex: true, auto: false });
  run('globalThis').__t = plugins().replace('"20"', '"12"');
  assert.equal(run('popupConfig(__t).font'), 18);
  assert.equal(run('popupConfig("var $plugins = [];")'), null);
});

test('a window popping up on a character keeps the lines of the author; MWP_INVALID ends it', () => {
  const run = setup();
  const lines = ['The ferry leaves from', 'the far side of the lake', 'every other hour.'];
  const [before, balloon, after] = messages(run, [
    ...say('Hello.'), cmd('MWP_VALID 5 1'), ...say(...lines), cmd('MWP_INVALID'), ...say('Bye.'),
  ]);
  assert.equal(before.popup, null);
  assert.equal(after.popup, null);
  // With the extra windows, the second argument is the window: window 0 pops up too.
  assert.ok(balloon.popup);
  assert.equal(balloon.popup.x, undefined);
  assert.equal(balloon.text, lines.join('\n'));
  assert.equal(balloon.flow, false);
});

test('extra windows: only the window named pops up', () => {
  const run = setup();
  const [mine, other, main] = messages(run, [
    cmd('MWP_VALID 3 2 1'), cmd('EMW_メッセージウィンドウ指定 2 終了禁止'), ...say('One.'),
    cmd('EMW_メッセージウィンドウ指定 3 終了禁止'), ...say('Two.'),
    cmd('MWP_INVALID'), cmd('EMW_メッセージウィンドウ指定 2'), ...say('Three.'),
  ]);
  assert.ok(mine.popup);
  assert.equal(other.popup, null);
  assert.equal(main.popup, null);
});

test('an extra window the scene pops up in another branch is a balloon from the start', () => {
  const run = setup();
  const [first, main] = messages(run, [
    cmd('EMW_メッセージウィンドウ指定 3'), ...say('Before.'),
    cmd('MWP_INVALID'), ...say('After.'), cmd('MWP_VALID 4 3 1'),
  ]);
  assert.ok(first.popup);
  assert.equal(main.popup, null);
});

test('MWP_FREE gives the point, also from variables; an unknown variable leaves it out', () => {
  const run = setup();
  const [fixed, vars, unknown] = messages(run, [
    cmd('MWP_FREE 320 200'), ...say('A.'),
    c(122, 0, [21, 21, 0, 0, 250]), c(122, 0, [24, 24, 0, 0, 140]), cmd('MWP_FREE \\V[21] \\v[24]'), ...say('B.'),
    cmd('MWP_FREE \\V[90] 100'), ...say('C.'),
  ]);
  assert.deepEqual([fixed.popup.x, fixed.popup.y], [320, 200]);
  assert.deepEqual([vars.popup.x, vars.popup.y], [250, 140]);
  assert.ok(unknown.popup);
  assert.equal(unknown.popup.x, undefined);
});

test('without the plugin its commands change nothing', () => {
  const run = setup('var $plugins = [];');
  const [msg] = messages(run, [cmd('MWP_VALID 8'), ...say('Hello.')]);
  assert.equal(msg.popup, null);
});

test('a balloon goes to the bottom, or stands on its point inside the stage', () => {
  const run = setup();
  const at = (p, top = 0) => plain(run(`popupPlace(${JSON.stringify(p)}, 200, 80, 800, 400, ${top})`));
  assert.deepEqual(at({}), { left: 300, top: 312, below: false });
  assert.deepEqual(at({ x: 300, y: 250 }), { left: 200, top: 170, below: false });
  assert.deepEqual(at({ x: 780, y: 40 }), { left: 600, top: 48, below: true });
  assert.equal(at({ x: 20, y: 90 }, 40).top, 40);
  assert.equal(at({ x: 300, y: 100, anchor: 'under' }).top, 100);
  assert.equal(at({ x: 300, y: 100, anchor: 'middle' }).top, 60);
});

/* GALV_MessageStyles: \pop[…] on the first line of a message. */
const GALV = 'var $plugins = ' + JSON.stringify([
  { name: 'GALV_MessageStyles', status: true, parameters: { 'Font Size': '28', 'Y Offset': '40' } },
]) + ';';

function galvSetup() {
  const run = setup('var $plugins = [];');
  run('globalThis').__t = GALV;
  run('S.galvPop = galvConfig(__t)');
  return run;
}
const at = (position, ...t) => [c(101, 0, ['', 0, 0, position]), ...t.map(x => c(401, 0, [x]))];

test('GALV settings; no plugin gives null', () => {
  const run = galvSetup();
  assert.deepEqual(plain(run('S.galvPop')), { font: 28, line: 36, padding: 18, offset: 40 });
  assert.equal(run('galvConfig("var $plugins = [];")'), null);
});

test('a \\pop message is a balloon around the lines of the author; the next one is not', () => {
  const run = galvSetup();
  const lines = ['The ferry leaves from', 'the far side of the lake', 'every other hour.'];
  const [balloon, after] = messages(run, [
    ...at(0, '\\pop[-1]\\c[1]' + lines[0], ...lines.slice(1)), ...say('A plain', 'window.'),
  ]);
  assert.ok(balloon.popup);
  assert.equal(balloon.popup.x, undefined);
  assert.equal(balloon.text, lines.join('\n'));
  assert.equal(balloon.flow, false);
  assert.equal(after.popup, null);
});

test('a speaker header after the \\pop code still goes to the name box', () => {
  const run = galvSetup();
  const [msg] = messages(run, at(2, '\\pop[3]【Guide】', 'This way.'));
  assert.equal(msg.name, 'Guide');
  assert.equal(msg.text, 'This way.');
  const [colon] = messages(run, [c(101, 0, ['face', 0, 0, 2]), c(401, 0, ['\\pop[a2]Guide:']), c(401, 0, ['This way.'])]);
  assert.equal(colon.name, 'Guide');
});

test('\\pop on a screen point, also from variables, stands there by the window position', () => {
  const run = galvSetup();
  const [above, under, unknown] = messages(run, [
    ...at(0, '\\pop[300,200]A.'),
    c(122, 0, [21, 21, 0, 0, 120]), ...at(2, '\\pop[\\v[21],200]B.'),
    ...at(0, '\\pop[\\v[90],200]C.'),
  ]);
  assert.deepEqual([above.popup.x, above.popup.y, above.popup.anchor], [300, 160, undefined]);
  assert.deepEqual([under.popup.x, under.popup.y, under.popup.anchor], [120, 215, 'under']);
  assert.equal(under.text, 'B.');
  assert.ok(unknown.popup);
  assert.equal(unknown.popup.x, undefined);
});

test('without the plugin a \\pop code changes no window', () => {
  const run = setup('var $plugins = [];');
  const [msg] = messages(run, say('\\pop[-1]Hello.'));
  assert.equal(msg.popup, null);
  assert.equal(msg.text, 'Hello.');
});
