import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const pic = (id, name, indent = 0) => c(231, indent, [id, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const say = (text, indent = 0) => [c(101, indent, ['', 0, 0, 2]), c(401, indent, [text])];
const sw = (id, indent, ...inner) => [c(111, indent, [0, id, 0]), ...inner, c(412, indent, [])];
const less = (id, n, indent, ...inner) => [c(111, indent, [1, id, 0, n, 4]), ...inner, c(412, indent, [])];

// A battle screen: the background and, per opponent (switches 1-3), the body on picture 4.
// A last-battle body shows under a compound script condition. The third opponent has no
// body while its counter (variable 7) is at its starting value. It calls an event that talks.
const draw = {
  10: [
    pic(1, 'bgA'), pic(1, 'bgB'), pic(1, 'room'),
    c(111, 0, [12, '$gameSwitches.value(8) || $gameSwitches.value(9)']), pic(4, 'last', 1), c(412, 0, []),
    ...sw(1, 0, c(117, 1, [11]), pic(4, 'body1', 1)),
    ...sw(2, 0, pic(4, 'body2', 1)),
    ...sw(3, 0, ...less(7, 2, 1, pic(5, 'only', 2)), c(111, 1, [1, 7, 0, 3, 0]), pic(4, 'body3', 2), c(412, 1, [])),
    c(0, 0),
  ],
  11: [...say('Someone appears.'), c(0, 0)],
};
// The scene: one block per opponent, each putting its face on picture 5.
const lose = [
  ...sw(1, 0, pic(5, 'face1', 1), ...say('One', 1), c(121, 1, [20, 20, 1])),
  ...sw(2, 0, pic(5, 'face2', 1), ...say('Two', 1), c(121, 1, [20, 20, 1])),
  ...sw(3, 0, ...sw(20, 1, ...less(7, 4, 2, pic(5, 'face3', 3), ...say('Three', 3)))),
  c(0, 0),
];

function setup() {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run('var S = { actors: [], variables: [], switches: [], commonEvents: [], startMapId: 1, maps: new Map() }');
  const start = [{ pages: [{ trigger: 3, list: [c(122, 0, [7, 7, 0, 0, 1]), c(0, 0)] }] }];
  run('globalThis').__start = start;
  run('S.maps.set(1, { events: __start })');
  run(`S.commonEvents = ${JSON.stringify([{ id: 10, name: 'a', list: draw[10] }, { id: 11, name: 'b', list: draw[11] }])}`);
  return list => plain(run('sceneTimeline')(list, id => draw[id] || null));
}
const shown = s => Object.keys(s.pics).map(k => `${k}:${s.pics[k].name}`);

test('each alternative branch gets the base layer drawn for its own switch', () => {
  const steps = setup()(lose).filter(s => s.msg);
  assert.deepEqual(steps.map(s => s.msg.text), ['One', 'Two', 'Three']);
  assert.deepEqual(shown(steps[0]), ['1:room', '4:body1', '5:face1']);
  assert.deepEqual(shown(steps[1]), ['1:room', '4:body2', '5:face2']);
  assert.deepEqual(shown(steps[2]), ['1:room', '4:body3', '5:face3']);
});

test('messages of events the base layer calls are not part of the scene', () => {
  const steps = setup()([pic(5, 'face', 0), ...say('Mine'), c(0, 0)]);
  assert.deepEqual(steps.filter(s => s.msg).map(s => s.msg.text), ['Mine']);
});
