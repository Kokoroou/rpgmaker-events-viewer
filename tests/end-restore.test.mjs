// An event-end routine (a called common event) that puts the game's own screen back behind
// a switch ("in a dungeon, call the mini map") must not draw it over the scene.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, plain, c } from './helpers.mjs';

const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);

const say = (text, indent = 0) => [c(101, indent, ['', 0, 0, 2]), c(401, indent, [text])];
const show = (n, name, indent = 0) => c(231, indent, [n, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const when = (sw, body, value = 0) => [c(111, 0, [0, sw, value]), ...body, c(412, 0)];
const call = (id, indent = 0) => c(117, indent, [id]);

// Common event 2 ends a scene: the top bar, then the mini map (3, which calls 4) in a dungeon.
const commons = {
  2: [show(90, 'bar'), ...when(7, [call(3, 1)])],
  3: [show(50, 'minimap'), call(4)],
  4: [show(51, 'marker')],
};
const scene = [show(1, 'cg'), ...say('first'), ...say('last'), call(2)];
const timeline = (list, extra) => plain(run('sceneTimeline')(list, id => ({ ...commons, ...extra })[id] || null));
const names = step => Object.values(step.pics).map(p => p.name).sort();

test('the mini map behind a switch of the event-end routine is not drawn', () => {
  assert.deepEqual(names(timeline(scene).at(-1)), ['bar', 'cg']);
});

test('nor when the routine runs between two lines', () => {
  const out = timeline([...say('first'), call(2), ...say('last')]);
  assert.deepEqual(names(out.at(-1)), ['bar']);
});

test('a switch the scene turned on still draws it', () => {
  const out = timeline([...say('first'), c(121, 0, [7, 7, 0]), call(2)]);
  assert.deepEqual(names(out.at(-1)), ['bar', 'marker', 'minimap']);
});

test('before the first line the branch is part of the set-up and is drawn', () => {
  const out = timeline([call(2), ...say('first')]);
  assert.deepEqual(names(out[0]), ['bar', 'marker', 'minimap']);
});

test('a called event with lines behind the switch plays them', () => {
  const out = timeline(scene, { 4: say('one more') });
  assert.equal(out.at(-1).msg.text, 'one more');
});

test('the scene\'s own branch and a branch with an Else are tried as before', () => {
  assert.deepEqual(names(timeline([...say('first'), ...when(7, [call(3, 1)])]).at(-1)), ['marker', 'minimap']);
  const withElse = [c(111, 0, [0, 7, 0]), call(3, 1), c(411, 0), c(412, 0)];
  assert.deepEqual(names(timeline([...say('first'), call(5)], { 5: withElse }).at(-1)), ['marker', 'minimap']);
});

test('branches in a row that each only call a drawing event are alternatives, still shown', () => {
  const out = timeline([...say('first'), call(5)], { 5: [...when(8, [call(3, 1)]), ...when(9, [call(4, 1)])] });
  assert.ok(names(out.at(-1)).includes('minimap'));
});

test('picking a choice keeps the rule', () => {
  const list = [...say('ask'), c(102, 0, [['a', 'b'], -1, 0]), c(402, 0, [0]), ...say('a', 1), c(402, 0, [1]), ...say('b', 1), c(404, 0), call(2)];
  const get = id => commons[id] || null;
  const first = run('sceneTimeline')(list, get);
  assert.deepEqual(names(plain(run('sceneChoose')(first, 0, 1, get)).at(-1)), ['bar']);
});

test('a script condition reads exactly the switch numbers it names', () => {
  const list = [c(111, 0, [12, '$gameSwitches.value(18) && $gameSwitches._data[ 9 ]']), c(412, 0)];
  const checks = id => run('sceneChecksSwitch')(list, id, () => null);
  assert.deepEqual([18, 9, 1, 8].map(checks), [true, true, false, false]);
});
