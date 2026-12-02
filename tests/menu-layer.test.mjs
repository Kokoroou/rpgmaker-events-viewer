import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const pic = (id, name, indent = 0) => c(231, indent, [id, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const say = (text, indent = 0) => [c(101, indent, ['', 0, 0, 2]), c(401, indent, [text])];
const call = (id, indent = 0) => c(117, indent, [id]);
const inParty = (actor, indent, ...inner) => [c(111, indent, [4, actor, 0]), ...inner, c(0, indent + 1), c(412, indent, [])];
const shown = s => Object.keys(s.pics).map(k => `${k}:${s.pics[k].name}`);

function setup(commons, extra = '') {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run('var S = { actors: [], actorStart: Array.from({ length: 30 }, () => ({ name: "", classId: 1, equips: [] })), variables: [], switches: [], party: [1], commonEvents: [], maps: new Map() }');
  run(`S.commonEvents = ${JSON.stringify(Object.entries(commons).map(([id, list]) => ({ id: +id, name: id, list })))}`);
  run(extra);
  const timeline = list => plain(run('sceneTimeline')(list, id => commons[id] || null));
  return { run, timeline };
}

// A menu screen drawn with pictures (and a part of it in an event of its own).
const menu = {
  20: [pic(1, 'menuBack'), call(21), pic(6, 'statusA'), pic(6, 'statusB'), pic(6, 'statusC'), c(0, 0)],
  21: [pic(7, 'infoA'), pic(7, 'infoB'), pic(7, 'infoC'), c(0, 0)],
};
const scene = [pic(10, 'face'), ...say('Hi'), c(0, 0)];
const plugins = (name, status, scene = 'Scene_Menu') => 'var $plugins =\n' + JSON.stringify([
  { name, status, parameters: { CommonEventInfo: JSON.stringify([JSON.stringify({ SceneName: scene, CommonEventId: '20' })]), MaxMenuPicture: '99' } },
]) + ';';

test('menuCommonIds reads the events the menu plugin runs in a menu screen', () => {
  const { run } = setup({});
  const ids = text => plain(run('menuCommonIds')(text));
  assert.deepEqual(ids(plugins('MenuCommonEvent', true)), [20]);
  assert.deepEqual(ids(plugins('MenuCommonEvent', false)), []);
  assert.deepEqual(ids(plugins('OtherPlugin', true)), []);
  assert.deepEqual(ids(plugins('MenuCommonEvent', true, 'Scene_Map')), []);
  assert.deepEqual(ids('not a plugin list'), []);
});

test('a menu screen event, and what only it calls, is never a base layer', () => {
  const without = setup(menu).timeline(scene);
  assert.ok(shown(without[0]).includes('1:menuBack'));
  const { timeline } = setup(menu, 'S.menuCommons = [20]');
  assert.deepEqual(shown(timeline(scene)[0]), ['10:face']);
});

test('an event the menu shares with a map event can still be the base layer', () => {
  const { timeline } = setup(menu, 'S.menuCommons = [20]; S.maps.set(1, { events: [{ id: 1, pages: [{ list: [{ code: 117, indent: 0, parameters: [21] }] }] }] })');
  assert.deepEqual(shown(timeline(scene)[0]), ['7:infoC', '10:face']);
});

// A wardrobe kept as stand-in actors in the party: one body per outfit on picture 2.
const outfits = ids => [...ids.flatMap(a => inParty(a, 0, pic(2, 'body' + a, 1))), c(0, 0)];
const dressed = [call(30), pic(4, 'face'), ...say('Hello'), c(0, 0)];

test('with no outfit actor in the party, the first of the wardrobe is worn', () => {
  const { timeline } = setup({ 30: outfits([21, 22, 23]) });
  assert.deepEqual(shown(timeline(dressed)[0]), ['2:body21', '4:face']);
});

test('the outfit actor in the party wins over the first', () => {
  const { timeline } = setup({ 30: outfits([21, 22, 23]) }, 'S.party = [1, 23]');
  assert.deepEqual(shown(timeline(dressed)[0]), ['2:body23', '4:face']);
  const added = setup({ 30: outfits([21, 22, 23]) }).timeline([c(129, 0, [22, 0, false]), ...dressed]);
  assert.deepEqual(shown(added[0]), ['2:body22', '4:face']);
});

test('no wardrobe: two branches, different picture numbers, an Else, or a save', () => {
  const face = ['4:face'];
  assert.deepEqual(shown(setup({ 30: outfits([21, 22]) }).timeline(dressed)[0]), face);
  const spread = [...[21, 22, 23].flatMap((a, k) => inParty(a, 0, pic(k + 1, 'body' + a, 1))), c(0, 0)];
  assert.deepEqual(shown(setup({ 30: spread }).timeline(dressed)[0]), face);
  const other = outfits([21, 22, 23]);
  other.splice(other.length - 2, 0, c(411, 0, []), pic(2, 'plain', 1), c(0, 1));
  assert.deepEqual(shown(setup({ 30: other }).timeline(dressed)[0]), ['2:plain', '4:face']);
  const saved = setup({ 30: outfits([21, 22, 23]) }, 'S.save = { name: "s", switches: {}, variables: {}, self: {}, actors: {}, party: [1] }');
  assert.deepEqual(shown(saved.timeline(dressed)[0]), face);
});

// The graph behind the scene player: nothing is laid out until the player closes.
function graph() {
  const drawn = [], frames = [];
  const notice = { hidden: true, textContent: '' };
  const run = load(['constants.js', 'graph.js'], {
    window: { matchMedia: () => ({}) },
    document: { getElementById: id => (id === 'layout-notice' ? notice : null) },
    requestAnimationFrame: fn => frames.push(fn),
    setTimeout: fn => fn(),
    drawn,
  });
  run('var S = {}; graphLibs = 2; cy = { elements: () => ({ remove() {} }) }; drawGraph = nodes => drawn.push(nodes.length)');
  const render = n => run('renderGraph')(Array.from({ length: n }, () => ({})), []);
  const paint = () => { while (frames.length) frames.shift()(); };
  return { run, drawn, notice, render, paint };
}

test('while the player is open the page behind is not laid out; the latest one is drawn on close', () => {
  const g = graph();
  g.run('holdGraph(true)');
  g.render(500);
  g.render(3);
  g.paint();
  assert.deepEqual(g.drawn, []);
  g.run('holdGraph(false)');
  assert.deepEqual(g.drawn, [3]);
});

test('a big page still waiting for its layout is held when the player opens', () => {
  const g = graph();
  g.render(500);
  g.run('holdGraph(true)');
  g.paint();
  assert.deepEqual(g.drawn, []);
  assert.equal(g.notice.hidden, true);
  g.run('holdGraph(false)');
  g.paint();
  assert.deepEqual(g.drawn, [500]);
  g.run('holdGraph(true); holdGraph(false)');
  g.paint();
  assert.deepEqual(g.drawn, [500]);
});
