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

test('countEvent: only the fixed switch name is sent, as an event with no other data', async () => {
  const { sent, images, countEvent } = setup();
  sent.length = 0; images.length = 0;
  const done = countEvent('switch-to-assets');
  assert.equal(sent.length, 1);
  assert.deepEqual([...sent[0].searchParams.keys()].sort(), ['e', 'p', 'rnd', 't']);
  assert.equal(sent[0].searchParams.get('p'), 'ev-switch-to-assets');   // page code first
  assert.equal(sent[0].searchParams.get('t'), 'ev-switch-to-assets');
  assert.equal(sent[0].searchParams.get('e'), 'true');
  images[0].onload();
  await done;                                   // resolves once the pixel is answered
  await countEvent('Map001');                   // anything else is dropped
  await countEvent('ev-switch-to-assets');      // the prefix is added by countEvent, never passed in
  assert.equal(sent.length, 1);
});

test('countEvent resolves after a short wait when the request never answers, and is a no-op off the public site', async () => {
  const a = setup(); a.sent.length = 0;
  await a.countEvent('switch-to-assets');       // no onload: the 400 ms cap resolves it
  assert.equal(a.sent.length, 1);
  const b = setup({ host: 'localhost' });
  await b.countEvent('switch-to-assets');
  assert.equal(b.sent.length, 0);
  const c = setup({ dnt: '1' });
  await c.countEvent('switch-to-assets');
  assert.equal(c.sent.length, 0);
});

test('countEvent sends a feature name at most once per page load, and each open name up to 30 times', async () => {
  const { sent, countEvent } = setup();
  sent.length = 0;
  await countEvent('graph-view');
  await countEvent('graph-view');
  await countEvent('dir_pick-vxace-ok');
  await countEvent('dir_pick-vxace-ok');
  await countEvent('link_enter-mv-fail-memory');
  assert.deepEqual(sent.map(u => u.searchParams.get('p')), ['ev-graph-view', 'ev-dir_pick-vxace-ok', 'ev-dir_pick-vxace-ok', 'ev-link_enter-mv-fail-memory']);
  for (const u of sent) assert.deepEqual([...u.searchParams.keys()].sort(), ['e', 'p', 'rnd', 't']);
  sent.length = 0;
  for (let i = 0; i < 40; i++) await countEvent('dir_drop-open-cancel');
  assert.equal(sent.length, 30);   // a cap, so a loop can never flood the counter
  sent.length = 0;
  for (const old of ['open-ok', 'open-picker', 'engine-mz', 'open-fail-other', 'open-archive']) await countEvent(old);
  assert.equal(sent.length, 0);    // the old names are gone
});

// The code table of analytics.js, without a browser.
const table = () => {
  const get = load(['analytics.js'], { location: { hostname: 'localhost' }, navigator: {}, URLSearchParams });
  return { OPEN: get('OPEN'), openEvent: get('openEvent'), OPEN_EVENTS: get('OPEN_EVENTS') };
};

test('open names: <way>-<step>-<status>[-<error>], only from the code table (same table as MakerLens Assets)', async () => {
  const { OPEN, openEvent, OPEN_EVENTS } = table();
  assert.equal(openEvent('dir_pick', 'mz', 'ok'), 'dir_pick-mz-ok');
  assert.equal(openEvent('dir_drop', 'open', 'fail', 'nomedia'), 'dir_drop-open-fail-nomedia');
  assert.equal(openEvent('archive_drop', 'vxace', 'cancel'), 'archive_drop-vxace-cancel');
  for (const bad of [['dir', 'mz', 'ok'], ['dir_pick', 'mz', 'fail'], ['dir_pick', 'mz', 'fail', 'other'], ['dir_pick', 'mz', 'ok', 'read']]) assert.equal(openEvent(...bad), '', bad.join());
  const all = Object.values(OPEN).flat();
  for (const c of all) {
    assert.match(c, /^[a-z0-9_]+$/, c);
    assert.ok(!/ok|fail|cancel/.test(c) || OPEN.status.includes(c), c);
  }
  assert.equal(new Set(all).size, all.length);
  assert.equal(new Set(OPEN_EVENTS).size, OPEN_EVENTS.length);
  const { readFileSync } = await import('node:fs');
  const block = f => { const t = readFileSync(f, 'utf8'); return t.slice(t.indexOf('var OPEN = {'), t.indexOf('(function () {', t.indexOf('var OPEN_EVENTS'))); };
  const assets = new URL('../../rpgmaker-assets-viewer/js/analytics.js', import.meta.url);
  let other = null; try { other = block(assets); } catch {}
  if (other) assert.equal(block(new URL('../js/analytics.js', import.meta.url)), other, 'the code table differs from MakerLens Assets');
});

test('every failure kind of js/report.js is an error code, and js-error is listed', async () => {
  const { readFileSync } = await import('node:fs');
  const Report = load(['report.js'])('Report');
  assert.deepEqual([...Report.KINDS], [...table().OPEN.error]);
  assert.ok(readFileSync(new URL('../js/analytics.js', import.meta.url), 'utf8').includes(`'js-error'`));
});

test('every name the app counts is in the list analytics.js sends', async () => {
  const { readFileSync } = await import('node:fs');
  const read = f => readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
  const src = ['app.js', 'loader.js', 'player.js', 'sidebar.js', 'feedback.js'].map(read).join('\n');
  const list = read('analytics.js');
  const used = new Set([...src.matchAll(/\b(?:track|fbEvent)\(\s*'([a-z0-9-]+)'/g)].map(m => m[1]));
  assert.ok(used.size > 8, [...used].join(' '));
  for (const name of used) assert.ok(list.includes(`'${name}'`), `${name} is not in EVENTS`);
  const { OPEN } = table();
  const ways = new Set([...src.matchAll(/'([a-z]+_[a-z]+)'/g)].map(m => m[1]).filter(w => /_(pick|drop|enter|auto)$/.test(w)));
  assert.ok(ways.size >= 7, [...ways].join(' '));
  for (const w of ways) assert.ok(OPEN.way.includes(w), w);
  // failLoad(message, kind): every kind passed is an error code
  for (const m of src.matchAll(/\bfailLoad\((?!message)[^;{]*?, '([a-z]*)'/g)) assert.ok(m[1] === '' || OPEN.error.includes(m[1]), m[1]);
  assert.ok(!/track\('(open|engine)-/.test(src), 'an old open-*/engine-* name is still sent');
});

test('engineCode maps engine labels to the step codes (same as MakerLens Assets)', () => {
  const engineCode = load(['constants.js'])('engineCode');
  const { OPEN } = table();
  const cases = [
    ['RPG Maker MZ', 'mz'], ['RPG Maker MV', 'mv'], ['MV/MZ', 'mvmz'], ['RPG Maker MV/MZ', 'mvmz'], ['RPG Maker XP', 'xp'],
    ['RPG Maker VX', 'vx'], ['RPG Maker VX Ace', 'vxace'], ['RPG Maker 2000/2003', '2k'], ['RPG Maker 2000', '2000'], ['RPG Maker 2003', '2003'], [null, 'other'],
  ];
  for (const [label, want] of cases) { assert.equal(engineCode(label), want, String(label)); assert.ok(OPEN.step.includes(want)); }
});

test('feedback card events are counted, with the page code first', async () => {
  const { sent, countEvent } = setup();
  sent.length = 0;
  for (const n of ['feedback-shown', 'feedback-skipped', 'feedback-sent', 'archive_pick-xp-ok']) await countEvent(n);
  assert.deepEqual(sent.map(u => u.searchParams.get('p')), ['ev-feedback-shown', 'ev-feedback-skipped', 'ev-feedback-sent', 'ev-archive_pick-xp-ok']);
});
