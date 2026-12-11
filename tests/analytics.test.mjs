import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './helpers.mjs';

// Runs js/analytics.js with a fake browser and returns the URLs it requested.
function setup({ host = 'makerlens.kokoroou.com', path = '/events/', search = '', referrer = '', dnt, gpc } = {}) {
  const sent = [], images = [];
  class Image { set src(u) { sent.push(new URL(u)); images.push(this); } }
  const get = load(['analytics.js'], {
    location: { hostname: host, pathname: path, search },
    navigator: { doNotTrack: dnt, globalPrivacyControl: gpc },
    document: { referrer },
    Image, URLSearchParams, Math, setTimeout, Promise,
  });
  return { sent, images, countEvent: get('countEvent') };
}
const run = opts => setup(opts).sent;

test('sends one page view with only path, referrer and the random cache-buster', () => {
  const sent = run({ referrer: 'https://makerlens.kokoroou.com/assets/' });
  assert.equal(sent.length, 1);
  const u = sent[0];
  assert.equal(u.origin + u.pathname, 'https://makerlens.goatcounter.com/count');
  assert.deepEqual([...u.searchParams.keys()].sort(), ['p', 'r', 'rnd']);
  assert.equal(u.searchParams.get('p'), '/events/');
  assert.equal(u.searchParams.get('r'), 'https://makerlens.kokoroou.com/assets/');
});

test('forwards only the listed traffic-source params', () => {
  const [u] = run({ search: '?utm_source=reddit&map=Map001&ref=forum' });
  assert.equal(u.searchParams.get('q'), '?utm_source=reddit&ref=forum');
  assert.doesNotMatch(u.href, /Map001/);
});

test('sends nothing on local copies, previews, Do Not Track or GPC', () => {
  assert.equal(run({ host: 'localhost' }).length, 0);
  assert.equal(run({ host: 'kokoroou.github.io' }).length, 0);
  assert.equal(run({ dnt: '1' }).length, 0);
  assert.equal(run({ gpc: true }).length, 0);
});

test('countEvent: only a name of the table is sent, as an event with no other data', async () => {
  const { sent, images, countEvent } = setup();
  sent.length = 0; images.length = 0;
  const done = countEvent('graph_view-mv');
  assert.equal(sent.length, 1);
  assert.deepEqual([...sent[0].searchParams.keys()].sort(), ['e', 'p', 'rnd', 't']);
  assert.equal(sent[0].searchParams.get('p'), 'ev-graph_view-mv');   // page code first
  assert.equal(sent[0].searchParams.get('t'), 'ev-graph_view-mv');
  assert.equal(sent[0].searchParams.get('e'), 'true');
  images[0].onload();
  await done;                                   // resolves once the pixel is answered
  await countEvent('Map001');                   // anything else is dropped
  await countEvent('ev-graph_view-mv');     // the prefix is added by countEvent, never passed in
  assert.equal(sent.length, 1);
});

test('countEvent resolves after a short wait when the request never answers, and is a no-op off the public site', async () => {
  const a = setup(); a.sent.length = 0;
  await a.countEvent('scene_play-mz');      // no onload: the 400 ms cap resolves it
  assert.equal(a.sent.length, 1);
  const b = setup({ host: 'localhost' });
  await b.countEvent('scene_play-mz');
  assert.equal(b.sent.length, 0);
  const c = setup({ dnt: '1' });
  await c.countEvent('scene_play-mz');
  assert.equal(c.sent.length, 0);
});

test('countEvent counts every name each time, up to 30 per name and page load; old names are gone', async () => {
  const { sent, countEvent } = setup();
  sent.length = 0;
  await countEvent('graph_view-vxace');
  await countEvent('graph_view-vxace');
  await countEvent('dir_pick-vxace-ok');
  await countEvent('link_enter-mv-fail-memory');
  assert.deepEqual(sent.map(u => u.searchParams.get('p')), ['ev-graph_view-vxace', 'ev-graph_view-vxace', 'ev-dir_pick-vxace-ok', 'ev-link_enter-mv-fail-memory']);
  sent.length = 0;
  for (let i = 0; i < 40; i++) await countEvent('dir_drop-open-cancel');
  assert.equal(sent.length, 30);   // a cap, so a loop can never flood the counter
  sent.length = 0;
  for (const old of ['open-ok', 'open-archive', 'engine-mz', 'graph-view', 'scene-preview', 'save-used', 'search-used',
    'feedback-shown', 'switch-to-assets', 'picker-unsupported', 'js-error', 'image_view-mz', 'graph_view-mv-use', 'feedback_card-mv-sent']) await countEvent(old);
  assert.equal(sent.length, 0);    // old names, and Assets' own features, are not sent
});

// The code table of analytics.js, without a browser.
const table = () => {
  const get = load(['analytics.js'], { location: { hostname: 'localhost' }, navigator: {}, URLSearchParams });
  return { CODES: get('CODES'), USES: get('USES'), FEATURES: get('FEATURES'), eventName: get('eventName'), EVENTS: get('EVENTS') };
};

test('names: <use>-<step>-<status>[-<error>], only from the code table (same block as MakerLens Assets)', async () => {
  const { CODES, USES, FEATURES, eventName, EVENTS } = table();
  assert.equal(eventName('dir_pick', 'mz', 'ok'), 'dir_pick-mz-ok');
  assert.equal(eventName('archive_drop', 'vxace', 'cancel'), 'archive_drop-vxace-cancel');
  assert.equal(eventName('save_load', 'mv'), 'save_load-mv');
  assert.equal(eventName('feedback_show'), 'feedback_show');
  assert.equal(eventName('feedback_skip'), 'feedback_skip');
  assert.equal(eventName('feedback_send'), 'feedback_send');
  assert.equal(eventName('page', 'open', 'fail', 'script'), 'page-open-fail-script');
  for (const bad of [['dir', 'mz', 'ok'], ['dir_pick', 'mz', 'fail'], ['dir_pick', 'mz', 'fail', 'other'], ['graph_view', 'mv', 'ok'], ['graph_view', 'mv', 'use'], ['graph_view', '', ''], ['feedback_show', 'mz'], ['feedback_card', 'mz', 'shown'], ['image_view', 'mz']]) assert.equal(eventName(...bad), '', bad.join());
  const statuses = [...new Set(Object.values(USES).flatMap(u => u.status))];
  const errors = [...new Set(Object.values(USES).flatMap(u => u.error || []))];
  const all = [Object.keys(USES), [...CODES.step], statuses, errors].flat();
  for (const c of all) {
    assert.match(c, /^[a-z0-9_]+$/, c);
    assert.ok(!/ok|fail|cancel/.test(c) || ['ok', 'fail', 'cancel'].includes(c), c);
  }
  assert.equal(new Set(all).size, all.length);
  assert.equal(new Set(EVENTS).size, EVENTS.length);
  assert.deepEqual([...FEATURES], ['graph_view', 'scene_play', 'save_load', 'search_run']);
  const { readFileSync } = await import('node:fs');
  const block = f => { const t = readFileSync(f, 'utf8'); return t.slice(t.indexOf('// ─── Code table'), t.indexOf('(function () {', t.indexOf('var EVENTS = (function'))); };
  let other = null; try { other = block(new URL('../../rpgmaker-assets-viewer/js/analytics.js', import.meta.url)); } catch {}
  if (other) assert.equal(block(new URL('../js/analytics.js', import.meta.url)), other, 'the code table differs from MakerLens Assets');
});

test('every failure kind of js/report.js is an error code of an open', () => {
  const Report = load(['report.js'])('Report');
  assert.deepEqual([...Report.KINDS], [...table().CODES.error]);
});

test('the app counts only through trackOpen/trackUse with codes from the table', async () => {
  const { readFileSync } = await import('node:fs');
  const read = f => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
  const src = ['app.js', 'loader.js', 'player.js', 'sidebar.js', 'feedback.js'].map(read).join('\n');
  assert.ok(!/\btrack\(\s*'/.test(src) && !/countEvent\(\s*'/.test(src), 'a name is sent by hand');
  const { USES, CODES } = table();
  const uses = new Set([...src.matchAll(/trackUse\(\s*'([a-z0-9_]+)'/g)].map(m => m[1]));
  assert.ok(uses.size >= 4, [...uses].join(' '));   // graph_view, scene_play, save_load, search_run
  for (const u of uses) assert.ok(USES[u], u);
  for (const u of ['feedback_show', 'feedback_skip', 'feedback_send']) assert.ok(src.includes(`fbEvent('${u}')`) && USES[u], u);
  const ways = new Set([...src.matchAll(/'([a-z]+_[a-z]+)'/g)].map(m => m[1]).filter(w => /_(pick|drop|enter|auto)$/.test(w)));
  assert.ok(ways.size >= 8, [...ways].join(' '));
  for (const w of ways) assert.ok(CODES.way.includes(w), w);
  for (const m of src.matchAll(/\bfailLoad\((?!message)[^;{]*?, '([a-z]*)'/g)) assert.ok(m[1] === '' || CODES.error.includes(m[1]), m[1]);
});

test('engineCode maps engine labels to the step codes (same as MakerLens Assets)', () => {
  const engineCode = load(['constants.js'])('engineCode');
  const { CODES } = table();
  const cases = [
    ['RPG Maker MZ', 'mz'], ['RPG Maker MV', 'mv'], ['MV/MZ', 'mvmz'], ['RPG Maker MV/MZ', 'mvmz'], ['RPG Maker XP', 'xp'],
    ['RPG Maker VX', 'vx'], ['RPG Maker VX Ace', 'vxace'], ['RPG Maker XP/VX/VX Ace', 'rgss'], ['RPG Maker 2000/2003', '2k'], ['RPG Maker 2000', '2000'], ['RPG Maker 2003', '2003'], [null, 'other'],
    ['WOLF RPG Editor', 'wolf'], ['RPG Maker Unite', 'unite'], ['Unity', 'unity'], ["Ren'Py", 'renpy'],
  ];
  for (const [label, want] of cases) { assert.equal(engineCode(label), want, String(label)); assert.ok(CODES.step.includes(want)); }
});

test('the foreignEngine block is the same as MakerLens Assets\'', async () => {
  const { readFileSync } = await import('node:fs');
  const block = f => { const t = readFileSync(f, 'utf8'); return t.slice(t.indexOf('// ─── Engines other than RPG Maker'), t.indexOf('// ─── end of the block ───')); };
  const own = block(new URL('../js/constants.js', import.meta.url));
  assert.ok(own.includes('function foreignEngine'));
  let other = null; try { other = block(new URL('../../rpgmaker-assets-viewer/js/constants.js', import.meta.url)); } catch {}
  if (other) assert.equal(own, other, 'the foreignEngine block differs from MakerLens Assets');
});
