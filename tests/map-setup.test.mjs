import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const pic = (id, name, indent = 0) => c(231, indent, [id, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const say = (text, indent = 0) => [c(101, indent, ['', 0, 0, 2]), c(401, indent, [text])];
const sw = (id, indent, ...inner) => [c(111, indent, [0, id, 0]), ...inner, c(412, indent, [])];
const end = c(0, 0);

// Switches 1-3 are one choice (cleared as a range, then one turned on). The map's first
// event chooses the second and starts the scene behind switch 5.
const choose = [c(121, 0, [1, 3, 1]), c(121, 0, [1, 1, 0]), end];
const setUp = [c(121, 0, [2, 2, 0]), c(121, 0, [5, 5, 0]), end];
const scene = [
  c(111, 0, [12, '$gameSwitches.value(8) || $gameSwitches.value(9)']), pic(4, 'last', 1), c(412, 0, []),
  ...sw(1, 0, pic(4, 'first', 1), ...say('One', 1)),
  ...sw(2, 0, pic(4, 'second', 2 - 1), ...say('Two', 1)),
  ...sw(3, 0, pic(4, 'third', 1), ...say('Three', 1)),
  end,
];

function play(events) {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run('var S = { actors: [], variables: [], switches: [], commonEvents: [], startMapId: 9, maps: new Map() }');
  run(`S.commonEvents = ${JSON.stringify([{ id: 1, name: 'a', list: choose }])}`);
  run('globalThis').__map = { events };
  run('S.maps.set(1, parseMapJson(__map, 1, {}))');
  const list = run('S.maps.get(1)').events.find(e => e.id === 2).pages[0].list;
  return plain(run('sceneTimeline')(list, () => null, { mapId: 1, evId: 2 })).filter(s => s.msg);
}
const page = (list, switchId) => ({ trigger: 3, conditions: { switch1Valid: !!switchId, switch1Id: switchId || 1 }, list });
const events = [{ id: 1, pages: [page(setUp)] }, { id: 2, pages: [page(scene, 5)] }];

test('an autorun scene takes what the one event starting it set up', () => {
  const steps = play(events);
  assert.deepEqual(steps.map(s => s.msg.text), ['Two']);
  assert.equal(steps[0].pics[4].name, 'second');
});

test('a switch turned on from two events takes nothing from either', () => {
  const steps = play(events.concat({ id: 3, pages: [page(setUp)] }));
  assert.ok(steps.length > 1);
});
