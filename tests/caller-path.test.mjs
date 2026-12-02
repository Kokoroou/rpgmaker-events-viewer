import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const pic = (id, name, indent = 0) => c(231, indent, [id, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const say = text => [c(101, 0, ['', 0, 0, 2]), c(401, 0, [text])];
const sw = (id, indent, ...inner) => [c(111, indent, [0, id, 0]), ...inner, c(412, indent, [])];
const is = (id, n, indent, ...inner) => [c(111, indent, [1, id, 0, n, 0]), ...inner, c(412, indent, [])];
const call = (id, indent) => c(117, indent, [id]);
const end = c(0, 0);

// 1 picks an opponent (switches 1-3) → 2 picks a part (variable 7) → 4 is the scene, which
// only calls 5 to draw the screen. 5 never learns the opponent from the scene itself.
const common = {
  1: [...sw(1, 0, call(9, 1)), ...sw(2, 0, call(2, 1)), ...sw(3, 0, call(9, 1)), end],
  2: [...is(7, 2, 0, call(4, 1)), end],
  4: [pic(1, 'street'), call(5, 0), ...say('Attack'), ...say('Again'), end],
  5: [
    c(111, 0, [12, '$gameSwitches.value(8) || $gameSwitches.value(9)']), pic(4, 'last', 1), c(412, 0, []),
    ...sw(1, 0, pic(4, 'first', 1)),
    ...sw(2, 0, ...is(7, 2, 1, pic(4, 'second', 2))),
    end,
  ],
  9: [end],
};

function setup(events) {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run('var S = { actors: [], variables: [], switches: [], commonEvents: [], startMapId: 1, maps: new Map() }');
  // The start map clears the variable the caller later checks.
  run('globalThis').__start = [{ pages: [{ trigger: 3, list: [c(122, 0, [7, 7, 0, 0, 0]), end] }] }];
  run('S.maps.set(1, { events: __start })');
  run(`S.commonEvents = ${JSON.stringify(Object.entries(events).map(([id, list]) => ({ id: +id, name: id, list })))}`);
  return id => {
    const list = run('S.commonEvents').find(e => e.id === id).list;
    return plain(run('sceneTimeline')(list, n => events[n] || null)).filter(s => s.msg);
  };
}
const shown = s => Object.keys(s.pics).map(k => `${k}:${s.pics[k].name}`);

test('a scene reached through one chain of calls takes the checks around those calls', () => {
  const steps = setup(common)(4);
  assert.deepEqual(steps.map(shown), [['1:street', '4:second'], ['1:street', '4:second']]);
});

test('a scene called from two places takes nothing from either', () => {
  const steps = setup({ ...common, 3: [...is(7, 2, 0, call(4, 1)), end] })(4);
  assert.ok(!shown(steps[0]).includes('4:second'));
});
