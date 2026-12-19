import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const pic = (id, name, indent = 0) => c(231, indent, [id, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const say = (text, indent = 0) => [c(101, indent, ['', 0, 0, 2]), c(401, indent, [text])];
const call = (id, indent = 0) => c(117, indent, [id]);
const set = (id, on, indent = 0) => c(121, indent, [id, id, on ? 0 : 1]);
const ifOn = (id, then, other, indent = 0) => [
  c(111, indent, [0, id, 0]), ...then, c(0, indent + 1),
  c(411, indent), ...other, c(0, indent + 1), c(412, indent),
];
const names = steps => steps.map(s => Object.keys(s.pics).map(k => `${k}:${s.pics[k].name}`).join(' '));

const SIDE = 3, BATTLE = 4, STORY = 5;
// A portrait event: the side is an argument the caller sets (turned OFF again here), and
// in battle another slot is used.
const portrait = name => [
  ...ifOn(BATTLE, [pic(50, name, 1), pic(51, `${name}Hands`, 1)],
    ifOn(SIDE, [pic(10, name, 2)], [pic(20, name, 2)], 1)),
  set(SIDE, false), c(0, 0),
];
const commons = {
  1: [pic(1, 'room'), call(10), ...say('Left'), set(SIDE, true), call(11), ...say('Right'), c(0, 0)],
  2: [set(BATTLE, true), c(0, 0)],      // the battle start routine
  3: [set(BATTLE, false), c(0, 0)],
  4: [pic(1, 'field'), call(10), ...say('Fight'), c(0, 0)],   // played in battle
  10: portrait('alice'), 11: portrait('bob'), 12: portrait('carol'), 13: portrait('dan'), 14: portrait('eve'),
};
const troops = JSON.stringify([null, ...Array.from({ length: 6 }, (_, i) => ({
  id: i + 1, pages: [{ list: [call(2), ...(i ? [] : [call(4)]), c(0, 0)] }],
}))]);

function setup({ list = commons, troopText = troops } = {}) {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run('var S = { actors: [], actorStart: [], variables: [], switches: [], party: [], commonEvents: [], maps: new Map(), troops: null }');
  run(`S.commonEvents = ${JSON.stringify(Object.entries(list).map(([id, l]) => ({ id: +id, name: id, list: l })))}`);
  if (troopText) run(`S.troops = troopLists(${JSON.stringify(troopText)})`);
  const timeline = id => plain(run(`sceneTimeline(S.commonEvents.find(e => e.id === ${id}).list, n => (S.commonEvents.find(e => e.id === n) || {}).list || null)`));
  return { run, timeline };
}

test('troopLists reads the battle event pages of each troop', () => {
  const { run } = setup();
  assert.equal(plain(run('troopLists')(troops)).length, 6);
  assert.equal(run('troopLists')('not json'), null);
  assert.equal(run('troopLists')('{}'), null);
});

test('an argument switch and a battle mode start OFF; what the scene sets holds', () => {
  assert.deepEqual(names(setup().timeline(1)), ['1:room 20:alice', '1:room 20:alice 10:bob'].map(sorted));
});

test('a scene a troop plays keeps the battle mode open', () => {
  assert.match(names(setup().timeline(4))[0], /50:alice 51:aliceHands/);
});

test('without troops, or called by only a few, the switch is no battle mode', () => {
  assert.match(names(setup({ troopText: null }).timeline(1))[0], /50:alice/);
  const few = JSON.stringify([null, { id: 1, pages: [{ list: [call(2)] }] }]);
  assert.match(names(setup({ troopText: few }).timeline(1))[0], /50:alice/);
});

test('a switch also turned on elsewhere is no battle mode', () => {
  const list = { ...commons, 20: [set(BATTLE, true), c(0, 0)] };
  assert.match(names(setup({ list }).timeline(1))[0], /50:alice/);
});

test('a troop battle event setting the switch ON is still inside battle', () => {
  const troopText = JSON.stringify([null, ...Array.from({ length: 6 }, (_, i) => ({
    id: i + 1, pages: [{ list: [call(2), ...(i === 0 ? [set(BATTLE, true)] : []), c(0, 0)] }],
  }))]);
  assert.deepEqual(names(setup({ troopText }).timeline(1)),
    ['1:room 20:alice', '1:room 20:alice 10:bob'].map(sorted));
});

test('the field standing slots are erased before the CG replaces the standing image', () => {
  const list = {
    30: [set(BATTLE, true), c(0, 0)],
    31: [set(BATTLE, false), c(0, 0)],
    32: [c(235, 0, [11]), c(235, 0, [19]), c(0, 0)],
    33: [...ifOn(BATTLE, [pic(51, 'standA', 1), pic(59, 'standB', 1)], [pic(11, 'fieldA', 1), pic(19, 'fieldB', 1)]), c(0, 0)],
    34: [pic(81, 'cg'), ...say('CG line'), c(0, 0)],
    35: [call(33), ...say('Standing 1'), ...say('Standing 2'), call(32), call(34), c(0, 0)],
  };
  const troopText = JSON.stringify([null, ...Array.from({ length: 6 }, (_, i) => ({
    id: i + 1, pages: [{ list: [call(30), ...(i === 0 ? [set(BATTLE, true)] : []), c(0, 0)] }],
  }))]);
  assert.deepEqual(names(setup({ list, troopText }).timeline(35)), [
    '11:fieldA 19:fieldB',
    '11:fieldA 19:fieldB',
    '81:cg',
  ]);
});

test('a switch few events turn off after reading is no argument', () => {
  const list = { 1: commons[1], 10: commons[10], 11: commons[11], 6: [...ifOn(STORY, [pic(2, 'a', 1)], []), c(0, 0)] };
  const { run } = setup({ list, troopText: null });
  assert.deepEqual(plain(run('sceneRestingOff([])')), []);
});

function sorted(s) {
  return s.split(' ').sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).join(' ');
}
